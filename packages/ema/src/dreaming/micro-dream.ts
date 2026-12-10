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
  type SceneMemoryIndexItem,
} from "../cognition/types.js";
import {
  type LlmCallOptions,
  PenguinServerLLMClient,
  emptyMetrics,
  sumMetrics,
} from "../cognition/llm-client.js";
import {
  extractJsonFromLlm,
  formatMemoryIndexMarkdown,
  syncCompanionAgentState,
} from "../cognition/persona-mutator.js";
import {
  StaleCognitiveStateError,
  appendColdArchiveRecord,
  mutateCognitiveStateAtomic,
  readColdArchiveRecords,
  saveCognitiveStateIfUnchanged,
} from "../compaction/archive-store.js";
import { BlindReaderForgettingTeacher } from "./forgetting-teacher.js";
import { planIndexMigration } from "./index-migration.js";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  RandomTrajectorySelector,
  appendTelemetryRecord,
  formatTurnsSnippet,
  measureMemoryIndexBytes,
  turnsToMemoryItems,
  type CompressionDreamD1Attempt,
  type CompressionDreamD1Result,
  type DreamForgettingTeacher,
  type DreamSampleSelector,
  type EmaMicroDreamConfig,
  type ExtractedOpenLoopDraft,
  type ForgettingEvalResult,
  type IndexMigrationPlan,
  type MicroDreamD0Result,
} from "./micro-dream-types.js";

export * from "./micro-dream-types.js";
export * from "./index-migration.js";
export * from "./forgetting-teacher.js";
export * from "./micro-dream-coordinator.js";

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
        config.telemetryPath || path.join(path.dirname(config.statePath), "dream-telemetry.jsonl"),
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
      state.sessionTurnCursors[canonicalSessionId] ?? state.sessionTurnCursors[routeSessionId] ?? 0;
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
    const fbChannel =
      typeof rawFallback?.channelId === "string" ? rawFallback.channelId.trim() : "";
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

    const forkRes =
      this.config.d0ExecutionMode === "incremental"
        ? await this.client
            .complete(d0Prompt, {
              agentId: this.config.evaluatorAgentId,
              provider: this.config.d0Model?.provider ?? this.config.model?.provider,
              modelId: this.config.d0Model?.modelId ?? this.config.model?.modelId,
              thinkingLevel: this.config.d0Model?.thinkingLevel ?? "low",
            })
            .then((r) => ({ ...r, usedFork: false }))
        : await this.client.completeInFork(canonicalSessionId, d0Prompt, {
            ...this.callOpts(this.config.companionAgentId),
            ...(snapshot.forkPosition ? { forkPosition: snapshot.forkPosition } : {}),
          });

    let title = "";
    let summary = "";
    let innerOSArc = "";
    let keyFacts: string[] = [];
    let extractedOpenLoops: ExtractedOpenLoopDraft[] = [];
    let resolvedLoopIds: string[] = [];
    let extractedSoftThreads: Array<{ topic: string; context: string; updatedAt: string }> = [];
    let extractedCommonGround: Array<{ dimension: string; summary: string; updatedAt: string }> =
      [];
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

    const currentIndexMarkdown = formatMemoryIndexMarkdown(snapshotMemoryIndex, snapshotL1Index);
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
        activeL0
          .map((s) => `${s.sceneId} (${s.archiveRef || `archive://L0/${s.sceneId}`})`)
          .join(", "),
        ``,
        `请严格输出纯 JSON：`,
        `{"l1MemoryIndex":[{"epochId":"L1_001","title":"...","timeSpan":"...","sourceSceneIds":["..."],"summary":"...","emotionalEvolutionArc":"...","consolidatedKeyFacts":["..."]}],"activeL0":[{"sceneId":"...","title":"...","setting":"...","summary":"...","innerOSArc":"...","keyFacts":["..."]}]}`,
      ].join("\n");

      const compRes = await this.client.complete(compressPrompt, this.callOpts());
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
          saveCognitiveStateIfUnchanged(this.config.statePath, stagedState, snapshotUpdatedAt);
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
