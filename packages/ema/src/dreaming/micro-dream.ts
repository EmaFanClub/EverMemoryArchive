/**
 * @prism-shadow/ema - Modular Micro-Dreaming (D_0) & Continuous Forgetting-Checked Compression (D_1)
 *
 * Implements the Step-1 shippable continuous memory loop with clean Step-2 modular seams (RFC-0009):
 * - D_0 (Micro-Dream): runs asynchronously after each processed message batch via Penguin native
 *   `POST /api/sessions/:id/fork`, archives raw turns into `cold-archive.sqlite`, and writes
 *   structured Memory Index entries (with `archiveRef` pointers).
 * - D_1 (Continuous Compression Dream): triggers when Memory Index exceeds `maxIndexBytes` (32 KB),
 *   compresses down to `<= targetIndexBytes` (24 KB) across multiple attempts while sampling past
 *   session trajectories (`DreamSampleSelector`, default random) and checking via a Blind Reader +
 *   Fact Teacher (`DreamForgettingTeacher`) whether any past fact was forgotten.
 * - Clean Step-2 extension seams: `DreamSampleSelector`, `DreamForgettingTeacher`, and
 *   `MemoryPointerActivator` (default no-op in Step 1, swappable for text/local-LM activator later).
 */

import fs from "node:fs";
import path from "node:path";
import { loadEmaGlobalConfig } from "../config.js";
import type {
  CompanionCognitiveState,
  EpochMemoryIndexItem,
  LiveConversationTurn,
  LlmCallMetrics,
  MemoryItem,
  SceneMemoryIndexItem,
} from "../cognition/types.js";
import {
  type LlmCallOptions,
  PenguinServerLLMClient,
  emptyMetrics,
  estimateActiveContextTokensFromTrace,
  sumMetrics,
} from "../cognition/llm-client.js";
import {
  extractJsonFromLlm,
  formatMemoryIndexMarkdown,
  syncCompanionAgentState,
} from "../cognition/persona-mutator.js";
import {
  type ColdArchiveEntry,
  appendColdArchiveRecord,
  readColdArchiveRecords,
  saveCognitiveState,
} from "../compaction/archive-store.js";

export const DEFAULT_D1_MAX_INDEX_BYTES = 32 * 1024; // 32 KB trigger threshold
export const DEFAULT_D1_TARGET_INDEX_BYTES = 24 * 1024; // 24 KB compression target

/**
 * Measures the exact UTF-8 byte size of the rendered Memory Index Markdown block.
 */
export function measureMemoryIndexBytes(
  memoryIndex: SceneMemoryIndexItem[],
  l1MemoryIndex: EpochMemoryIndexItem[] = [],
): number {
  const rendered = formatMemoryIndexMarkdown(memoryIndex, l1MemoryIndex);
  return Buffer.byteLength(rendered, "utf8");
}

// ---------------------------------------------------------------------------
// Pluggable Module Contracts (Step 1 -> Step 2 / RFC-0009 ready)
// ---------------------------------------------------------------------------

/**
 * Selects past archived session trajectories for D_1 forgetting verification.
 * Step 1 default: `RandomTrajectorySelector`. Step 2+: swap for weighted tuner `W_k` selector.
 */
export interface DreamSampleSelector {
  readonly id: string;
  select(
    archiveRecords: ReadonlyArray<ColdArchiveEntry>,
    sampleCount: number,
  ): ColdArchiveEntry[];
}

