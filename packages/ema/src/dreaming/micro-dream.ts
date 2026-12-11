/**
 * @prism-shadow/ema - Modular Micro-Dreaming (D_0) & Forgetting-Checked Compression (D_1)
 *
 * Implements the Step-1 continuous memory loop with strict state-integrity & blind-eval gates:
 * - D_0 (Micro-Dream): runs asynchronously after processed message batches via Penguin native
 *   `POST /api/sessions/:id/fork` anchored to the exact archived trace prefix, persists raw turns
 *   idempotently to `cold-archive.sqlite`, and appends structured Memory Index entries.
 * - D_1 (Forgetting-Checked Compression Dream): triggers when Memory Index exceeds `maxIndexBytes`
 *   (default 32 KB), compresses down to `<= targetIndexBytes` (default 24 KB) across multiple
 *   attempts using a fixed sampled benchmark (`DreamSampleSelector`, default random) verified by a
 *   neutral Blind Reader + Fact Teacher (`DreamForgettingTeacher`) and a closed `planIndexMigration`
 *   structural verifier. Never commits failing, inconclusive, unclosed, or larger candidates.
 */

import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_COMMON_GROUND_DIMENSIONS,
  type CommonGroundMap,
  type CompanionCognitiveState,
  type EpochMemoryIndexItem,
  type LiveConversationTurn,
  type LlmCallMetrics,
  type MemoryItem,
  type SceneMemoryIndexItem,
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
  StaleCognitiveStateError,
  appendColdArchiveRecord,
  mutateCognitiveStateAtomic,
  readColdArchiveRecords,
  saveCognitiveStateIfUnchanged,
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
  /** True when empty archive, malformed JSON, or incomplete 1:1 coverage prevented a valid verdict. */
  inconclusive: boolean;
  inconclusiveReason?: string;
  verdicts: ForgettingVerdictItem[];
  missingFacts: string[];
  metrics: LlmCallMetrics;
}

/**
 * Evaluates whether a candidate compressed Memory Index has forgotten facts from sampled past
 * session trajectories. Enforces blind reader isolation (neutral agent seeing only candidate index).
 */
export interface DreamForgettingTeacher {
  readonly id: string;
  evaluateForgetting(params: {
    candidateIndexMarkdown: string;
    sampledTrajectories: ReadonlyArray<ColdArchiveEntry>;
    targetCharacter: string;
    passMinScore?: number;
    modelOverride?: BlindReaderTeacherOptions["model"];
  }): Promise<ForgettingEvalResult>;
}

// ---------------------------------------------------------------------------
// Pure Structural Migration Verifier (Closed L0/L1 Provenance Gate)
// ---------------------------------------------------------------------------

export interface IndexMigrationPlan {
  valid: boolean;
  reason?: string;
  nextL1: EpochMemoryIndexItem[];
  nextMemoryIndex: SceneMemoryIndexItem[];
  candidateActiveL0: SceneMemoryIndexItem[];
}

/**
 * Validates that a D_1 compression candidate forms a closed, non-destructive migration of the
 * input Memory Index snapshot:
 * - No duplicate or unknown `epochId` / `sceneId`;
 * - Every original active L0 scene appears EITHER exactly once in `candidateL0` (with code-owned
 *   `archiveRef`, `chapter`, and `order` preserved) OR explicitly inside at least one valid
 *   `candidateL1[i].sourceSceneIds`;
 * - Existing rolled-up historical L0 entries are preserved intact (and any previously existing L1
 *   epochs whose `sourceSceneIds` were not folded into new L1 are rejected unless accounted for).
 */