export class RandomTrajectorySelector implements DreamSampleSelector {
  public readonly id = "random-trajectory-selector";
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  select(
    archiveRecords: ReadonlyArray<ColdArchiveEntry>,
    sampleCount: number,
  ): ColdArchiveEntry[] {
    if (archiveRecords.length === 0 || sampleCount <= 0) return [];
    const copy = [...archiveRecords];
    const limit = Math.min(sampleCount, copy.length);
    for (let i = 0; i < limit; i++) {
      const j = i + Math.floor(this.rng() * (copy.length - i));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy.slice(0, limit);
  }
}

export interface ForgettingVerdictItem {
  sceneId: string;
  archiveRef: string;
  probeQuestion: string;
  blindRecall: string;
  forgotten: boolean;
  score: number;
  missingFact?: string;
  reason: string;
}

export interface ForgettingEvalResult {
  sampledCount: number;
  forgottenCount: number;
  avgScore: number;
  passed: boolean;
  verdicts: ForgettingVerdictItem[];
  missingFacts: string[];
  metrics: LlmCallMetrics;
}

/**
 * Evaluates whether a candidate compressed Memory Index has forgotten facts from sampled past
 * session trajectories. Must enforce blind reader isolation (reader only sees candidate index).
 */
export interface DreamForgettingTeacher {
  readonly id: string;
  evaluateForgetting(params: {
    candidateIndexMarkdown: string;
    sampledTrajectories: ReadonlyArray<ColdArchiveEntry>;
    targetCharacter: string;
    protagonistCharacter: string;
    passMinScore?: number;
  }): Promise<ForgettingEvalResult>;
}

/**
 * Step-2 pluggable seam: activates archived memory pointers not currently present in context.
 */
export interface ActivatedMemoryPointer {
  sceneId: string;
  archiveRef: string;
  snippet: string;
  reason?: string;
  score?: number;
}

export interface MemoryPointerActivator {
  readonly id: string;
  activate(params: {
    inputText: string;
    scope: string;
    inContextSceneIds: ReadonlySet<string>;
    archiveDbPath: string;
  }): Promise<ReadonlyArray<ActivatedMemoryPointer>>;
}

export class NoopMemoryPointerActivator implements MemoryPointerActivator {
  public readonly id = "noop-pointer-activator";
  async activate(): Promise<ReadonlyArray<ActivatedMemoryPointer>> {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Default Blind-Reader + Fact-Teacher Implementation
// ---------------------------------------------------------------------------

function formatTrajectoryForTeacher(entry: ColdArchiveEntry, maxChars = 1400): string {
  const lines = entry.items.map(
    (it, idx) =>
      `  [${idx + 1}] Input: ${it.inputText.slice(0, 220)} | OS: ${(it.committedOS || it.predictedOS || "").slice(0, 140)} | Action: ${(it.gtActionText || it.predictedAction || "").slice(0, 220)}`,
  );
  const body = lines.join("\n").slice(0, maxChars);
  return `### Scene ${entry.sceneId} (${entry.title} · ${entry.setting})\n${body}`;
}

export interface BlindReaderTeacherOptions {
  client: PenguinServerLLMClient;
  evaluatorAgentId?: string;
  model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
}

/**
 * Enforces RFC-0009's `causal-and-blind-evaluation` invariant:
 * 1. Probe generator extracts concrete recall questions from real archived trajectories (Facts).
 * 2. Blind Reader runs in a clean ephemeral session seeing ONLY `candidateIndexMarkdown` (NO raw
 *    trajectories, NO fork) and tries to recall answers.
 * 3. Fact Teacher directly compares ground-truth trajectories against Blind Reader answers and
 *    decides whether each sampled memory was forgotten or distorted.
 */
export class BlindReaderForgettingTeacher implements DreamForgettingTeacher {
  public readonly id = "blind-reader-fact-teacher";
  private readonly client: PenguinServerLLMClient;
  private readonly evaluatorAgentId: string;
  private readonly model?: BlindReaderTeacherOptions["model"];

  constructor(options: BlindReaderTeacherOptions) {
    this.client = options.client;
    this.evaluatorAgentId = options.evaluatorAgentId || "default_agent";
    this.model = options.model;
  }

  private callOpts(): LlmCallOptions {
    return {
      agentId: this.evaluatorAgentId,
      ...(this.model?.provider && this.model?.modelId
        ? { provider: this.model.provider, modelId: this.model.modelId }
        : {}),
      thinkingLevel: this.model?.thinkingLevel ?? "low",
    };
  }

  async evaluateForgetting(params: {
    candidateIndexMarkdown: string;
    sampledTrajectories: ReadonlyArray<ColdArchiveEntry>;
    targetCharacter: string;
    protagonistCharacter: string;
    passMinScore?: number;
  }): Promise<ForgettingEvalResult> {
    const passMinScore = params.passMinScore ?? 80;
    if (params.sampledTrajectories.length === 0) {
      return {
        sampledCount: 0,
        forgottenCount: 0,
        avgScore: 100,
        passed: true,
        verdicts: [],
        missingFacts: [],
        metrics: emptyMetrics(),
      };
    }

    const metricsList: LlmCallMetrics[] = [];
    const formattedFacts = params.sampledTrajectories
      .map((entry) => formatTrajectoryForTeacher(entry))
      .join("\n\n");

    // 1. Extract 1 concrete recall probe per sampled trajectory directly from ground-truth Facts.
    const probePrompt = [
      `你是 EverMemoryArchive (EMA) 的记忆评测教师（Fact Teacher）。`,
      `请直接阅读以下 ${params.sampledTrajectories.length} 段真实会话轨迹（Fact），为每一段构造 1 个具体、可核验的回忆探针问题（测试伴侣「${params.targetCharacter}」是否仍记得该段中最重要的事件、约定、更正、对象或情绪转折）。`,
      `不要泄露原句里的答案，问题应像日常自然追问或具体回忆题。`,
      ``,
      `【真实会话轨迹（Ground Truth Facts）】`,
      formattedFacts,
      ``,
      `请严格输出 JSON（不要多余解释）：`,
      `{"probes":[{"sceneId":"...","probeQuestion":"...","expectedFact":"..."}]}`,
    ].join("\n");

    const probeRes = await this.client.complete(probePrompt, this.callOpts());
    metricsList.push(probeRes.metrics);

    let probes: Array<{ sceneId: string; probeQuestion: string; expectedFact?: string }> = [];
    try {
      const parsed = extractJsonFromLlm<{
        probes?: Array<{ sceneId: string; probeQuestion: string; expectedFact?: string }>;
      }>(probeRes.text);
      if (Array.isArray(parsed?.probes)) {
        probes = parsed.probes.filter(
          (p) => typeof p?.sceneId === "string" && typeof p?.probeQuestion === "string",
        );
      }
    } catch {
      // Fallback deterministic probes if LLM returned malformed JSON
    }

    if (probes.length === 0) {
      probes = params.sampledTrajectories.map((entry) => ({
        sceneId: entry.sceneId,
        probeQuestion: `关于「${entry.title}」（${entry.setting}）那次互动，你还记得当时发生了什么、有哪些关键细节或约定吗？`,
      }));
    }

    // 2. Blind Reader: clean ephemeral session seeing ONLY the candidate compressed Memory Index.
    const blindPrompt = [
      `你是「${params.targetCharacter}」。现在你只能看到下方这份压缩后的记忆索引（没有任何原始聊天记录）。`,
      `请**严格仅根据下方记忆索引**逐题作答：记得就准确说出事件、人物、时间/约定与心境；如果索引里确实没提到，必须如实回答「未提及/不记得」，绝不编造。`,
      ``,
      `【压缩后的记忆索引】`,
      params.candidateIndexMarkdown,
      ``,
      `【待回忆问题】`,
      probes.map((p, idx) => `${idx + 1}. [${p.sceneId}] ${p.probeQuestion}`).join("\n"),
      ``,
      `请严格输出 JSON（不要多余解释）：`,
      `{"answers":[{"sceneId":"...","recall":"..."}]}`,
    ].join("\n");

    const blindRes = await this.client.complete(blindPrompt, this.callOpts());
    metricsList.push(blindRes.metrics);

    const answerMap = new Map<string, string>();
    try {
      const parsed = extractJsonFromLlm<{
        answers?: Array<{ sceneId: string; recall: string }>;
      }>(blindRes.text);
      if (Array.isArray(parsed?.answers)) {
        for (const a of parsed.answers) {
          if (typeof a?.sceneId === "string" && typeof a?.recall === "string") {
            answerMap.set(a.sceneId, a.recall);
          }
        }
      }
    } catch {
      // Keep empty recall map -> Teacher will mark unparseable blind answers appropriately
    }

    // 3. Fact Teacher Judge: reads ground-truth trajectories + Blind Reader's recall -> verdicts.
    const qaBundle = probes
      .map(
        (p, idx) =>
          `${idx + 1}. sceneId=${p.sceneId}\n   探针问题: ${p.probeQuestion}\n   盲读回忆: ${answerMap.get(p.sceneId) || "（未作答）"}`,
      )
      .join("\n");

    const judgePrompt = [
      `你是 EMA 的遗忘评判教师（Fact Teacher）。`,
      `请对照【真实会话轨迹（Ground Truth Facts）】与【盲读器仅凭压缩索引做出的回忆】，逐条评判：压缩后的记忆索引是否**已经遗忘或严重失真**了该段过往的关键事实？`,
      `评分标准：`,
      `- 80~100 分：关键事实、主体、约定/更正与核心情绪基本保留（forgotten=false）；`,
      `- 0~79 分：核心事实丢失、人物/时间错乱、或盲读器回答「不记得/未提及」（forgotten=true，必须在 missingFact 中用一句精炼短句写明遗漏的关键事实，便于下一轮重压补回）。`,
      ``,
      `【真实会话轨迹】`,
      formattedFacts,
      ``,
      `【盲读问答记录】`,
      qaBundle,
      ``,
      `请严格输出 JSON（不要多余解释）：`,
      `{"verdicts":[{"sceneId":"...","forgotten":false,"score":90,"missingFact":"","reason":"..."}]}`,
    ].join("\n");

    const judgeRes = await this.client.complete(judgePrompt, this.callOpts());
    metricsList.push(judgeRes.metrics);

    const verdictByScene = new Map<
      string,
      { forgotten: boolean; score: number; missingFact?: string; reason: string }
    >();
    try {
      const parsed = extractJsonFromLlm<{
        verdicts?: Array<{
          sceneId: string;
          forgotten?: boolean;
          score?: number;
          missingFact?: string;
          reason?: string;
        }>;
      }>(judgeRes.text);
      if (Array.isArray(parsed?.verdicts)) {
        for (const v of parsed.verdicts) {
          if (typeof v?.sceneId === "string") {
            const score = Math.max(0, Math.min(100, Number(v.score ?? 0)));
            const forgotten =
              typeof v.forgotten === "boolean" ? v.forgotten : score < passMinScore;
            verdictByScene.set(v.sceneId, {
              forgotten,
              score,
              missingFact: typeof v.missingFact === "string" ? v.missingFact.trim() : undefined,
              reason: typeof v.reason === "string" ? v.reason.trim() : "",
            });
          }
        }
      }
    } catch {
      // Fallback conservative verdict below
    }

    const verdicts: ForgettingVerdictItem[] = probes.map((p) => {
      const matched = verdictByScene.get(p.sceneId);
      const score = matched ? matched.score : 50;
      const forgotten = matched ? matched.forgotten : true;
      const missingFact =
        matched?.missingFact ||
        (forgotten ? `[${p.sceneId}] ${p.expectedFact || p.probeQuestion}` : undefined);
      return {
        sceneId: p.sceneId,
        archiveRef: `archive://L0/${p.sceneId}`,
        probeQuestion: p.probeQuestion,
        blindRecall: answerMap.get(p.sceneId) || "（未作答）",
        forgotten,
        score,
        ...(missingFact ? { missingFact } : {}),
        reason: matched?.reason || (forgotten ? "Teacher JSON parse fallback" : "OK"),
      };
    });

    const forgottenCount = verdicts.filter((v) => v.forgotten).length;
    const avgScore =
      verdicts.length > 0
        ? Number((verdicts.reduce((acc, v) => acc + v.score, 0) / verdicts.length).toFixed(2))
        : 100;
    const missingFacts = verdicts
      .filter((v) => v.forgotten && v.missingFact)
      .map((v) => v.missingFact as string);

    return {
      sampledCount: verdicts.length,
      forgottenCount,
      avgScore,
      passed: forgottenCount === 0 && avgScore >= passMinScore,
      verdicts,
      missingFacts,
      metrics: sumMetrics(metricsList),
    };
  }
}

// ---------------------------------------------------------------------------
// Micro-Dream (D_0) & Compression Dream (D_1) Engine
// ---------------------------------------------------------------------------

export interface EmaMicroDreamConfig {
  targetCharacter: string;
  protagonistCharacter?: string;
  companionAgentId: string;
  evaluatorAgentId?: string;
  archiveDbPath: string;
  statePath: string;
  telemetryPath?: string;
  appDataDir?: string;
  syncAgentOnDisk?: boolean;
  /**
   * When to overwrite `AGENTS.md` after D_0:
   * - `"on_idle_or_d1"` (default): D_0 persists to disk immediately without busting active chat KV cache;
   *   `AGENTS.md` is flushed on idle timer or immediately after D_1 compression.
   * - `"immediate"`: overwrite `AGENTS.md` after every D_0 run.
   */
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  /** Trigger D_1 when rendered Memory Index UTF-8 bytes exceed this limit (default: 32 KB). */
  maxIndexBytes?: number;
  /** Target UTF-8 byte ceiling for D_1 compression (default: 24 KB). */
  targetIndexBytes?: number;
  /** Maximum multi-attempt lossless compression retries in D_1 (default: 4). */
  d1MaxAttempts?: number;
  /** Number of archived session trajectories sampled by selector per D_1 attempt (default: 5). */
  d1SampleCount?: number;
  /** Minimum average Fact-Teacher score for early D_1 acceptance (default: 80). */
  d1PassMinScore?: number;
  /** Model override for single-model D_0 / D_1 (falls back to agent default if omitted). */
  model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
  /** Optional pluggable modules (Step-2 seams). */
  selector?: DreamSampleSelector;
  teacher?: DreamForgettingTeacher;
  pointerActivator?: MemoryPointerActivator;
}

export interface MicroDreamD0Result {
  skipped: boolean;
  reason?: string;
  routeSessionId: string;
  usedFork: boolean;
  archivedTurnsCount: number;
  newSceneItem?: SceneMemoryIndexItem;
  indexBytesBefore: number;
  indexBytesAfter: number;
  agentsMdSynced: boolean;
  d1Triggered: boolean;
  d1Result?: CompressionDreamD1Result;
  metrics: LlmCallMetrics;
}

export interface CompressionDreamD1Attempt {
  attempt: number;
  candidateBytes: number;
  withinBudget: boolean;
  evalResult: ForgettingEvalResult;
  compressionMetrics: LlmCallMetrics;
}

export interface CompressionDreamD1Result {
  skipped: boolean;
  reason?: string;
  bytesBefore: number;
  bytesAfter: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  attemptsRun: number;
  accepted: boolean;
  bestForgottenCount: number;
  bestAvgScore: number;
  attempts: CompressionDreamD1Attempt[];
  metrics: LlmCallMetrics;
}

function turnsToMemoryItems(sceneId: string, turns: LiveConversationTurn[]): MemoryItem[] {
  return turns.map((t, idx) => ({
    turnId: t.turnId,
    sceneId,
    turnIndexInScene: idx + 1,
    inputText: t.inputText,
    predictedOS: t.latentOS,
    committedOS: t.latentOS,
    predictedAction: t.actionText,
    gtActionText: t.actionText,
    osConsistent: true,
    osScore: 100,
    actionScore: 100,
    combinedScore: 100,
    diagnostic: "Committed live turn archived by D_0 micro-dream",
  }));
}

function formatTurnsSnippet(turns: LiveConversationTurn[]): string {
  return turns
    .map(
      (t) =>
        `- [${t.turnId} | ${t.timestamp.slice(0, 19)} | ${t.channel} | ${t.sender}] Input: ${t.inputText} => OS: ${t.latentOS} => Action: ${t.actionText}`,
    )
    .join("\n");
}

function appendTelemetryRecord(telemetryPath: string, payload: Record<string, unknown>): void {
  try {
    fs.mkdirSync(path.dirname(telemetryPath), { recursive: true });
    fs.appendFileSync(
      telemetryPath,
      `${JSON.stringify({ timestamp: new Date().toISOString(), ...payload })}\n`,
      "utf8",
    );
  } catch {
    // Non-fatal telemetry write error
  }
}

export class EmaMicroDreamEngine {
  public readonly config: {
    targetCharacter: string;
    protagonistCharacter: string;
    companionAgentId: string;
    evaluatorAgentId: string;
    archiveDbPath: string;
    statePath: string;
    telemetryPath: string;
    appDataDir?: string;
    syncAgentOnDisk: boolean;
    syncAgentsPolicy: "immediate" | "on_idle_or_d1";
    maxIndexBytes: number;
    targetIndexBytes: number;
    d1MaxAttempts: number;
    d1SampleCount: number;
    d1PassMinScore: number;
    model?: EmaMicroDreamConfig["model"];
  };

  public readonly client: PenguinServerLLMClient;
  public readonly selector: DreamSampleSelector;
  public readonly teacher: DreamForgettingTeacher;
  public readonly pointerActivator: MemoryPointerActivator;

  constructor(
    config: EmaMicroDreamConfig,
    options?: {
      client?: PenguinServerLLMClient;
    },
  ) {
    this.config = {
      targetCharacter: config.targetCharacter || "Companion",
      protagonistCharacter: config.protagonistCharacter || "Owner",
      companionAgentId: config.companionAgentId,
      evaluatorAgentId: config.evaluatorAgentId || config.companionAgentId || "default_agent",
      archiveDbPath: config.archiveDbPath,
      statePath: config.statePath,
      telemetryPath:
        config.telemetryPath ||
        path.join(path.dirname(config.statePath), "dream-telemetry.jsonl"),
      appDataDir: config.appDataDir,
      syncAgentOnDisk: config.syncAgentOnDisk ?? true,
      syncAgentsPolicy: config.syncAgentsPolicy ?? "on_idle_or_d1",
      maxIndexBytes: config.maxIndexBytes ?? DEFAULT_D1_MAX_INDEX_BYTES,
      targetIndexBytes: config.targetIndexBytes ?? DEFAULT_D1_TARGET_INDEX_BYTES,
      d1MaxAttempts: Math.max(1, config.d1MaxAttempts ?? 4),
      d1SampleCount: Math.max(1, config.d1SampleCount ?? 5),
      d1PassMinScore: config.d1PassMinScore ?? 80,
      model: config.model,
    };

    this.client = options?.client || new PenguinServerLLMClient();
    this.selector = config.selector || new RandomTrajectorySelector();
    this.teacher =
      config.teacher ||
      new BlindReaderForgettingTeacher({
        client: this.client,
        evaluatorAgentId: this.config.evaluatorAgentId,
        model: this.config.model,
      });
    this.pointerActivator = config.pointerActivator || new NoopMemoryPointerActivator();
  }

  private callOpts(agentId = this.config.evaluatorAgentId): LlmCallOptions {
    return {
      agentId,
      ...(this.config.model?.provider && this.config.model?.modelId
        ? { provider: this.config.model.provider, modelId: this.config.model.modelId }
        : {}),
      thinkingLevel: this.config.model?.thinkingLevel ?? "low",
    };
  }

  /**
   * D_0 (Micro-Dream):
   * After a processed message batch, forks the live Route Session (`POST /api/sessions/:id/fork`),
   * archives raw turns into `cold-archive.sqlite`, appends a compact Memory Index entry with
   * `archiveRef`, and triggers D_1 automatically if the Memory Index exceeds `maxIndexBytes` (32 KB).
   */
  async runMicroDreamD0(
    state: CompanionCognitiveState,
    options: {
      routeSessionId: string;
      tracePathOverride?: string;
      forceSyncAgentsMd?: boolean;
    },
  ): Promise<MicroDreamD0Result> {
    const { routeSessionId, tracePathOverride } = options;
    const indexBytesBefore = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const { turns } = await this.client.readRouteSessionTurns(
      this.config.companionAgentId,
      routeSessionId,
      {
        defaultSender: this.config.protagonistCharacter,
        tracePathOverride,
      },
    );

    const lastCursor = state.sessionTurnCursors[routeSessionId] || 0;
    const newTurns = turns.filter((t) => t.turnIndex > lastCursor);
    if (newTurns.length === 0) {
      return {
        skipped: true,
        reason: "no_new_turns",
        routeSessionId,
        usedFork: false,
        archivedTurnsCount: 0,
        indexBytesBefore,
        indexBytesAfter: indexBytesBefore,
        agentsMdSynced: false,
        d1Triggered: false,
        metrics: emptyMetrics(),
      };
    }

    const nextOrder = state.memoryIndex.length + 1;
    const sceneId = `live_${String(nextOrder).padStart(3, "0")}`;
    const firstTurn = newTurns[0];
    const lastTurn = newTurns[newTurns.length - 1];
    const dateTag = (firstTurn.timestamp || new Date().toISOString()).slice(0, 10);
    const channels = [...new Set(newTurns.map((t) => t.channel).filter(Boolean))];
    const setting = `${dateTag} · ${channels.join(", ") || "direct"}`;
    const defaultTitle = `${firstTurn.inputText.replace(/\s+/g, " ").slice(0, 18) || sceneId}…`;
    const memoryItems = turnsToMemoryItems(sceneId, newTurns);

    // 1. Always archive lossless raw turns into cold SQLite FIRST (so D_1 Teacher has Ground Truth Facts).
    const archiveRef = appendColdArchiveRecord(this.config.archiveDbPath, {
      archiveId: `arc_${sceneId}_${Date.now()}`,
      sceneId,
      title: defaultTitle,
      setting,
      items: memoryItems,
    });

    // 2. Fork the live session (sharing warm KV prefix) and write a concise Memory Index entry.
    const d0Prompt = [
      `[EMA 后台微做梦 D_0 — 仅整理记忆索引，严禁调用任何工具或发送消息]`,
      `你刚刚处理完一组新消息（回合 ${firstTurn.turnIndex}..${lastTurn.turnIndex}，频道：${channels.join(", ") || "direct"}，冷归档指针：${archiveRef}）。`,
      `请以「${this.config.targetCharacter}」的第一人称视角，把刚刚这组新互动浓缩成一条极简、高信息密度的 Memory Index 项，要求保留所有关键事实、人物/频道上下文、时间约定、更正与情绪变化，绝不编造。`,
      ``,
      `【本组新增轨迹摘要】`,
      formatTurnsSnippet(newTurns),
      ``,
      `请严格输出 JSON（不要多余文本）：`,
      `{"title":"12字以内短标题","summary":"120字以内高密度摘要","innerOSArc":"60字以内内心情绪变化","keyFacts":["关键事实/约定/偏好1","关键事实2"]}`,
    ].join("\n");

    const forkRes = await this.client.completeInFork(
      routeSessionId,
      d0Prompt,
      this.callOpts(this.config.companionAgentId),
    );

    let title = defaultTitle;
    let summary = newTurns
      .map((t) => `${t.sender}: ${t.inputText.slice(0, 60)} -> ${t.actionText.slice(0, 60)}`)
      .join("；")
      .slice(0, 140);
    let innerOSArc = lastTurn.latentOS.slice(0, 60) || "自然陪伴与倾听。";
    let keyFacts: string[] = [];

    try {
      const parsed = extractJsonFromLlm<{
        title?: string;
        summary?: string;
        innerOSArc?: string;
        keyFacts?: string[];
      }>(forkRes.text);
      if (typeof parsed?.title === "string" && parsed.title.trim()) {
        title = parsed.title.trim().slice(0, 40);
      }
      if (typeof parsed?.summary === "string" && parsed.summary.trim()) {
        summary = parsed.summary.trim();
      }
      if (typeof parsed?.innerOSArc === "string" && parsed.innerOSArc.trim()) {
        innerOSArc = parsed.innerOSArc.trim();
      }
      if (Array.isArray(parsed?.keyFacts)) {
        keyFacts = parsed.keyFacts
          .map((f) => String(f || "").trim())
          .filter(Boolean)
          .slice(0, 5);
      }
    } catch {
      // Fallback already populated from real turns above
    }

    const newSceneItem: SceneMemoryIndexItem = {
      sceneId,
      order: nextOrder,
      chapter: "live_runtime",
      title,
      setting,
      summary,
      innerOSArc,
      keyFacts,
      archiveRef,
    };

    state.memoryIndex.push(newSceneItem);
    state.sessionTurnCursors[routeSessionId] = lastTurn.turnIndex;
    state.updatedAt = new Date().toISOString();
    saveCognitiveState(this.config.statePath, state);

    let indexBytesAfter = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const metricsList: LlmCallMetrics[] = [forkRes.metrics];

    let d1Triggered = false;
    let d1Result: CompressionDreamD1Result | undefined;
    let agentsMdSynced = false;

    // 3. If Memory Index exceeds maxIndexBytes (32 KB), automatically trigger D_1 continuous compression!
    if (indexBytesAfter > this.config.maxIndexBytes) {
      d1Triggered = true;
      d1Result = await this.runCompressionDreamD1(state, { force: true });
      metricsList.push(d1Result.metrics);
      indexBytesAfter = d1Result.bytesAfter;
      agentsMdSynced = d1Result.accepted && this.config.syncAgentOnDisk;
    } else if (
      this.config.syncAgentOnDisk &&
      (options.forceSyncAgentsMd || this.config.syncAgentsPolicy === "immediate")
    ) {
      this.syncAgentsMd(state);
      agentsMdSynced = true;
    }

    const totalMetrics = sumMetrics(metricsList);
    appendTelemetryRecord(this.config.telemetryPath, {
      kind: "D0",
      routeSessionId,
      usedFork: forkRes.usedFork,
      sceneId,
      archiveRef,
      archivedTurnsCount: newTurns.length,
      indexBytesBefore,
      indexBytesAfter,
      agentsMdSynced,
      d1Triggered,
      metrics: totalMetrics,
    });

    return {
      skipped: false,
      routeSessionId,
      usedFork: forkRes.usedFork,
      archivedTurnsCount: newTurns.length,
      newSceneItem,
      indexBytesBefore,
      indexBytesAfter,
      agentsMdSynced,
      d1Triggered,
      d1Result,
      metrics: totalMetrics,
    };
  }

  /**
   * D_1 (Continuous Lossless Compression Dream):
   * When rendered Memory Index exceeds `maxIndexBytes` (32 KB), compresses it down to
   * `<= targetIndexBytes` (24 KB) across up to `d1MaxAttempts` attempts. On each attempt,
   * selects past archived session trajectories via `DreamSampleSelector` (default: random)
   * and evaluates forgetting via `DreamForgettingTeacher` (Blind Reader + Fact Teacher).
   */
  async runCompressionDreamD1(
    state: CompanionCognitiveState,
    options?: { force?: boolean },
  ): Promise<CompressionDreamD1Result> {
    const bytesBefore = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    if (!options?.force && bytesBefore <= this.config.maxIndexBytes) {
      return {
        skipped: true,
        reason: "below_max_index_bytes",
        bytesBefore,
        bytesAfter: bytesBefore,
        maxIndexBytes: this.config.maxIndexBytes,
        targetIndexBytes: this.config.targetIndexBytes,
        attemptsRun: 0,
        accepted: false,
        bestForgottenCount: 0,
        bestAvgScore: 100,
        attempts: [],
        metrics: emptyMetrics(),
      };
    }

    const archiveRecords = readColdArchiveRecords(this.config.archiveDbPath);
    const currentIndexMarkdown = formatMemoryIndexMarkdown(
      state.memoryIndex,
      state.l1MemoryIndex,
    );
    const activeL0 = state.memoryIndex.filter((m) => !m.rolledUpIntoEpochId);

    const attempts: CompressionDreamD1Attempt[] = [];
    const metricsList: LlmCallMetrics[] = [];
    let feedbackMissingFacts: string[] = [];
    let lastOvershootHint = "";

    let bestCandidate: {
      l1: EpochMemoryIndexItem[];
      l0: SceneMemoryIndexItem[];
      bytes: number;
      withinBudget: boolean;
      evalResult: ForgettingEvalResult;
    } | null = null;

    const isBetterCandidate = (
      next: NonNullable<typeof bestCandidate>,
      prev: NonNullable<typeof bestCandidate> | null,
    ): boolean => {
      if (!prev) return true;
      // 1. Prefer candidates that strictly satisfy <= targetIndexBytes (24 KB)
      if (next.withinBudget !== prev.withinBudget) return next.withinBudget;
      // 2. Among same budget class, strictly prefer fewer forgotten facts
      if (next.evalResult.forgottenCount !== prev.evalResult.forgottenCount) {
        return next.evalResult.forgottenCount < prev.evalResult.forgottenCount;
      }
      // 3. Higher Fact-Teacher recall score
      if (next.evalResult.avgScore !== prev.evalResult.avgScore) {
        return next.evalResult.avgScore > prev.evalResult.avgScore;
      }
      // 4. Shorter rendered byte length
      return next.bytes < prev.bytes;
    };

    for (let attempt = 1; attempt <= this.config.d1MaxAttempts; attempt++) {
      const targetCharsHint = Math.floor(this.config.targetIndexBytes / 3);
      const compressPrompt = [
        `你是 EverMemoryArchive (EMA) 的记忆压缩与整理引擎（D_1 连续无损压缩，第 ${attempt}/${this.config.d1MaxAttempts} 轮）。`,
        `当前记忆索引体积为 ${bytesBefore} 字节，超过了上限 ${this.config.maxIndexBytes} 字节（32 KB）。`,
        `请将下面的全部记忆重新整理并无损压缩至 **严格不超过 ${this.config.targetIndexBytes} 字节（24 KB，约 ${targetCharsHint} 个汉字/字符以内）**：`,
        `1. 把较早的连续 L0 场景归并整理为紧凑的 L1 阶段记忆（l1MemoryIndex），保留近期重要场景为 L0（activeL0）；`,
        `2. 合并重复事实，遇到更正时保留最新有效值并注明演进，绝不丢失关键人物、频道/受众边界、承诺约定、喜好禁忌与核心情绪脉络；`,
        `3. 尽量保留每条记忆对应的 \`sourceSceneIds\` 或 \`archiveRef\` 指针以便冷归档回溯。`,
        ...(lastOvershootHint ? [`\n【上一轮体积超标提示】\n${lastOvershootHint}`] : []),
        ...(feedbackMissingFacts.length > 0
          ? [
              `\n【上一轮 Fact Teacher 检出的遗忘事实（本轮必须无损补回）】`,
              ...feedbackMissingFacts.map((f, idx) => `${idx + 1}. ${f}`),
            ]
          : []),
        ``,
        `【当前完整记忆索引（${bytesBefore} bytes）】`,
        currentIndexMarkdown,
        ``,
        `【现有 L0 sceneId 列表】`,
        activeL0.map((s) => `${s.sceneId} (${s.archiveRef || `archive://L0/${s.sceneId}`})`).join(", "),
        ``,
        `请严格输出 JSON（不要多余解释）：`,
        `{"l1MemoryIndex":[{"epochId":"L1_001","title":"...","timeSpan":"...","sourceSceneIds":["live_001"],"summary":"...","emotionalEvolutionArc":"...","consolidatedKeyFacts":["..."]}],"activeL0":[{"sceneId":"live_008","title":"...","setting":"...","summary":"...","innerOSArc":"...","keyFacts":["..."],"archiveRef":"archive://L0/live_008"}]}`,
      ].join("\n");

      const compRes = await this.client.complete(compressPrompt, this.callOpts());
      metricsList.push(compRes.metrics);

      let candidateL1: EpochMemoryIndexItem[] = [];
      let candidateL0: SceneMemoryIndexItem[] = [];
      try {
        const parsed = extractJsonFromLlm<{
          l1MemoryIndex?: Array<Partial<EpochMemoryIndexItem>>;
          activeL0?: Array<Partial<SceneMemoryIndexItem>>;
        }>(compRes.text);
        if (Array.isArray(parsed?.l1MemoryIndex)) {
          candidateL1 = parsed.l1MemoryIndex
            .filter((ep) => typeof ep?.summary === "string" && ep.summary.trim())
            .map((ep, idx) => ({
              epochId:
                typeof ep.epochId === "string" && ep.epochId.trim()
                  ? ep.epochId.trim()
                  : `L1_${String(idx + 1).padStart(3, "0")}`,
              order: idx + 1,
              title: typeof ep.title === "string" && ep.title.trim() ? ep.title.trim() : `阶段 ${idx + 1}`,
              timeSpan: typeof ep.timeSpan === "string" ? ep.timeSpan.trim() : "",
              sourceSceneIds: Array.isArray(ep.sourceSceneIds)
                ? ep.sourceSceneIds.map((s) => String(s).trim()).filter(Boolean)
                : [],
              summary: (ep.summary || "").trim(),
              emotionalEvolutionArc:
                typeof ep.emotionalEvolutionArc === "string"
                  ? ep.emotionalEvolutionArc.trim()
                  : "",
              consolidatedKeyFacts: Array.isArray(ep.consolidatedKeyFacts)
                ? ep.consolidatedKeyFacts.map((f) => String(f).trim()).filter(Boolean)
                : [],
            }));
        }
        if (Array.isArray(parsed?.activeL0)) {
          candidateL0 = parsed.activeL0
            .filter((s) => typeof s?.summary === "string" && s.summary.trim())
            .map((s, idx) => {
              const sid =
                typeof s.sceneId === "string" && s.sceneId.trim()
                  ? s.sceneId.trim()
                  : `compact_${String(idx + 1).padStart(3, "0")}`;
              return {
                sceneId: sid,
                order: idx + 1,
                chapter: "live_runtime",
                title: typeof s.title === "string" && s.title.trim() ? s.title.trim() : sid,
                setting: typeof s.setting === "string" ? s.setting.trim() : "",
                summary: (s.summary || "").trim(),
                innerOSArc: typeof s.innerOSArc === "string" ? s.innerOSArc.trim() : "",
                keyFacts: Array.isArray(s.keyFacts)
                  ? s.keyFacts.map((f) => String(f).trim()).filter(Boolean)
                  : [],
                archiveRef:
                  typeof s.archiveRef === "string" && s.archiveRef.trim()
                    ? s.archiveRef.trim()
                    : `archive://L0/${sid}`,
              };
            });
        }
      } catch {
        // Invalid JSON -> retry next attempt with explicit hint
        lastOvershootHint = "上一轮未输出合法 JSON，请严格输出指定字段的纯 JSON。";
        continue;
      }

      if (candidateL1.length === 0 && candidateL0.length === 0) {
        lastOvershootHint = "上一轮输出为空索引，必须保留所有关键记忆并控制在 24 KB 以内。";
        continue;
      }

      const candidateMarkdown = formatMemoryIndexMarkdown(candidateL0, candidateL1);
      const candidateBytes = Buffer.byteLength(candidateMarkdown, "utf8");
      const withinBudget = candidateBytes <= this.config.targetIndexBytes;

      // Sample past session trajectories (RandomTrajectorySelector by default) & evaluate forgetting.
      const sampled = this.selector.select(archiveRecords, this.config.d1SampleCount);
      const evalResult = await this.teacher.evaluateForgetting({
        candidateIndexMarkdown: candidateMarkdown,
        sampledTrajectories: sampled,
        targetCharacter: this.config.targetCharacter,
        protagonistCharacter: this.config.protagonistCharacter,
        passMinScore: this.config.d1PassMinScore,
      });
      metricsList.push(evalResult.metrics);

      attempts.push({
        attempt,
        candidateBytes,
        withinBudget,
        evalResult,
        compressionMetrics: compRes.metrics,
      });

      const candidateObj = {
        l1: candidateL1,
        l0: candidateL0,
        bytes: candidateBytes,
        withinBudget,
        evalResult,
      };
      if (isBetterCandidate(candidateObj, bestCandidate)) {
        bestCandidate = candidateObj;
      }

      // Early stop: strictly within 24 KB AND zero forgotten facts AND score >= threshold!
      if (withinBudget && evalResult.passed) {
        break;
      }

      lastOvershootHint = withinBudget
        ? ""
        : `上一轮压缩后仍为 ${candidateBytes} 字节（超出目标 ${this.config.targetIndexBytes} 字节约 ${candidateBytes - this.config.targetIndexBytes} 字节），请进一步精简重复描述与冗余措辞，务必压到 ${this.config.targetIndexBytes} 字节以内。`;

      if (evalResult.missingFacts.length > 0) {
        const merged = new Set([...feedbackMissingFacts, ...evalResult.missingFacts]);
        feedbackMissingFacts = [...merged].slice(-12);
      }
    }

    let accepted = false;
    let bytesAfter = bytesBefore;

    if (bestCandidate && (bestCandidate.withinBudget || bestCandidate.bytes < bytesBefore)) {
      // Preserve rolled-up historical L0 entries in state (marked rolledUpIntoEpochId) while
      // replacing active L0 + L1 with the verified compressed Memory Index.
      const activeIds = new Set(bestCandidate.l0.map((item) => item.sceneId));
      const archivedOldL0 = state.memoryIndex
        .filter((item) => !activeIds.has(item.sceneId))
        .map((item) => ({
          ...item,
          rolledUpIntoEpochId:
            item.rolledUpIntoEpochId || bestCandidate!.l1[0]?.epochId || "L1_compressed",
        }));

      state.l1MemoryIndex = bestCandidate.l1;
      state.memoryIndex = [...archivedOldL0, ...bestCandidate.l0];
      state.updatedAt = new Date().toISOString();
      saveCognitiveState(this.config.statePath, state);
      if (this.config.syncAgentOnDisk) {
        this.syncAgentsMd(state);
      }
      accepted = true;
      bytesAfter = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    }

    const totalMetrics = sumMetrics(metricsList);
    appendTelemetryRecord(this.config.telemetryPath, {
      kind: "D1",
      selectorId: this.selector.id,
      teacherId: this.teacher.id,
      bytesBefore,
      bytesAfter,
      maxIndexBytes: this.config.maxIndexBytes,
      targetIndexBytes: this.config.targetIndexBytes,
      attemptsRun: attempts.length,
      accepted,
      bestForgottenCount: bestCandidate?.evalResult.forgottenCount ?? -1,
      bestAvgScore: bestCandidate?.evalResult.avgScore ?? 0,
      missingFacts: bestCandidate?.evalResult.missingFacts ?? [],
      metrics: totalMetrics,
    });

    return {
      skipped: false,
      bytesBefore,
      bytesAfter,
      maxIndexBytes: this.config.maxIndexBytes,
      targetIndexBytes: this.config.targetIndexBytes,
      attemptsRun: attempts.length,
      accepted,
      bestForgottenCount: bestCandidate?.evalResult.forgottenCount ?? -1,
      bestAvgScore: bestCandidate?.evalResult.avgScore ?? 0,
      attempts,
      metrics: totalMetrics,
    };
  }

  public syncAgentsMd(state: CompanionCognitiveState): void {
    syncCompanionAgentState({
      personality: state.personality,
      memoryIndex: state.memoryIndex,
      l1MemoryIndex: state.l1MemoryIndex,
      agentId: this.config.companionAgentId,
      protagonistName: state.protagonistName,
      appDataDir: this.config.appDataDir,
    });
  }
}

// ---------------------------------------------------------------------------
// Per-Persona Non-Blocking Micro-Dream Coordinator
// ---------------------------------------------------------------------------

export interface MicroDreamCoordinatorOptions {
  engine: EmaMicroDreamEngine;
  state: CompanionCognitiveState;
  /** Idle quiet window before flushing deferred AGENTS.md sync / tail rotation (default: 5 min). */
  idleFlushMs?: number;
  /** Rotate foreground session on idle when active tail tokens reach this budget (default: 48K). */
  tailRefreshThresholdTokens?: number;
  /** Whether to call Penguin's idle session refresh when tail exceeds budget or after D_1 (default: true). */
  refreshSessionOnIdle?: boolean;
  onD0?: (res: MicroDreamD0Result) => void;
  onD1?: (res: CompressionDreamD1Result) => void;
}

export interface MicroDreamCoordinatorStatus {
  agentId: string;
  routeSessionId: string | null;
  running: boolean;
  indexBytes: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  activeL0Count: number;
  l1Count: number;
  archiveSceneCount: number;
  agentsSyncPending: boolean;
  d0Runs: number;
  d1Runs: number;
  selectorId: string;
  teacherId: string;
  pointerActivatorId: string;
  lastD0: {
    at: string;
    usedFork: boolean;
    archivedTurnsCount: number;
    indexBytesAfter: number;
    d1Triggered: boolean;
  } | null;
  lastD1: {
    at: string;
    bytesBefore: number;
    bytesAfter: number;
    attemptsRun: number;
    accepted: boolean;
    bestForgottenCount: number;
    bestAvgScore: number;
  } | null;
}

export class EmaMicroDreamCoordinator {
  private readonly engine: EmaMicroDreamEngine;
  private readonly state: CompanionCognitiveState;
  private readonly idleFlushMs: number;
  private readonly tailRefreshThresholdTokens: number;
  private readonly refreshSessionOnIdle: boolean;
  private readonly onD0?: (res: MicroDreamD0Result) => void;
  private readonly onD1?: (res: CompressionDreamD1Result) => void;

  private chain: Promise<unknown> = Promise.resolve();
  private running = false;
  private disposed = false;
  private routeSessionId: string | null = null;
  private agentsSyncPending = false;
  private refreshPendingAfterD1 = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private d0Runs = 0;
  private d1Runs = 0;
  private lastD0: MicroDreamCoordinatorStatus["lastD0"] = null;
  private lastD1: MicroDreamCoordinatorStatus["lastD1"] = null;

  constructor(options: MicroDreamCoordinatorOptions) {
    this.engine = options.engine;
    this.state = options.state;
    this.idleFlushMs = options.idleFlushMs ?? 5 * 60_000;
    this.tailRefreshThresholdTokens = options.tailRefreshThresholdTokens ?? 48_000;
    this.refreshSessionOnIdle = options.refreshSessionOnIdle ?? true;
    this.onD0 = options.onD0;
    this.onD1 = options.onD1;
  }

  private scheduleIdleFlush(): void {
    if (this.disposed) return;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.flushOnIdle();
    }, this.idleFlushMs);
    this.idleTimer.unref?.();
  }

  /**
   * Non-blocking hook called right after the foreground agent finishes processing a message batch.
   * Enqueues D_0 in a serialized background FIFO queue so inbound turns are never blocked.
   */
  notifyBatchProcessed(routeSessionId: string): void {
    if (this.disposed || !routeSessionId) return;
    this.routeSessionId = routeSessionId;
    this.scheduleIdleFlush();
    void this.triggerD0(routeSessionId);
  }

  triggerD0(
    routeSessionId?: string,
    options?: { forceSyncAgentsMd?: boolean },
  ): Promise<MicroDreamD0Result | null> {
    const targetSessionId = routeSessionId || this.routeSessionId;
    if (this.disposed || !targetSessionId) return Promise.resolve(null);
    this.routeSessionId = targetSessionId;

    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed) return null;
        this.running = true;
        try {
          const res = await this.engine.runMicroDreamD0(this.state, {
            routeSessionId: targetSessionId,
            forceSyncAgentsMd: options?.forceSyncAgentsMd,
          });
          if (!res.skipped) {
            this.d0Runs += 1;
            this.lastD0 = {
              at: new Date().toISOString(),
              usedFork: res.usedFork,
              archivedTurnsCount: res.archivedTurnsCount,
              indexBytesAfter: res.indexBytesAfter,
              d1Triggered: res.d1Triggered,
            };
            if (!res.agentsMdSynced) {
              this.agentsSyncPending = true;
            } else {
              this.agentsSyncPending = false;
            }
            if (res.d1Triggered && res.d1Result) {
              this.recordD1Result(res.d1Result);
            }
            this.onD0?.(res);
          }
          return res;
        } catch (err) {
          console.error(`[EMA MicroDream D_0] Background error:`, err);
          return null;
        } finally {
          this.running = false;
        }
      });

    this.chain = job;
    return job;
  }

  triggerD1(options?: { force?: boolean }): Promise<CompressionDreamD1Result | null> {
    if (this.disposed) return Promise.resolve(null);
    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed) return null;
        this.running = true;
        try {
          const res = await this.engine.runCompressionDreamD1(this.state, {
            force: options?.force ?? true,
          });
          if (!res.skipped) {
            this.recordD1Result(res);
          }
          return res;
        } catch (err) {
          console.error(`[EMA CompressionDream D_1] Background error:`, err);
          return null;
        } finally {
          this.running = false;
        }
      });

    this.chain = job;
    return job;
  }

  private recordD1Result(res: CompressionDreamD1Result): void {
    this.d1Runs += 1;
    this.lastD1 = {
      at: new Date().toISOString(),
      bytesBefore: res.bytesBefore,
      bytesAfter: res.bytesAfter,
      attemptsRun: res.attemptsRun,
      accepted: res.accepted,
      bestForgottenCount: res.bestForgottenCount,
      bestAvgScore: res.bestAvgScore,
    };
    if (res.accepted) {
      this.agentsSyncPending = false;
      this.refreshPendingAfterD1 = true;
    }
    this.onD1?.(res);
  }

  /**
   * Flushes deferred `AGENTS.md` sync during idle quiet periods (so active bursts keep warm KV cache)
   * and optionally refreshes the live Route Session context if tail exceeded budget or D_1 ran.
   */
  flushOnIdle(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed) return;
        if (this.agentsSyncPending && this.engine.config.syncAgentOnDisk) {
          this.engine.syncAgentsMd(this.state);
          this.agentsSyncPending = false;
        }

        if (!this.refreshSessionOnIdle || !this.routeSessionId) return;

        let tailExceeded = false;
        try {
          const meta = await this.engine.client.resolveRouteSession(
            this.engine.config.companionAgentId,
            this.routeSessionId,
          );
          if (meta.tracePath && fs.existsSync(meta.tracePath)) {
            const tailTokens = estimateActiveContextTokensFromTrace(
              fs.readFileSync(meta.tracePath, "utf8"),
            );
            tailExceeded =
              this.tailRefreshThresholdTokens > 0 &&
              tailTokens >= this.tailRefreshThresholdTokens;
          }
        } catch {
          // Ignore trace read error
        }

        if (tailExceeded || this.refreshPendingAfterD1) {
          const refreshed = await this.engine.client
            .triggerRouteSessionContextRefresh(
              this.routeSessionId,
              this.engine.config.companionAgentId,
            )
            .catch(() => false);
          if (refreshed) {
            this.refreshPendingAfterD1 = false;
          }
        }
      });

    this.chain = job;
    return job;
  }

  getStatus(): MicroDreamCoordinatorStatus {
    const activeL0Count = this.state.memoryIndex.filter((m) => !m.rolledUpIntoEpochId).length;
    const archiveSceneCount = readColdArchiveRecords(this.engine.config.archiveDbPath).length;
    return {
      agentId: this.engine.config.companionAgentId,
      routeSessionId: this.routeSessionId,
      running: this.running,
      indexBytes: measureMemoryIndexBytes(this.state.memoryIndex, this.state.l1MemoryIndex),
      maxIndexBytes: this.engine.config.maxIndexBytes,
      targetIndexBytes: this.engine.config.targetIndexBytes,
      activeL0Count,
      l1Count: this.state.l1MemoryIndex.length,
      archiveSceneCount,
      agentsSyncPending: this.agentsSyncPending,
      d0Runs: this.d0Runs,
      d1Runs: this.d1Runs,
      selectorId: this.engine.selector.id,
      teacherId: this.engine.teacher.id,
      pointerActivatorId: this.engine.pointerActivator.id,
      lastD0: this.lastD0,
      lastD1: this.lastD1,
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