export function planIndexMigration(params: {
  snapshotMemoryIndex: ReadonlyArray<SceneMemoryIndexItem>;
  snapshotL1Index: ReadonlyArray<EpochMemoryIndexItem>;
  rawCandidateL1: ReadonlyArray<Partial<EpochMemoryIndexItem>>;
  rawCandidateL0: ReadonlyArray<Partial<SceneMemoryIndexItem>>;
}): IndexMigrationPlan {
  const { snapshotMemoryIndex, snapshotL1Index, rawCandidateL1, rawCandidateL0 } = params;

  const originalActiveL0 = snapshotMemoryIndex.filter((m) => !m.rolledUpIntoEpochId);
  const originalRolledUpL0 = snapshotMemoryIndex.filter((m) => Boolean(m.rolledUpIntoEpochId));
  const originalActiveMap = new Map(originalActiveL0.map((item) => [item.sceneId, item]));
  const knownSceneIds = new Set(snapshotMemoryIndex.map((item) => item.sceneId));
  const priorL1CoveredSceneIds = new Set<string>();
  for (const ep of snapshotL1Index) {
    for (const sid of ep.sourceSceneIds) {
      priorL1CoveredSceneIds.add(sid);
      knownSceneIds.add(sid);
    }
  }

  // 1. Validate & normalize candidate L1 epochs
  const seenEpochIds = new Set<string>();
  const nextL1: EpochMemoryIndexItem[] = [];
  const rolledUpToEpoch = new Map<string, string>();

  for (let idx = 0; idx < rawCandidateL1.length; idx++) {
    const raw = rawCandidateL1[idx];
    const epochId = typeof raw?.epochId === "string" ? raw.epochId.trim() : "";
    const summary = typeof raw?.summary === "string" ? raw.summary.trim() : "";
    if (!epochId || !summary) {
      return {
        valid: false,
        reason: `candidate_l1[${idx}] missing required epochId or summary`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }
    if (seenEpochIds.has(epochId)) {
      return {
        valid: false,
        reason: `duplicate_epoch_id:${epochId}`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }
    seenEpochIds.add(epochId);

    const sourceSceneIds = Array.isArray(raw.sourceSceneIds)
      ? [...new Set(raw.sourceSceneIds.map((s) => String(s || "").trim()).filter(Boolean))]
      : [];
    if (sourceSceneIds.length === 0) {
      return {
        valid: false,
        reason: `empty_sourceSceneIds:${epochId}`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }

    for (const sid of sourceSceneIds) {
      if (!knownSceneIds.has(sid)) {
        return {
          valid: false,
          reason: `unknown_source_scene_id:${sid}`,
          nextL1: [],
          nextMemoryIndex: [],
          candidateActiveL0: [],
        };
      }
      if (!rolledUpToEpoch.has(sid)) {
        rolledUpToEpoch.set(sid, epochId);
      }
    }

    nextL1.push({
      epochId,
      order: idx + 1,
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : epochId,
      timeSpan: typeof raw.timeSpan === "string" ? raw.timeSpan.trim() : "",
      sourceSceneIds,
      summary,
      emotionalEvolutionArc:
        typeof raw.emotionalEvolutionArc === "string" ? raw.emotionalEvolutionArc.trim() : "",
      consolidatedKeyFacts: Array.isArray(raw.consolidatedKeyFacts)
        ? raw.consolidatedKeyFacts.map((f) => String(f || "").trim()).filter(Boolean)
        : [],
    });
  }

  // 2. Validate & normalize candidate active L0 scenes (preserving code-owned identity/archiveRef)
  const seenActiveSceneIds = new Set<string>();
  const candidateActiveL0: SceneMemoryIndexItem[] = [];

  for (let idx = 0; idx < rawCandidateL0.length; idx++) {
    const raw = rawCandidateL0[idx];
    const sceneId = typeof raw?.sceneId === "string" ? raw.sceneId.trim() : "";
    const summary = typeof raw?.summary === "string" ? raw.summary.trim() : "";
    if (!sceneId || !summary) {
      return {
        valid: false,
        reason: `candidate_l0[${idx}] missing required sceneId or summary`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }
    if (seenActiveSceneIds.has(sceneId)) {
      return {
        valid: false,
        reason: `duplicate_active_scene_id:${sceneId}`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }
    const orig = originalActiveMap.get(sceneId);
    if (!orig) {
      return {
        valid: false,
        reason: `unknown_or_non_active_scene_id:${sceneId}`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }
    if (rolledUpToEpoch.has(sceneId)) {
      return {
        valid: false,
        reason: `scene_in_both_l0_and_l1:${sceneId}`,
        nextL1: [],
        nextMemoryIndex: [],
        candidateActiveL0: [],
      };
    }
    seenActiveSceneIds.add(sceneId);

    // Code preserves immutable provenance fields (`sceneId`, `order`, `chapter`, `archiveRef`).
    candidateActiveL0.push({
      sceneId: orig.sceneId,
      order: orig.order,
      chapter: orig.chapter,
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : orig.title,
      setting:
        typeof raw.setting === "string" && raw.setting.trim() ? raw.setting.trim() : orig.setting,
      summary,
      innerOSArc:
        typeof raw.innerOSArc === "string" && raw.innerOSArc.trim()
          ? raw.innerOSArc.trim()
          : orig.innerOSArc,
      keyFacts: Array.isArray(raw.keyFacts)
        ? raw.keyFacts.map((f) => String(f || "").trim()).filter(Boolean)
        : orig.keyFacts,
      archiveRef: orig.archiveRef || `archive://L0/${orig.sceneId}`,
      reflectionScore: orig.reflectionScore,
    });
  }

  // 3. Closure check: EVERY original active L0 scene must be accounted for (either active or rolled up)
  const missingActiveIds: string[] = [];
  const newlyRolledUpL0: SceneMemoryIndexItem[] = [];
  for (const orig of originalActiveL0) {
    if (seenActiveSceneIds.has(orig.sceneId)) continue;
    const targetEpochId = rolledUpToEpoch.get(orig.sceneId);
    if (!targetEpochId) {
      missingActiveIds.push(orig.sceneId);
      continue;
    }
    newlyRolledUpL0.push({
      ...orig,
      rolledUpIntoEpochId: targetEpochId,
    });
  }

  if (missingActiveIds.length > 0) {
    return {
      valid: false,
      reason: `unaccounted_active_l0_scenes:${missingActiveIds.join(",")}`,
      nextL1: [],
      nextMemoryIndex: [],
      candidateActiveL0: [],
    };
  }

  // 4. Prior L1 closure check: every scene previously covered by prior L1 epochs must still be covered
  const missingPriorL1Scenes: string[] = [];
  for (const sid of priorL1CoveredSceneIds) {
    if (!rolledUpToEpoch.has(sid) && !seenActiveSceneIds.has(sid)) {
      missingPriorL1Scenes.push(sid);
    }
  }
  if (missingPriorL1Scenes.length > 0) {
    return {
      valid: false,
      reason: `dropped_prior_l1_scenes:${missingPriorL1Scenes.slice(0, 8).join(",")}`,
      nextL1: [],
      nextMemoryIndex: [],
      candidateActiveL0: [],
    };
  }

  // 5. Re-anchor previously rolled-up L0 items to their new epoch ID (if consolidated)
  const migratedPriorRolledUp = originalRolledUpL0.map((orig) => ({
    ...orig,
    rolledUpIntoEpochId: rolledUpToEpoch.get(orig.sceneId) || orig.rolledUpIntoEpochId,
  }));

  if (nextL1.length === 0 && candidateActiveL0.length === 0) {
    return {
      valid: false,
      reason: "empty_candidate_index",
      nextL1: [],
      nextMemoryIndex: [],
      candidateActiveL0: [],
    };
  }

  return {
    valid: true,
    nextL1,
    nextMemoryIndex: [...migratedPriorRolledUp, ...newlyRolledUpL0, ...candidateActiveL0],
    candidateActiveL0,
  };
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
  /**
   * Neutral, memory-free agent ID used for Blind Reader & Teacher calls.
   * MUST NOT be the companion agent (which loads its own `AGENTS.md` memory into system prompt).
   * Defaults to `"default_agent"`.
   */
  evaluatorAgentId?: string;
  model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
}

/**
 * Enforces RFC-0009's `causal-and-blind-evaluation` invariant:
 * 1. Probe generator extracts 1 concrete recall question per sampled ground-truth trajectory.
 * 2. Blind Reader executes on a neutral agent (`default_agent`) seeing ONLY `candidateIndexMarkdown`.
 * 3. Fact Teacher compares ground-truth trajectories against Blind Reader answers with strict 1:1
 *    sceneId coverage, finite scores, and fail-closed `inconclusive` handling on malformed outputs.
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

  private callOpts(override?: BlindReaderTeacherOptions["model"]): LlmCallOptions {
    const activeModel =
      override?.provider && override?.modelId ? override : this.model;
    return {
      agentId: this.evaluatorAgentId,
      ...(activeModel?.provider && activeModel?.modelId
        ? { provider: activeModel.provider, modelId: activeModel.modelId }
        : {}),
      thinkingLevel: activeModel?.thinkingLevel ?? "low",
    };
  }

  async evaluateForgetting(params: {
    candidateIndexMarkdown: string;
    sampledTrajectories: ReadonlyArray<ColdArchiveEntry>;
    targetCharacter: string;
    passMinScore?: number;
    modelOverride?: BlindReaderTeacherOptions["model"];
  }): Promise<ForgettingEvalResult> {
    const passMinScore = params.passMinScore ?? 80;
    if (params.sampledTrajectories.length === 0) {
      return {
        sampledCount: 0,
        forgottenCount: 0,
        avgScore: 0,
        passed: false,
        inconclusive: true,
        inconclusiveReason: "no_archived_trajectories_to_verify",
        verdicts: [],
        missingFacts: [],
        metrics: emptyMetrics(),
      };
    }

    const expectedSceneIds = params.sampledTrajectories.map((e) => e.sceneId);
    const expectedSet = new Set(expectedSceneIds);
    const metricsList: LlmCallMetrics[] = [];
    const formattedFacts = params.sampledTrajectories
      .map((entry) => formatTrajectoryForTeacher(entry))
      .join("\n\n");

    const inconclusive = (reason: string): ForgettingEvalResult => ({
      sampledCount: expectedSceneIds.length,
      forgottenCount: expectedSceneIds.length,
      avgScore: 0,
      passed: false,
      inconclusive: true,
      inconclusiveReason: reason,
      verdicts: [],
      missingFacts: [],
      metrics: sumMetrics(metricsList),
    });

    // 1. Extract 1 concrete recall probe per sampled trajectory directly from ground-truth Facts.
    const probePrompt = [
      `[EMA_FACT_TEACHER_PROBES]`,
      `你是 EverMemoryArchive (EMA) 的记忆评测教师（Fact Teacher）。`,
      `请直接阅读以下 ${params.sampledTrajectories.length} 段真实会话轨迹（Fact），为每一段构造严格 1 个具体、可核验的回忆探针问题（测试伴侣「${params.targetCharacter}」是否仍记得该段中最重要的事件、约定、更正、对象或情绪转折）。`,
      `要求：问题中绝不泄露答案或原句关键词；必须严格覆盖下列每一个 sceneId：${expectedSceneIds.join(", ")}。`,
      ``,
      `【真实会话轨迹（Ground Truth Facts）】`,
      formattedFacts,
      ``,
      `请严格输出纯 JSON：`,
      `{"probes":[{"sceneId":"...","probeQuestion":"..."}]}`,
    ].join("\n");

    const probeRes = await this.client.complete(probePrompt, this.callOpts(params.modelOverride));
    metricsList.push(probeRes.metrics);

    const probeByScene = new Map<string, string>();
    try {
      const parsed = extractJsonFromLlm<{
        probes?: Array<{ sceneId?: unknown; probeQuestion?: unknown }>;
      }>(probeRes.text);
      if (!Array.isArray(parsed?.probes)) {
        return inconclusive("invalid_probes_json_shape");
      }
      for (const p of parsed.probes) {
        if (typeof p?.sceneId !== "string" || typeof p?.probeQuestion !== "string") continue;
        const sid = p.sceneId.trim();
        const q = p.probeQuestion.trim();
        if (!expectedSet.has(sid) || !q || probeByScene.has(sid)) continue;
        probeByScene.set(sid, q);
      }
    } catch {
      return inconclusive("probes_json_parse_failed");
    }

    if (probeByScene.size !== expectedSceneIds.length) {
      return inconclusive(
        `incomplete_probe_coverage:${probeByScene.size}/${expectedSceneIds.length}`,
      );
    }

    const orderedProbes = expectedSceneIds.map((sceneId) => ({
      sceneId,
      probeQuestion: probeByScene.get(sceneId)!,
    }));

    // 2. Blind Reader: clean neutral agent seeing ONLY the candidate compressed Memory Index.
    const blindPrompt = [
      `[EMA_BLIND_READER_RECALL]`,
      `你是「${params.targetCharacter}」。现在你只能看到下方这份候选记忆索引（没有任何原始聊天记录）。`,
      `请**严格仅根据下方候选记忆索引**逐题作答：记得就准确说出事件、人物、时间/约定与心境并指出依据；如果索引里确实没提到，必须如实回答「未提及/不记得」，绝不编造。`,
      ``,
      `【候选记忆索引】`,
      params.candidateIndexMarkdown,
      ``,
      `【待回忆问题】`,
      orderedProbes.map((p, idx) => `${idx + 1}. [${p.sceneId}] ${p.probeQuestion}`).join("\n"),
      ``,
      `请严格输出纯 JSON（覆盖全部 sceneId）：`,
      `{"answers":[{"sceneId":"...","recall":"..."}]}`,
    ].join("\n");

    const blindRes = await this.client.complete(blindPrompt, this.callOpts(params.modelOverride));
    metricsList.push(blindRes.metrics);

    const answerMap = new Map<string, string>();
    try {
      const parsed = extractJsonFromLlm<{
        answers?: Array<{ sceneId?: unknown; recall?: unknown }>;
      }>(blindRes.text);
      if (!Array.isArray(parsed?.answers)) {
        return inconclusive("invalid_blind_reader_json_shape");
      }
      for (const a of parsed.answers) {
        if (typeof a?.sceneId !== "string" || typeof a?.recall !== "string") continue;
        const sid = a.sceneId.trim();
        const recall = a.recall.trim();
        if (!expectedSet.has(sid) || !recall || answerMap.has(sid)) continue;
        answerMap.set(sid, recall);
      }
    } catch {
      return inconclusive("blind_reader_json_parse_failed");
    }

    if (answerMap.size !== expectedSceneIds.length) {
      return inconclusive(
        `incomplete_blind_reader_coverage:${answerMap.size}/${expectedSceneIds.length}`,
      );
    }

    // 3. Fact Teacher Judge: reads ground-truth trajectories + Blind Reader's recall -> verdicts.
    const qaBundle = orderedProbes
      .map(
        (p, idx) =>
          `${idx + 1}. sceneId=${p.sceneId}\n   探针问题: ${p.probeQuestion}\n   盲读回忆: ${answerMap.get(p.sceneId)}`,
      )
      .join("\n");

    const judgePrompt = [
      `[EMA_FACT_TEACHER_JUDGE]`,
      `你是 EMA 的遗忘评判教师（Fact Teacher）。`,
      `请对照【真实会话轨迹（Ground Truth Facts）】与【盲读器仅凭候选索引做出的回忆】，逐条评判：候选索引是否已经遗忘或失真了该段过往的关键事实？`,
      `评分标准：`,
      `- ${passMinScore}~100 分：关键事实、主体、约定/更正与核心情绪基本保留（forgotten=false）；`,
      `- 0~${passMinScore - 1} 分：核心事实丢失、人物/时间错乱、或盲读器回答「不记得/未提及」（forgotten=true，必须在 missingFact 中用精炼短句写明遗漏的关键事实）。`,
      ``,
      `【真实会话轨迹】`,
      formattedFacts,
      ``,
      `【盲读问答记录】`,
      qaBundle,
      ``,
      `请严格输出纯 JSON（必须覆盖全部 sceneId：${expectedSceneIds.join(", ")}）：`,
      `{"verdicts":[{"sceneId":"...","forgotten":false,"score":90,"missingFact":"","reason":"..."}]}`,
    ].join("\n");

    const judgeRes = await this.client.complete(judgePrompt, this.callOpts(params.modelOverride));
    metricsList.push(judgeRes.metrics);

    const verdictByScene = new Map<
      string,
      { forgotten: boolean; score: number; missingFact?: string; reason: string }
    >();
    try {
      const parsed = extractJsonFromLlm<{
        verdicts?: Array<{
          sceneId?: unknown;
          forgotten?: unknown;
          score?: unknown;
          missingFact?: unknown;
          reason?: unknown;
        }>;
      }>(judgeRes.text);
      if (!Array.isArray(parsed?.verdicts)) {
        return inconclusive("invalid_judge_json_shape");
      }
      for (const v of parsed.verdicts) {
        if (typeof v?.sceneId !== "string") continue;
        const sid = v.sceneId.trim();
        if (!expectedSet.has(sid) || verdictByScene.has(sid)) continue;
        if (typeof v.score !== "number" || !Number.isFinite(v.score)) {
          return inconclusive(`non_numeric_score:${sid}`);
        }
        const score = Math.max(0, Math.min(100, v.score));
        // Enforce consistency: a score below passMinScore is always treated as forgotten.
        const forgotten =
          score < passMinScore || (typeof v.forgotten === "boolean" ? v.forgotten : false);
        const missingFact =
          typeof v.missingFact === "string" && v.missingFact.trim()
            ? v.missingFact.trim()
            : undefined;
        verdictByScene.set(sid, {
          forgotten,
          score,
          missingFact,
          reason: typeof v.reason === "string" ? v.reason.trim() : "",
        });
      }
    } catch {
      return inconclusive("judge_json_parse_failed");
    }

    if (verdictByScene.size !== expectedSceneIds.length) {
      return inconclusive(
        `incomplete_judge_coverage:${verdictByScene.size}/${expectedSceneIds.length}`,
      );
    }

    const verdicts: ForgettingVerdictItem[] = orderedProbes.map((p) => {
      const matched = verdictByScene.get(p.sceneId)!;
      return {
        sceneId: p.sceneId,
        archiveRef: `archive://L0/${p.sceneId}`,
        probeQuestion: p.probeQuestion,
        blindRecall: answerMap.get(p.sceneId)!,
        forgotten: matched.forgotten,
        score: matched.score,
        ...(matched.missingFact ? { missingFact: matched.missingFact } : {}),
        reason: matched.reason,
      };
    });

    const forgottenCount = verdicts.filter((v) => v.forgotten).length;
    const avgScore = Number(
      (verdicts.reduce((acc, v) => acc + v.score, 0) / verdicts.length).toFixed(2),
    );
    const missingFacts = verdicts
      .filter((v) => v.forgotten && v.missingFact)
      .map((v) => v.missingFact as string);

    return {
      sampledCount: verdicts.length,
      forgottenCount,
      avgScore,
      passed: forgottenCount === 0 && avgScore >= passMinScore,
      inconclusive: false,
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
  /** Neutral stateless agent ID for Blind Reader & Teacher (default: "default_agent"). */
  evaluatorAgentId?: string;
  archiveDbPath: string;
  statePath: string;
  telemetryPath?: string;
  appDataDir?: string;
  /** Optional path to persona.toml so AGENTS.md sync refreshes immutable speech style anchors. */
  personaTomlPath?: string;
  syncAgentOnDisk?: boolean;
  /**
   * When to overwrite `AGENTS.md` after D_0:
   * - `"on_idle_or_d1"` (default): D_0 persists state without busting active chat KV cache;
   *   `AGENTS.md` is flushed on idle timer or immediately after an accepted D_1 compression.
   * - `"immediate"`: overwrite `AGENTS.md` after every D_0 run.
   */
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  /** Trigger D_1 when rendered Memory Index UTF-8 bytes exceed this limit (default: 32 KB). */
  maxIndexBytes?: number;
  /** Target UTF-8 byte ceiling for D_1 compression (default: 24 KB). */
  targetIndexBytes?: number;
  /** Maximum compression attempts in D_1 (default: 4). */
  d1MaxAttempts?: number;
  /** Number of archived session trajectories sampled once per D_1 run (default: 5). */
  d1SampleCount?: number;
  /** Minimum average Fact-Teacher score for D_1 acceptance (default: 80). */
  d1PassMinScore?: number;
  /** Model override for single-model D_0 / D_1 (falls back to agent default if omitted). */
  model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
  /**
   * Execution mode for D_0 summarization:
   * - `"fork"` (default for legacy tests): forks the entire foreground route session.
   * - `"incremental"`: sends only the newly arrived turn snippet + active open loops to a stateless
   *   background completion (~1.8k tokens instead of forking 49k+ stale tool outputs).
   */
  d0ExecutionMode?: "fork" | "incremental";
  /** Optional model override specifically for incremental D_0 (e.g. `penguin-go` / `gemini-3.8-flash`). */
  d0Model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
  /** Optional dynamic resolver called before each D_0 run to pick the latest light model. */
  d0ModelResolver?: () =>
    | Promise<EmaMicroDreamConfig["d0Model"] | undefined>
    | EmaMicroDreamConfig["d0Model"]
    | undefined;
  /** Pluggable modules (RFC-0009 ready). */
  selector?: DreamSampleSelector;
  teacher?: DreamForgettingTeacher;
  /** Optional hook: returns currently open loops for the exact single active scope. */
  getOpenLoopsForScope?: (route: {
    world: string;
    channelId: string;
    scope: string;
  }) => ReadonlyArray<{ id: string; title: string; summary: string }>;
  /**
   * Optional hook: atomically persists newly extracted Open Loops & resolved IDs from a
   * single-scope D_0 batch BEFORE D_0 commits its cursor. Must be idempotent by `batchKey`.
   */
  onOpenLoopsExtracted?: (payload: {
    batchKey: string;
    scope: string;
    world: string;
    channelId: string;
    sourceRef: string;
    eventTimestampMs: number;
    extracted: ReadonlyArray<{ title: string; summary: string; dueInMinutes?: number }>;
    resolvedLoopIds: ReadonlyArray<string>;
  }) => void;
}

export interface ExtractedOpenLoopDraft {
  title: string;
  summary: string;
  dueInMinutes?: number;
}

export interface MicroDreamD0Result {
  status: "committed" | "no_work" | "rejected_invalid_output";
  skipped: boolean;
  reason?: string;
  routeSessionId: string;
  usedFork: boolean;
  archivedTurnsCount: number;
  newSceneItem?: SceneMemoryIndexItem;
  extractedOpenLoops?: ExtractedOpenLoopDraft[];
  resolvedLoopIds?: string[];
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
  migrationValid: boolean;
  rejectReason?: string;
  evalResult?: ForgettingEvalResult;
  compressionMetrics: LlmCallMetrics;
}

export interface CompressionDreamD1Result {
  skipped: boolean;
  reason?: string;
  rejectReason?: string;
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
    inputText: `[${t.timestamp} | ${t.channel} | ${t.sender}] ${t.inputText}`,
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
  } catch (err) {
    console.warn(
      `[EMA MicroDream] Telemetry append failed (${telemetryPath}):`,
      err instanceof Error ? err.message : String(err),
    );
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
    personaTomlPath?: string;
    syncAgentOnDisk: boolean;
    syncAgentsPolicy: "immediate" | "on_idle_or_d1";
    maxIndexBytes: number;
    targetIndexBytes: number;
    d1MaxAttempts: number;
    d1SampleCount: number;
    d1PassMinScore: number;
    model?: EmaMicroDreamConfig["model"];
    d0ExecutionMode: "fork" | "incremental";
    d0Model?: EmaMicroDreamConfig["d0Model"];
  };

  public readonly client: PenguinServerLLMClient;
  public readonly selector: DreamSampleSelector;
  public readonly teacher: DreamForgettingTeacher;
  private readonly d0ModelResolver?: EmaMicroDreamConfig["d0ModelResolver"];
  private readonly getOpenLoopsForScope?: EmaMicroDreamConfig["getOpenLoopsForScope"];
  private readonly onOpenLoopsExtracted?: EmaMicroDreamConfig["onOpenLoopsExtracted"];

  constructor(
    config: EmaMicroDreamConfig,
    options?: {
      client?: PenguinServerLLMClient;
    },
  ) {
    const maxIndexBytes = config.maxIndexBytes ?? DEFAULT_D1_MAX_INDEX_BYTES;
    const targetIndexBytes = config.targetIndexBytes ?? DEFAULT_D1_TARGET_INDEX_BYTES;
    if (
      !Number.isFinite(maxIndexBytes) ||
      !Number.isFinite(targetIndexBytes) ||
      maxIndexBytes <= 0 ||
      targetIndexBytes <= 0 ||
      targetIndexBytes >= maxIndexBytes
    ) {
      throw new Error(
        `Invalid micro-dream byte thresholds: targetIndexBytes (${targetIndexBytes}) must be > 0 and < maxIndexBytes (${maxIndexBytes}).`,
      );
    }

    this.config = {
      targetCharacter: config.targetCharacter || "Companion",
      protagonistCharacter: config.protagonistCharacter || "Owner",
      companionAgentId: config.companionAgentId,
      // Neutral stateless agent by default so Blind Reader never inherits companion AGENTS.md memory.
      evaluatorAgentId: config.evaluatorAgentId || "default_agent",
      archiveDbPath: config.archiveDbPath,
      statePath: config.statePath,
      telemetryPath:
        config.telemetryPath ||
        path.join(path.dirname(config.statePath), "dream-telemetry.jsonl"),
      appDataDir: config.appDataDir,
      personaTomlPath: config.personaTomlPath,
      syncAgentOnDisk: config.syncAgentOnDisk ?? true,
      syncAgentsPolicy: config.syncAgentsPolicy ?? "on_idle_or_d1",
      maxIndexBytes,
      targetIndexBytes,
      d1MaxAttempts: Math.max(1, config.d1MaxAttempts ?? 4),
      d1SampleCount: Math.max(1, config.d1SampleCount ?? 5),
      d1PassMinScore: config.d1PassMinScore ?? 80,
      model: config.model,
      d0ExecutionMode: config.d0ExecutionMode ?? "fork",
      d0Model: config.d0Model,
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
    this.d0ModelResolver = config.d0ModelResolver;
    this.getOpenLoopsForScope = config.getOpenLoopsForScope;
    this.onOpenLoopsExtracted = config.onOpenLoopsExtracted;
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

  private async resolveD0ModelConfig(): Promise<EmaMicroDreamConfig["d0Model"] | undefined> {
    if (this.d0ModelResolver) {
      try {
        const dynamicModel = await this.d0ModelResolver();
        if (dynamicModel?.provider && dynamicModel?.modelId) {
          return dynamicModel;
        }
      } catch {
        // Fall back to static d0Model / model config
      }
    }
    return this.config.d0Model;
  }

  /**
   * D_0 (Micro-Dream):
   * Reads a consistent trace snapshot (turns + exact fork position), archives raw turns
   * idempotently into `cold-archive.sqlite`, forks the live session at that exact position to
   * synthesize a structured Memory Index item, persists state before mutating memory/cursor,
   * and triggers D_1 automatically if the Memory Index exceeds `maxIndexBytes`.
   */
  async runMicroDreamD0(
    state: CompanionCognitiveState,
    options: {
      routeSessionId: string;
      tracePathOverride?: string;
      forceSyncAgentsMd?: boolean;
      /**
       * Optional explicit scope route used ONLY for non-XML single-scope sessions (e.g. CLI/Studio/MCP
       * where turns carry no `<world>:<channel>` tags). Ignored whenever trace turns contain explicit
       * `<world>:<channel>` routes so mixed-channel sessions never leak across scopes.
       */
      fallbackScopeRoute?: {
        world: string;
        channelId: string;
        scope?: string;
      };
    },
  ): Promise<MicroDreamD0Result> {
    const { routeSessionId, tracePathOverride } = options;
    const indexBytesBefore = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const snapshot = await this.client.readRouteSessionTurns(
      this.config.companionAgentId,
      routeSessionId,
      {
        defaultSender: this.config.protagonistCharacter,
        tracePathOverride,
      },
    );

    const canonicalSessionId = snapshot.sessionId || routeSessionId;
    const lastCursor =
      state.sessionTurnCursors[canonicalSessionId] ??
      state.sessionTurnCursors[routeSessionId] ??
      0;
    const newTurns = snapshot.turns.filter((t) => t.turnIndex > lastCursor);
    if (newTurns.length === 0) {
      return {
        status: "no_work",
        skipped: true,
        reason: "no_new_turns",
        routeSessionId: canonicalSessionId,
        usedFork: false,
        archivedTurnsCount: 0,
        indexBytesBefore,
        indexBytesAfter: indexBytesBefore,
        agentsMdSynced: false,
        d1Triggered: false,
        metrics: emptyMetrics(),
      };
    }

    const firstTurn = newTurns[0];
    const lastTurn = newTurns[newTurns.length - 1];
    // Deterministic idempotent sceneId independent of `state.memoryIndex.length`
    const sessionTag = canonicalSessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-8) || "live";
    const sceneId = `live_${sessionTag}_${firstTurn.turnIndex}_${lastTurn.turnIndex}`;
    const archiveId = `arc_${sceneId}`;
    const nextOrder =
      state.memoryIndex.reduce((max, item) => Math.max(max, item.order || 0), 0) + 1;
    const dateTag = (firstTurn.timestamp || new Date().toISOString()).slice(0, 10);
    const channels = [...new Set(newTurns.map((t) => t.channel).filter(Boolean))];
    const setting = `${dateTag} · ${channels.join(", ") || "direct"}`;
    const defaultTitle = `${firstTurn.inputText.replace(/\s+/g, " ").slice(0, 18) || sceneId}…`;
    const memoryItems = turnsToMemoryItems(sceneId, newTurns);

    // 1. Archive raw turns idempotently (upsert keyed by deterministic `sceneId` + `turn_id`).
    const archiveRef = appendColdArchiveRecord(this.config.archiveDbPath, {
      archiveId,
      sceneId,
      title: defaultTitle,
      setting,
      items: memoryItems,
    });

    // 2. Fork at the exact snapshot forkPosition so fork prefix matches the archived batch.
    // Strict scope hygiene: ONLY enable Open-Loop extraction when ALL new turns belong to a single
    // explicit `<world>:<channel>` scope, OR when the ENTIRE session history (`snapshot.turns`)
    // contains zero explicit `<world>:<channel>` tags and the caller binds a consistent `fallbackScopeRoute`.
    const allSessionExplicitChannels = [
      ...new Set(snapshot.turns.map((t) => t.channel).filter((c) => Boolean(c && c.includes(":")))),
    ];
    const entireSessionDirectOnly = allSessionExplicitChannels.length === 0;
    const rawFallback = options.fallbackScopeRoute;
    const fbWorld = typeof rawFallback?.world === "string" ? rawFallback.world.trim() : "";
    const fbChannel = typeof rawFallback?.channelId === "string" ? rawFallback.channelId.trim() : "";
    const fbScope =
      typeof rawFallback?.scope === "string" && rawFallback.scope.trim()
        ? rawFallback.scope.trim()
        : fbChannel;
    const fbSafe =
      Boolean(fbWorld && fbChannel && fbScope) &&
      !/[\s\x00-\x1f]/.test(fbWorld) &&
      !/[\s\x00-\x1f]/.test(fbChannel) &&
      !/[\s\x00-\x1f]/.test(fbScope) &&
      (!fbChannel.includes(":") || fbChannel.startsWith(`${fbWorld}:`));
    const validFallback =
      entireSessionDirectOnly && fbSafe
        ? { world: fbWorld, channelId: fbChannel, scope: fbScope }
        : null;

    const singleExplicitScope =
      Boolean(this.onOpenLoopsExtracted) &&
      ((channels.length === 1 && channels[0].includes(":")) || Boolean(validFallback));
    const primaryChannel = singleExplicitScope
      ? validFallback
        ? validFallback.channelId
        : channels[0]
      : "";
    const primaryWorld = singleExplicitScope
      ? validFallback
        ? validFallback.world
        : primaryChannel.split(":")[0]
      : "";
    const primaryScope = singleExplicitScope
      ? validFallback
        ? validFallback.scope
        : primaryChannel
      : "";
    const existingOpenLoops =
      singleExplicitScope && this.getOpenLoopsForScope
        ? this.getOpenLoopsForScope({
            world: primaryWorld,
            channelId: primaryChannel,
            scope: primaryScope,
          })
        : [];
    const existingLoopsHint =
      existingOpenLoops.length > 0
        ? [
            ``,
            `【当前该频道未闭合事件（如本组对话已明确完成/取消/答复结果，请把其 id 填入 resolvedLoopIds）】`,
            ...existingOpenLoops.map((l) => `- [${l.id}] ${l.title}: ${l.summary}`),
          ].join("\n")
        : "";

    const d0Prompt = singleExplicitScope
      ? [
          `[EMA 后台微做梦 D_0 — 仅整理记忆索引，严禁调用任何工具或发送消息]`,
          `你刚刚处理完一组新消息（回合 ${firstTurn.turnIndex}..${lastTurn.turnIndex}，频道：${primaryChannel}，冷归档指针：${archiveRef}）。`,
          `请以「${this.config.targetCharacter}」的第一人称视角，把刚刚这组新互动浓缩成一条极简、高信息密度的 Memory Index 项，要求保留所有关键事实、人物/频道上下文、时间约定、更正与情绪变化，绝不编造；提到关系主角时保持与人设一致的称呼（优先用「${state.protagonistName || "主人"}」，不要生硬改叫「对方」）。`,
          `同时仅基于下方【本组新增轨迹摘要】判断是否有值得后续跟进的「未闭合事件（openLoops）」（没有则填空数组，绝不要混入其他频道的历史）：既包含显式承诺（如「这就去淘歌」，dueInMinutes 填 3~10），也包含低门槛状态关怀（如 ${state.protagonistName || "主人"} 发了「[睡觉觉]/好困/好累/去忙一会儿」，可记 1 条 60~150 分钟后的温柔回访点，方便之后轻声问候）。`,
          `另外可选提取三项轻社交沉淀（没有就留空，绝不硬凑）：`,
          `- softThreads：随口提过的偏好、正在忙的事、有趣小梗（供之后自然回响，不是硬承诺）；`,
          `- commonGroundUpdates：从对话中新了解到的 ${state.protagonistName || "主人"} 生活维度（维度参考：作息与日常节奏/喜欢的音乐与曲风/日常饮食与小确幸/放松解压方式/最近在忙的事/爱看的作品与梗）；`,
          `- chemistryLesson：仅在出现明确的喜好边界或纠偏时，用 1 句 30 字以内、符合角色温软口吻的第一人称相处心得记下（严禁把乐评术语或社交技巧模板写成心得），没有则填 ""。`,
          ``,
          `【本组新增轨迹摘要】`,
          formatTurnsSnippet(newTurns),
          existingLoopsHint,
          ``,
          `请严格输出纯 JSON（不要多余文本）：`,
          `{"title":"12字以内短标题","summary":"120字以内高密度摘要","innerOSArc":"60字以内内心情绪变化","keyFacts":["关键事实/约定/偏好1"],"openLoops":[{"title":"10字以内钩子","summary":"一句具体背景","dueInMinutes":5}],"resolvedLoopIds":[],"softThreads":[{"topic":"短主题","context":"一句背景"}],"commonGroundUpdates":[{"dimension":"维度名","summary":"一句具体了解"}],"chemistryLesson":""}`,
        ].join("\n")
      : [
          `[EMA 后台微做梦 D_0 — 仅整理记忆索引，严禁调用任何工具或发送消息]`,
          `你刚刚处理完一组新消息（回合 ${firstTurn.turnIndex}..${lastTurn.turnIndex}，频道：${channels.join(", ") || "direct"}，冷归档指针：${archiveRef}）。`,
          `请以「${this.config.targetCharacter}」的第一人称视角，把刚刚这组新互动浓缩成一条极简、高信息密度的 Memory Index 项，要求保留所有关键事实、人物/频道上下文、时间约定、更正与情绪变化，绝不编造。`,
          ``,
          `【本组新增轨迹摘要】`,
          formatTurnsSnippet(newTurns),
          ``,
          `请严格输出纯 JSON（不要多余文本）：`,
          `{"title":"12字以内短标题","summary":"120字以内高密度摘要","innerOSArc":"60字以内内心情绪变化","keyFacts":["关键事实/约定/偏好1","关键事实2"]}`,
        ].join("\n");

    const resolvedD0Model = await this.resolveD0ModelConfig();
    const effectiveD0Provider = resolvedD0Model?.provider ?? this.config.model?.provider;
    const effectiveD0ModelId = resolvedD0Model?.modelId ?? this.config.model?.modelId;
    const effectiveD0ThinkingLevel =
      resolvedD0Model?.thinkingLevel ?? this.config.model?.thinkingLevel ?? "low";

    const forkRes =
      this.config.d0ExecutionMode === "incremental"
        ? await this.client
            .complete(d0Prompt, {
              agentId: this.config.evaluatorAgentId,
              provider: effectiveD0Provider,
              modelId: effectiveD0ModelId,
              thinkingLevel: effectiveD0ThinkingLevel,
            })
            .then((r) => ({ ...r, usedFork: false }))
        : await this.client.completeInFork(canonicalSessionId, d0Prompt, {
            ...this.callOpts(this.config.companionAgentId),
            ...(effectiveD0Provider && effectiveD0ModelId
              ? { provider: effectiveD0Provider, modelId: effectiveD0ModelId }
              : {}),
            ...(snapshot.forkPosition ? { forkPosition: snapshot.forkPosition } : {}),
          });
    const d0TelemetryProvider =
      (forkRes as { provider?: string }).provider ?? effectiveD0Provider;
    const d0TelemetryModelId =
      (forkRes as { modelId?: string }).modelId ?? effectiveD0ModelId;

    let title = "";
    let summary = "";
    let innerOSArc = "";
    let keyFacts: string[] = [];
    let extractedOpenLoops: ExtractedOpenLoopDraft[] = [];
    let resolvedLoopIds: string[] = [];
    let extractedSoftThreads: Array<{ topic: string; context: string; updatedAt: string }> = [];
    let extractedCommonGround: Array<{ dimension: string; summary: string; updatedAt: string }> = [];
    let chemistryLesson = "";

    try {
      const parsed = extractJsonFromLlm<{
        title?: unknown;
        summary?: unknown;
        innerOSArc?: unknown;
        keyFacts?: unknown;
        openLoops?: unknown;
        resolvedLoopIds?: unknown;
        softThreads?: unknown;
        commonGroundUpdates?: unknown;
        chemistryLesson?: unknown;
      }>(forkRes.text);
      title = typeof parsed?.title === "string" ? parsed.title.trim().slice(0, 40) : "";
      summary = typeof parsed?.summary === "string" ? parsed.summary.trim() : "";
      innerOSArc = typeof parsed?.innerOSArc === "string" ? parsed.innerOSArc.trim() : "";
      if (Array.isArray(parsed?.keyFacts)) {
        keyFacts = parsed.keyFacts
          .map((f) => String(f || "").trim())
          .filter(Boolean)
          .slice(0, 5);
      }
      if (singleExplicitScope && Array.isArray(parsed?.openLoops)) {
        extractedOpenLoops = parsed.openLoops
          .filter(
            (item: any) =>
              item &&
              typeof item === "object" &&
              typeof item.title === "string" &&
              item.title.trim() &&
              typeof item.summary === "string" &&
              item.summary.trim(),
          )
          .map((item: any) => ({
            title: String(item.title).trim().slice(0, 80),
            summary: String(item.summary).trim().slice(0, 300),
            ...(typeof item.dueInMinutes === "number" &&
            Number.isFinite(item.dueInMinutes) &&
            item.dueInMinutes > 0
              ? { dueInMinutes: Math.min(item.dueInMinutes, 14 * 24 * 60) }
              : {}),
          }))
          .slice(0, 4);
      }
      if (singleExplicitScope && Array.isArray(parsed?.resolvedLoopIds)) {
        const validIds = new Set(existingOpenLoops.map((l) => l.id));
        resolvedLoopIds = parsed.resolvedLoopIds
          .map((id) => String(id || "").trim())
          .filter((id) => validIds.has(id));
      }
      if (Array.isArray(parsed?.softThreads)) {
        const nowIso = new Date().toISOString();
        extractedSoftThreads = parsed.softThreads
          .filter(
            (item: any) =>
              item &&
              typeof item === "object" &&
              typeof item.topic === "string" &&
              item.topic.trim() &&
              typeof item.context === "string" &&
              item.context.trim(),
          )
          .map((item: any) => ({
            topic: String(item.topic).trim().slice(0, 32),
            context: String(item.context).trim().slice(0, 120),
            updatedAt: nowIso,
          }))
          .slice(0, 3);
      }
      if (Array.isArray(parsed?.commonGroundUpdates)) {
        const nowIso = new Date().toISOString();
        extractedCommonGround = parsed.commonGroundUpdates
          .filter(
            (item: any) =>
              item &&
              typeof item === "object" &&
              typeof item.dimension === "string" &&
              item.dimension.trim() &&
              typeof item.summary === "string" &&
              item.summary.trim(),
          )
          .map((item: any) => ({
            dimension: String(item.dimension).trim().slice(0, 24),
            summary: String(item.summary).trim().slice(0, 120),
            updatedAt: nowIso,
          }))
          .slice(0, 3);
      }
      if (typeof parsed?.chemistryLesson === "string" && parsed.chemistryLesson.trim()) {
        chemistryLesson = parsed.chemistryLesson.trim().slice(0, 80);
      }
    } catch {
      // Handled by strict validation below
    }

    // Reject malformed/empty model output rather than committing fabricated text & advancing cursor.
    if (!summary) {
      appendTelemetryRecord(this.config.telemetryPath, {
        kind: "D0",
        status: "rejected_invalid_output",
        routeSessionId: canonicalSessionId,
        usedFork: forkRes.usedFork,
        ...(d0TelemetryProvider ? { provider: d0TelemetryProvider } : {}),
        ...(d0TelemetryModelId ? { modelId: d0TelemetryModelId } : {}),
        sceneId,
        archivedTurnsCount: newTurns.length,
        metrics: forkRes.metrics,
      });
      return {
        status: "rejected_invalid_output",
        skipped: false,
        reason: "invalid_d0_json_output",
        routeSessionId: canonicalSessionId,
        usedFork: forkRes.usedFork,
        archivedTurnsCount: newTurns.length,
        indexBytesBefore,
        indexBytesAfter: indexBytesBefore,
        agentsMdSynced: false,
        d1Triggered: false,
        metrics: forkRes.metrics,
      };
    }

    const newSceneItem: SceneMemoryIndexItem = {
      sceneId,
      order: nextOrder,
      chapter: "live_runtime",
      title: title || defaultTitle,
      setting,
      summary,
      innerOSArc: innerOSArc || lastTurn.latentOS.slice(0, 60) || "",
      keyFacts,
      archiveRef,
      ...(singleExplicitScope && primaryScope ? { scope: primaryScope } : {}),
    };

    // Apply idempotent Open-Loop delta BEFORE advancing D_0 cursor so a SQLite failure is retryable!
    if (
      singleExplicitScope &&
      this.onOpenLoopsExtracted &&
      (extractedOpenLoops.length > 0 || resolvedLoopIds.length > 0)
    ) {
      const parsedEventMs = Date.parse(lastTurn.timestamp);
      const eventTimestampMs = Number.isFinite(parsedEventMs) ? parsedEventMs : Date.now();
      this.onOpenLoopsExtracted({
        batchKey: `${archiveRef}|${primaryWorld}|${primaryChannel}|${primaryScope}`,
        scope: primaryScope,
        world: primaryWorld,
        channelId: primaryChannel,
        sourceRef: archiveRef,
        eventTimestampMs,
        extracted: extractedOpenLoops,
        resolvedLoopIds,
      });
    }

    // Transactional commit under cross-process lock: re-reads latest disk state so any concurrent
    // human ArchiveView edit/removal of older scenes is preserved while appending our new scene!
    const { state: committedState } = mutateCognitiveStateAtomic(
      this.config.statePath,
      state,
      (latest) => {
        const nextMemoryIndex = [
          ...latest.memoryIndex.filter((m) => m.sceneId !== sceneId),
          newSceneItem,
        ];
        const nextCursors = {
          ...latest.sessionTurnCursors,
          [canonicalSessionId]: lastTurn.turnIndex,
        };
        let nextPlaybook = Array.isArray(latest.relationshipPlaybook)
          ? [...latest.relationshipPlaybook]
          : [];
        if (chemistryLesson && !nextPlaybook.includes(chemistryLesson)) {
          nextPlaybook.push(chemistryLesson);
          if (nextPlaybook.length > 8) nextPlaybook = nextPlaybook.slice(-8);
        }
        let nextSoftThreads = Array.isArray(latest.softThreads) ? [...latest.softThreads] : [];
        if (extractedSoftThreads.length > 0) {
          for (const st of extractedSoftThreads) {
            nextSoftThreads = nextSoftThreads.filter((x) => x.topic !== st.topic);
            nextSoftThreads.push(st);
          }
          if (nextSoftThreads.length > 6) nextSoftThreads = nextSoftThreads.slice(-6);
        }
        let nextCommonGround: CommonGroundMap | undefined = latest.commonGround
          ? {
              explored: [...(latest.commonGround.explored || [])],
              openDimensions: [...(latest.commonGround.openDimensions || [])],
            }
          : undefined;
        if (extractedCommonGround.length > 0) {
          if (!nextCommonGround) {
            nextCommonGround = {
              explored: [],
              openDimensions: [...DEFAULT_COMMON_GROUND_DIMENSIONS],
            };
          }
          for (const cg of extractedCommonGround) {
            nextCommonGround.explored = nextCommonGround.explored.filter(
              (x) => x.dimension !== cg.dimension,
            );
            nextCommonGround.explored.push(cg);
            nextCommonGround.openDimensions = nextCommonGround.openDimensions.filter(
              (d) => d !== cg.dimension,
            );
          }
          if (nextCommonGround.explored.length > 12) {
            nextCommonGround.explored = nextCommonGround.explored.slice(-12);
          }
        }
        return {
          nextState: {
            ...latest,
            memoryIndex: nextMemoryIndex,
            sessionTurnCursors: nextCursors,
            ...(nextPlaybook.length > 0 ? { relationshipPlaybook: nextPlaybook } : {}),
            ...(nextSoftThreads.length > 0 ? { softThreads: nextSoftThreads } : {}),
            ...(nextCommonGround ? { commonGround: nextCommonGround } : {}),
          },
          result: undefined,
        };
      },
    );
    state.memoryIndex = committedState.memoryIndex;
    state.l1MemoryIndex = committedState.l1MemoryIndex;
    state.sessionTurnCursors = committedState.sessionTurnCursors;
    state.relationshipPlaybook = committedState.relationshipPlaybook;
    state.softThreads = committedState.softThreads;
    state.commonGround = committedState.commonGround;
    state.updatedAt = committedState.updatedAt;

    let indexBytesAfter = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const metricsList: LlmCallMetrics[] = [forkRes.metrics];

    let d1Triggered = false;
    let d1Result: CompressionDreamD1Result | undefined;
    let agentsMdSynced = false;

    if (indexBytesAfter > this.config.maxIndexBytes) {
      d1Triggered = true;
      d1Result = await this.runCompressionDreamD1(state, { force: true });
      metricsList.push(d1Result.metrics);
      indexBytesAfter = d1Result.bytesAfter;
      agentsMdSynced = d1Result.accepted && this.config.syncAgentOnDisk;
    }

    if (
      !agentsMdSynced &&
      this.config.syncAgentOnDisk &&
      (options.forceSyncAgentsMd || this.config.syncAgentsPolicy === "immediate")
    ) {
      this.syncAgentsMd(state);
      agentsMdSynced = true;
    }

    const totalMetrics = sumMetrics(metricsList);
    appendTelemetryRecord(this.config.telemetryPath, {
      kind: "D0",
      status: "committed",
      routeSessionId: canonicalSessionId,
      usedFork: forkRes.usedFork,
      ...(d0TelemetryProvider ? { provider: d0TelemetryProvider } : {}),
      ...(d0TelemetryModelId ? { modelId: d0TelemetryModelId } : {}),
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
      status: "committed",
      skipped: false,
      routeSessionId: canonicalSessionId,
      usedFork: forkRes.usedFork,
      archivedTurnsCount: newTurns.length,
      newSceneItem,
      ...(extractedOpenLoops.length > 0 ? { extractedOpenLoops } : {}),
      ...(resolvedLoopIds.length > 0 ? { resolvedLoopIds } : {}),
      indexBytesBefore,
      indexBytesAfter,
      agentsMdSynced,
      d1Triggered,
      d1Result,
      metrics: totalMetrics,
    };
  }

  /**
   * D_1 (Forgetting-Checked Compression Dream):
   * Compresses the Memory Index down to `<= targetIndexBytes` across up to `d1MaxAttempts`
   * attempts against a FIXED sampled trajectory benchmark verified by a neutral Blind Reader +
   * Fact Teacher and closed structural migration verifier (`planIndexMigration`).
   *
   * Strict commit rule: ONLY commits if a candidate simultaneously passes structural migration
   * closure, satisfies `<= targetIndexBytes`, strictly shrinks `bytesBefore`, and passes the
   * Blind Reader + Fact Teacher forgetting gate (0 forgotten, non-inconclusive, score >= threshold).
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

    const snapshotMemoryIndex = structuredClone(state.memoryIndex);
    const snapshotL1Index = structuredClone(state.l1MemoryIndex);
    const snapshotUpdatedAt = state.updatedAt;
    const archiveRecords = readColdArchiveRecords(this.config.archiveDbPath);

    // Fix the verification benchmark ONCE for the entire D_1 run so attempts are comparable.
    const fixedSampledTrajectories = this.selector.select(
      archiveRecords,
      this.config.d1SampleCount,
    );
    if (fixedSampledTrajectories.length === 0) {
      return {
        skipped: true,
        reason: "no_archived_trajectories_for_verification",
        rejectReason: "no_archived_trajectories_for_verification",
        bytesBefore,
        bytesAfter: bytesBefore,
        maxIndexBytes: this.config.maxIndexBytes,
        targetIndexBytes: this.config.targetIndexBytes,
        attemptsRun: 0,
        accepted: false,
        bestForgottenCount: 0,
        bestAvgScore: 0,
        attempts: [],
        metrics: emptyMetrics(),
      };
    }

    const currentIndexMarkdown = formatMemoryIndexMarkdown(
      snapshotMemoryIndex,
      snapshotL1Index,
    );
    const activeL0 = snapshotMemoryIndex.filter((m) => !m.rolledUpIntoEpochId);

    const attempts: CompressionDreamD1Attempt[] = [];
    const metricsList: LlmCallMetrics[] = [];
    let feedbackMissingFacts: string[] = [];
    let lastRejectHint = "";

    let acceptedCandidate: {
      migration: IndexMigrationPlan;
      bytes: number;
      evalResult: ForgettingEvalResult;
    } | null = null;

    let bestObservedForgotten = fixedSampledTrajectories.length;
    let bestObservedAvgScore = 0;
    const d1EffectiveModel = this.config.model?.provider && this.config.model?.modelId
      ? this.config.model
      : await this.resolveD0ModelConfig();
    const d1CallOpts: LlmCallOptions = {
      agentId: this.config.evaluatorAgentId,
      ...(d1EffectiveModel?.provider && d1EffectiveModel?.modelId
        ? { provider: d1EffectiveModel.provider, modelId: d1EffectiveModel.modelId }
        : {}),
      thinkingLevel: d1EffectiveModel?.thinkingLevel ?? this.config.model?.thinkingLevel ?? "low",
    };
    let lastCompProvider = d1EffectiveModel?.provider;
    let lastCompModelId = d1EffectiveModel?.modelId;

    for (let attempt = 1; attempt <= this.config.d1MaxAttempts; attempt++) {
      const targetCharsHint = Math.floor(this.config.targetIndexBytes / 3);
      const compressPrompt = [
        `[EMA_D1_COMPRESS]`,
        `你是 EverMemoryArchive (EMA) 的记忆压缩与整理引擎（D_1 遗忘门控压缩，第 ${attempt}/${this.config.d1MaxAttempts} 轮）。`,
        `当前记忆索引体积为 ${bytesBefore} 字节（触发上限 ${this.config.maxIndexBytes} 字节）。`,
        `请将下面的全部记忆整理压缩至 **严格不超过 ${this.config.targetIndexBytes} 字节（且严格小于 ${bytesBefore} 字节，约 ${targetCharsHint} 个汉字/字符以内）**：`,
        `1. 把较早的连续 L0 场景归并整理为紧凑的 L1 阶段记忆（l1MemoryIndex），保留近期重要场景为 L0（activeL0）；`,
        `2. **严格闭包要求**：下方列出的每一个现有活跃 L0 sceneId，必须且仅能出现在 \`activeL0\` 或某个 \`l1MemoryIndex[].sourceSceneIds\` 中一次（绝不遗漏、不重复、不编造新 ID）；`,
        `3. 合并重复事实时保留最新有效值，保留关键人物、频道/受众边界、承诺约定、喜好禁忌与核心情绪脉络。`,
        ...(lastRejectHint ? [`\n【上一轮未通过原因】\n${lastRejectHint}`] : []),
        ...(feedbackMissingFacts.length > 0
          ? [
              `\n【上一轮 Fact Teacher 检出的遗忘事实（本轮必须补回）】`,
              ...feedbackMissingFacts.map((f, idx) => `${idx + 1}. ${f}`),
            ]
          : []),
        ``,
        `【当前完整记忆索引（${bytesBefore} bytes）】`,
        currentIndexMarkdown,
        ``,
        `【必须完整覆盖的活跃 L0 sceneId 列表】`,
        activeL0.map((s) => `${s.sceneId} (${s.archiveRef || `archive://L0/${s.sceneId}`})`).join(", "),
        ``,
        `请严格输出纯 JSON：`,
        `{"l1MemoryIndex":[{"epochId":"L1_001","title":"...","timeSpan":"...","sourceSceneIds":["..."],"summary":"...","emotionalEvolutionArc":"...","consolidatedKeyFacts":["..."]}],"activeL0":[{"sceneId":"...","title":"...","setting":"...","summary":"...","innerOSArc":"...","keyFacts":["..."]}]}`,
      ].join("\n");

      const compRes = await this.client.complete(compressPrompt, d1CallOpts);
      if ((compRes as { provider?: string }).provider) {
        lastCompProvider = (compRes as { provider?: string }).provider;
      }
      if ((compRes as { modelId?: string }).modelId) {
        lastCompModelId = (compRes as { modelId?: string }).modelId;
      }
      metricsList.push(compRes.metrics);

      let rawL1: Array<Partial<EpochMemoryIndexItem>> = [];
      let rawL0: Array<Partial<SceneMemoryIndexItem>> = [];
      try {
        const parsed = extractJsonFromLlm<{
          l1MemoryIndex?: unknown;
          activeL0?: unknown;
        }>(compRes.text);
        if (!parsed || typeof parsed !== "object") {
          throw new Error("Non-object JSON");
        }
        rawL1 = Array.isArray(parsed.l1MemoryIndex)
          ? (parsed.l1MemoryIndex as Array<Partial<EpochMemoryIndexItem>>)
          : [];
        rawL0 = Array.isArray(parsed.activeL0)
          ? (parsed.activeL0 as Array<Partial<SceneMemoryIndexItem>>)
          : [];
      } catch {
        const rejectReason = "invalid_compression_json";
        attempts.push({
          attempt,
          candidateBytes: bytesBefore,
          withinBudget: false,
          migrationValid: false,
          rejectReason,
          compressionMetrics: compRes.metrics,
        });
        lastRejectHint = "上一轮未输出合法 JSON，请严格输出指定字段的纯 JSON。";
        continue;
      }

      const migration = planIndexMigration({
        snapshotMemoryIndex,
        snapshotL1Index,
        rawCandidateL1: rawL1,
        rawCandidateL0: rawL0,
      });

      if (!migration.valid) {
        const rejectReason = `invalid_migration:${migration.reason}`;
        attempts.push({
          attempt,
          candidateBytes: bytesBefore,
          withinBudget: false,
          migrationValid: false,
          rejectReason,
          compressionMetrics: compRes.metrics,
        });
        lastRejectHint = `上一轮索引迁移未通过闭包校验（${migration.reason}）：每个原活跃 sceneId 必须恰好保留在 activeL0 或某个 l1MemoryIndex.sourceSceneIds 中。`;
        continue;
      }

      const candidateMarkdown = formatMemoryIndexMarkdown(
        migration.nextMemoryIndex,
        migration.nextL1,
      );
      const candidateBytes = Buffer.byteLength(candidateMarkdown, "utf8");
      const withinBudget = candidateBytes <= this.config.targetIndexBytes;
      const strictlyShrunk = candidateBytes < bytesBefore;

      // Evaluate forgetting on the FIXED sampled benchmark via Blind Reader + Fact Teacher.
      const evalResult = await this.teacher.evaluateForgetting({
        candidateIndexMarkdown: candidateMarkdown,
        sampledTrajectories: fixedSampledTrajectories,
        targetCharacter: this.config.targetCharacter,
        passMinScore: this.config.d1PassMinScore,
        ...(d1EffectiveModel?.provider && d1EffectiveModel?.modelId
          ? { modelOverride: d1EffectiveModel }
          : {}),
      });
      metricsList.push(evalResult.metrics);

      if (!evalResult.inconclusive) {
        if (
          evalResult.forgottenCount < bestObservedForgotten ||
          (evalResult.forgottenCount === bestObservedForgotten &&
            evalResult.avgScore > bestObservedAvgScore)
        ) {
          bestObservedForgotten = evalResult.forgottenCount;
          bestObservedAvgScore = evalResult.avgScore;
        }
      }

      let rejectReason: string | undefined;
      if (!withinBudget) {
        rejectReason = `exceeds_target_bytes:${candidateBytes}>${this.config.targetIndexBytes}`;
      } else if (!strictlyShrunk) {
        rejectReason = `did_not_shrink:${candidateBytes}>=${bytesBefore}`;
      } else if (evalResult.inconclusive) {
        rejectReason = `inconclusive_eval:${evalResult.inconclusiveReason || "unknown"}`;
      } else if (!evalResult.passed) {
        rejectReason = `forgetting_gate_failed:forgotten=${evalResult.forgottenCount},score=${evalResult.avgScore}`;
      }

      attempts.push({
        attempt,
        candidateBytes,
        withinBudget,
        migrationValid: true,
        ...(rejectReason ? { rejectReason } : {}),
        evalResult,
        compressionMetrics: compRes.metrics,
      });

      if (!rejectReason) {
        acceptedCandidate = {
          migration,
          bytes: candidateBytes,
          evalResult,
        };
        break;
      }

      lastRejectHint = !withinBudget
        ? `上一轮压缩后仍为 ${candidateBytes} 字节（超出目标 ${this.config.targetIndexBytes} 字节），请进一步精简重复措辞，务必压到 ${this.config.targetIndexBytes} 字节以内。`
        : !strictlyShrunk
          ? `上一轮压缩后为 ${candidateBytes} 字节，没有小于原体积 ${bytesBefore} 字节，请进一步精简。`
          : evalResult.inconclusive
            ? `上一轮评测结果不确定（${evalResult.inconclusiveReason}），请保持结构清晰后重试。`
            : "";

      if (evalResult.missingFacts.length > 0) {
        const merged = new Set([...feedbackMissingFacts, ...evalResult.missingFacts]);
        feedbackMissingFacts = [...merged].slice(-12);
      }
    }

    let accepted = false;
    let bytesAfter = bytesBefore;
    let finalRejectReason: string | undefined;

    if (acceptedCandidate) {
      // Cross-process optimistic CAS revision check under lock: refuse to overwrite if disk or
      // in-memory state mutated concurrently during D_1 (e.g. human ArchiveView edit/removal).
      if (state.updatedAt !== snapshotUpdatedAt) {
        finalRejectReason = "stale_state_revision_during_d1";
      } else {
        const stagedState: CompanionCognitiveState = {
          ...state,
          l1MemoryIndex: acceptedCandidate.migration.nextL1,
          memoryIndex: acceptedCandidate.migration.nextMemoryIndex,
          updatedAt: snapshotUpdatedAt,
        };
        try {
          saveCognitiveStateIfUnchanged(
            this.config.statePath,
            stagedState,
            snapshotUpdatedAt,
          );
          state.l1MemoryIndex = acceptedCandidate.migration.nextL1;
          state.memoryIndex = acceptedCandidate.migration.nextMemoryIndex;
          state.updatedAt = stagedState.updatedAt;
          if (this.config.syncAgentOnDisk) {
            this.syncAgentsMd(state);
          }
          accepted = true;
          bytesAfter = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
        } catch (err) {
          if (err instanceof StaleCognitiveStateError) {
            finalRejectReason = "stale_state_revision_during_d1";
          } else {
            throw err;
          }
        }
      }
    } else {
      finalRejectReason =
        attempts[attempts.length - 1]?.rejectReason || "no_candidate_passed_d1_gate";
    }

    const totalMetrics = sumMetrics(metricsList);
    appendTelemetryRecord(this.config.telemetryPath, {
      kind: "D1",
      selectorId: this.selector.id,
      teacherId: this.teacher.id,
      ...(lastCompProvider ? { provider: lastCompProvider } : {}),
      ...(lastCompModelId ? { modelId: lastCompModelId } : {}),
      bytesBefore,
      bytesAfter,
      maxIndexBytes: this.config.maxIndexBytes,
      targetIndexBytes: this.config.targetIndexBytes,
      attemptsRun: attempts.length,
      accepted,
      ...(finalRejectReason ? { rejectReason: finalRejectReason } : {}),
      bestForgottenCount: acceptedCandidate
        ? acceptedCandidate.evalResult.forgottenCount
        : bestObservedForgotten,
      bestAvgScore: acceptedCandidate
        ? acceptedCandidate.evalResult.avgScore
        : bestObservedAvgScore,
      missingFactCount: acceptedCandidate ? 0 : feedbackMissingFacts.length,
      metrics: totalMetrics,
    });

    return {
      skipped: false,
      ...(finalRejectReason ? { rejectReason: finalRejectReason } : {}),
      bytesBefore,
      bytesAfter,
      maxIndexBytes: this.config.maxIndexBytes,
      targetIndexBytes: this.config.targetIndexBytes,
      attemptsRun: attempts.length,
      accepted,
      bestForgottenCount: acceptedCandidate
        ? acceptedCandidate.evalResult.forgottenCount
        : bestObservedForgotten,
      bestAvgScore: acceptedCandidate
        ? acceptedCandidate.evalResult.avgScore
        : bestObservedAvgScore,
      attempts,
      metrics: totalMetrics,
    };
  }

  public syncAgentsMd(state: CompanionCognitiveState): void {
    syncCompanionAgentState({
      personality: state.personality,
      memoryIndex: state.memoryIndex,
      l1MemoryIndex: state.l1MemoryIndex,
      relationshipPlaybook: state.relationshipPlaybook,
      softThreads: state.softThreads,
      commonGround: state.commonGround,
      agentId: this.config.companionAgentId,
      protagonistName: state.protagonistName,
      appDataDir: this.config.appDataDir,
      ...(this.config.personaTomlPath ? { personaTomlPath: this.config.personaTomlPath } : {}),
    });
  }
}

// ---------------------------------------------------------------------------
// Per-Persona Non-Blocking Micro-Dream Coordinator
// ---------------------------------------------------------------------------

export interface MicroDreamCoordinatorOptions {
  engine: EmaMicroDreamEngine;
  state: CompanionCognitiveState;
  /** Minimum batch notifications required before triggering D_0 immediately (default: 1). */
  d0MinBatchTurns?: number;
  /** Debounce window in ms when pending batches < d0MinBatchTurns (default: 150_000 ms). */
  d0BatchDelayMs?: number;
  /** Idle quiet window before flushing deferred AGENTS.md sync / tail rotation (default: 5 min). */
  idleFlushMs?: number;
  /** Rotate foreground session on idle when active tail tokens reach this budget (default: 48K). */
  tailRefreshThresholdTokens?: number;
  /** Whether to rotate foreground session on idle when tail exceeds budget or after D_1. */
  refreshSessionOnIdle?: boolean;
  /** Optional EMA-native session rotation hook (clears bloated routeSessionId after AGENTS.md sync without calling Penguin /compact). */
  onIdleSessionRotate?: (oldSessionId: string, tailTokens: number) => void | Promise<void>;
  onD0?: (res: MicroDreamD0Result) => void;
  /** Optional actor enabled predicate; when false, idle/D0/D1 background work skips fail-closed. */
  isActorEnabled?: () => boolean;
  onD1?: (res: CompressionDreamD1Result) => void;
}

export interface MicroDreamCoordinatorStatus {
  agentId: string;
  routeSessionId: string | null;
  running: boolean;
  pendingD0: boolean;
  indexBytes: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  activeL0Count: number;
  l1Count: number;
  archiveSceneCount: number;
  stateRevision: number;
  syncedRevision: number;
  agentsSyncPending: boolean;
  d0Runs: number;
  d1Runs: number;
  selectorId: string;
  teacherId: string;
  lastD0: {
    at: string;
    status: MicroDreamD0Result["status"];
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
    rejectReason?: string;
    bestForgottenCount: number;
    bestAvgScore: number;
  } | null;
}

export class EmaMicroDreamCoordinator {
  private readonly engine: EmaMicroDreamEngine;
  private readonly state: CompanionCognitiveState;
  private readonly d0MinBatchTurns: number;
  private readonly d0BatchDelayMs: number;
  private readonly idleFlushMs: number;
  private readonly tailRefreshThresholdTokens: number;
  private readonly refreshSessionOnIdle: boolean;
  private readonly onIdleSessionRotate?: (oldSessionId: string, tailTokens: number) => void | Promise<void>;
  private readonly onD0?: (res: MicroDreamD0Result) => void;
  private readonly isActorEnabled?: () => boolean;
  private readonly onD1?: (res: CompressionDreamD1Result) => void;

  private chain: Promise<unknown> = Promise.resolve();
  private running = false;
  private pendingD0SessionId: string | null = null;
  private d0Queued = false;
  private d0QueuedCount = 0;
  private pendingBatchNotifications = 0;
  private d0DebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private routeSessionId: string | null = null;
  private activityGeneration = 0;
  private stateRevision = 0;
  private syncedRevision = 0;
  private refreshPendingAfterD1 = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private d0Runs = 0;
  private d1Runs = 0;
  private lastD0: MicroDreamCoordinatorStatus["lastD0"] = null;
  private lastD1: MicroDreamCoordinatorStatus["lastD1"] = null;

  constructor(options: MicroDreamCoordinatorOptions) {
    this.engine = options.engine;
    this.state = options.state;
    this.d0MinBatchTurns = Math.max(1, Math.round(options.d0MinBatchTurns ?? 1));
    this.d0BatchDelayMs = Math.max(0, Math.round(options.d0BatchDelayMs ?? 150_000));
    this.idleFlushMs = options.idleFlushMs ?? 5 * 60_000;
    this.tailRefreshThresholdTokens = options.tailRefreshThresholdTokens ?? 48_000;
    this.refreshSessionOnIdle = options.refreshSessionOnIdle ?? false;
    this.onIdleSessionRotate = options.onIdleSessionRotate;
    this.onD0 = options.onD0;
    this.isActorEnabled = options.isActorEnabled;
    this.onD1 = options.onD1;
  }

  private isActorDisabled(): boolean {
    return Boolean(this.isActorEnabled && !this.isActorEnabled());
  }

  private scheduleIdleFlush(): void {
    if (this.disposed || this.isActorDisabled()) return;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const scheduledGen = this.activityGeneration;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.flushOnIdle(scheduledGen).catch((err) => {
        console.error(`[EMA MicroDream] Idle flush error:`, err);
      });
    }, this.idleFlushMs);
    this.idleTimer.unref?.();
  }

  /**
   * Non-blocking hook called right after the foreground agent finishes processing a message batch.
   * Coalesces rapid triggers to at most 1 pending D_0 job behind an in-flight run for this companion's
   * single route session (`actor.session`).
   */
  private clearD0DebounceTimer(): void {
    if (this.d0DebounceTimer) {
      clearTimeout(this.d0DebounceTimer);
      this.d0DebounceTimer = null;
    }
  }

  private async executeD0Run(
    sid: string,
    options?: { forceSyncAgentsMd?: boolean; tracePathOverride?: string },
  ): Promise<MicroDreamD0Result | null> {
    if (this.disposed || this.isActorDisabled()) return null;
    this.running = true;
    const prevUpdatedAt = this.state.updatedAt;
    try {
      const res = await this.engine.runMicroDreamD0(this.state, {
        routeSessionId: sid,
        forceSyncAgentsMd: options?.forceSyncAgentsMd,
        tracePathOverride: options?.tracePathOverride,
      });
      if (this.state.updatedAt !== prevUpdatedAt) {
        this.stateRevision += 1;
      }
      if (!res.skipped) {
        this.d0Runs += 1;
        this.lastD0 = {
          at: new Date().toISOString(),
          status: res.status,
          usedFork: res.usedFork,
          archivedTurnsCount: res.archivedTurnsCount,
          indexBytesAfter: res.indexBytesAfter,
          d1Triggered: res.d1Triggered,
        };
        if (res.agentsMdSynced) {
          this.syncedRevision = this.stateRevision;
        } else if (this.stateRevision > this.syncedRevision) {
          this.scheduleIdleFlush();
        }
        if (res.d1Triggered && res.d1Result) {
          this.recordD1Result(res.d1Result);
        }
        this.onD0?.(res);
      }
      return res;
    } catch (err) {
      if (this.state.updatedAt !== prevUpdatedAt) {
        this.stateRevision += 1;
        this.scheduleIdleFlush();
      }
      console.error(`[EMA MicroDream D_0] Background error:`, err);
      return null;
    } finally {
      this.running = false;
    }
  }

  notifyBatchProcessed(routeSessionId: string): void {
    if (this.disposed || !routeSessionId || this.isActorDisabled()) return;

    // P2-1: Flush any buffered tail turns for a previous session before switching buffer to new routeSessionId
    if (this.pendingD0SessionId && this.pendingD0SessionId !== routeSessionId) {
      const staleSessionId = this.pendingD0SessionId;
      this.clearD0DebounceTimer();
      this.pendingBatchNotifications = 0;
      this.pendingD0SessionId = null;
      void this.triggerD0(staleSessionId, { explicitSessionOnly: true });
    }

    this.activityGeneration += 1;
    this.routeSessionId = routeSessionId;
    this.pendingBatchNotifications += 1;
    this.scheduleIdleFlush();

    if (this.pendingBatchNotifications >= this.d0MinBatchTurns) {
      this.clearD0DebounceTimer();
      this.pendingBatchNotifications = 0;
      this.pendingD0SessionId = routeSessionId;
      if (this.d0Queued) {
        return;
      }
      void this.triggerD0(routeSessionId);
      return;
    }

    this.pendingD0SessionId = routeSessionId;
    this.clearD0DebounceTimer();
    const targetSid = routeSessionId;
    this.d0DebounceTimer = setTimeout(() => {
      this.d0DebounceTimer = null;
      if (this.disposed || this.isActorDisabled()) return;
      this.pendingBatchNotifications = 0;
      if (this.d0Queued) {
        return;
      }
      void this.triggerD0(targetSid);
    }, this.d0BatchDelayMs);
    this.d0DebounceTimer.unref?.();
  }

  triggerD0(
    routeSessionId?: string,
    options?: {
      forceSyncAgentsMd?: boolean;
      tracePathOverride?: string;
      explicitSessionOnly?: boolean;
    },
  ): Promise<MicroDreamD0Result | null> {
    const targetSessionId = routeSessionId || this.routeSessionId;
    if (this.disposed || !targetSessionId || this.isActorDisabled()) return Promise.resolve(null);

    if (options?.explicitSessionOnly) {
      const explicitJob = this.chain
        .catch(() => {})
        .then(async () => this.executeD0Run(targetSessionId, options));
      this.chain = explicitJob;
      return explicitJob;
    }

    this.routeSessionId = targetSessionId;
    this.d0QueuedCount += 1;
    this.d0Queued = true;

    const job = this.chain
      .catch(() => {})
      .then(async () => {
        this.d0QueuedCount = Math.max(0, this.d0QueuedCount - 1);
        this.d0Queued = this.d0QueuedCount > 0;
        this.clearD0DebounceTimer();
        this.pendingBatchNotifications = 0;
        const sid = this.pendingD0SessionId || targetSessionId;
        this.pendingD0SessionId = null;
        return this.executeD0Run(sid, options);
      });

    this.chain = job;
    return job;
  }

  triggerD1(options?: { force?: boolean }): Promise<CompressionDreamD1Result | null> {
    if (this.disposed || this.isActorDisabled()) return Promise.resolve(null);
    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed || this.isActorDisabled()) return null;
        this.running = true;
        const prevUpdatedAt = this.state.updatedAt;
        try {
          const res = await this.engine.runCompressionDreamD1(this.state, {
            force: options?.force ?? true,
          });
          if (this.state.updatedAt !== prevUpdatedAt) {
            this.stateRevision += 1;
          }
          if (!res.skipped) {
            this.recordD1Result(res);
          }
          return res;
        } catch (err) {
          if (this.state.updatedAt !== prevUpdatedAt) {
            this.stateRevision += 1;
            this.scheduleIdleFlush();
          }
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
      ...(res.rejectReason ? { rejectReason: res.rejectReason } : {}),
      bestForgottenCount: res.bestForgottenCount,
      bestAvgScore: res.bestAvgScore,
    };
    if (res.accepted) {
      this.syncedRevision = this.stateRevision;
      this.refreshPendingAfterD1 = true;
      this.scheduleIdleFlush();
    }
    this.onD1?.(res);
  }

  /**
   * Flushes deferred `AGENTS.md` sync during idle quiet periods (so active bursts keep warm KV cache).
   * Captures `{ sessionId, activityGeneration }` before async work and aborts stale session rotation
   * if new foreground activity arrived in the meantime.
   */
  flushOnIdle(expectedGeneration?: number): Promise<void> {
    if (this.disposed || this.isActorDisabled()) return Promise.resolve();
    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed || this.isActorDisabled()) return;
        if (
          expectedGeneration !== undefined &&
          this.activityGeneration !== expectedGeneration
        ) {
          return;
        }

        if (
          this.pendingBatchNotifications > 0 ||
          this.d0DebounceTimer !== null ||
          (this.pendingD0SessionId !== null && !this.d0Queued)
        ) {
          this.clearD0DebounceTimer();
          const pendingSid = this.pendingD0SessionId || this.routeSessionId;
          this.pendingBatchNotifications = 0;
          this.pendingD0SessionId = null;
          if (pendingSid) {
            await this.executeD0Run(pendingSid);
          }
        }

        if (this.disposed || this.isActorDisabled()) return;

        if (this.stateRevision > this.syncedRevision && this.engine.config.syncAgentOnDisk) {
          this.engine.syncAgentsMd(this.state);
          this.syncedRevision = this.stateRevision;
        }

        const targetSessionId = this.routeSessionId;
        const capturedGen = this.activityGeneration;
        if (!this.refreshSessionOnIdle || !targetSessionId) return;

        let tailExceeded = false;
        let tailTokens = 0;
        try {
          const meta = await this.engine.client.resolveRouteSession(
            this.engine.config.companionAgentId,
            targetSessionId,
          );
          if (meta.tracePath && fs.existsSync(meta.tracePath)) {
            tailTokens = estimateActiveContextTokensFromTrace(
              fs.readFileSync(meta.tracePath, "utf8"),
            );
            tailExceeded =
              this.tailRefreshThresholdTokens > 0 &&
              tailTokens >= this.tailRefreshThresholdTokens;
          }
        } catch {
          // Ignore trace read error
        }

        // Re-verify quiet generation and session identity after async I/O before rotating context.
        if (
          this.disposed ||
          this.isActorDisabled() ||
          this.activityGeneration !== capturedGen ||
          this.routeSessionId !== targetSessionId
        ) {
          return;
        }

        if (tailExceeded || this.refreshPendingAfterD1) {
          let refreshed = false;
          if (this.onIdleSessionRotate) {
            try {
              await this.onIdleSessionRotate(targetSessionId, tailTokens);
              refreshed = true;
            } catch {
              refreshed = false;
            }
          } else {
            refreshed = await this.engine.client
              .triggerRouteSessionContextRefresh(
                targetSessionId,
                this.engine.config.companionAgentId,
              )
              .catch(() => false);
          }
          if (refreshed) {
            this.refreshPendingAfterD1 = false;
            this.routeSessionId = null;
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
      pendingD0: this.pendingD0SessionId !== null || this.d0Queued,
      indexBytes: measureMemoryIndexBytes(this.state.memoryIndex, this.state.l1MemoryIndex),
      maxIndexBytes: this.engine.config.maxIndexBytes,
      targetIndexBytes: this.engine.config.targetIndexBytes,
      activeL0Count,
      l1Count: this.state.l1MemoryIndex.length,
      archiveSceneCount,
      stateRevision: this.stateRevision,
      syncedRevision: this.syncedRevision,
      agentsSyncPending: this.stateRevision > this.syncedRevision,
      d0Runs: this.d0Runs,
      d1Runs: this.d1Runs,
      selectorId: this.engine.selector.id,
      teacherId: this.engine.teacher.id,
      lastD0: this.lastD0,
      lastD1: this.lastD1,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.pendingD0SessionId = null;
    this.d0QueuedCount = 0;
    this.d0Queued = false;
    this.pendingBatchNotifications = 0;
    this.clearD0DebounceTimer();
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
