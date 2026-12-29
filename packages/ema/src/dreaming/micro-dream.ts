/**
 * @prism-shadow/ema - Modular Micro-Dreaming (D_0) & Forgetting-Checked Compression (D_1)
 *
 * Implements the Step-1 continuous memory loop with strict state-integrity & blind-eval gates:
 * - D_0 (Micro-Dream): archives new turns idempotently and sends only that batch to
 *   a separate evaluator for a structured Memory Index entry.
 * - D_1 (Forgetting-Checked Compression Dream): triggers when Memory Index exceeds `maxIndexBytes`
 *   (default 32 KB), compresses down to `<= targetIndexBytes` (default 24 KB) across multiple
 *   attempts using a fixed sampled benchmark (`DreamSampleSelector`, default random) verified by a
 *   neutral Blind Reader + Fact Teacher (`DreamForgettingTeacher`) and a closed `planIndexMigration`
 *   structural verifier. Never commits failing, inconclusive, unclosed, or larger candidates.
 */

import {
  type CompanionCognitiveState,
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
import { memoryScope, type committedActorTurns } from "../cognition/actor-memory.js";
import { BlindReaderForgettingTeacher } from "./forgetting-teacher.js";
import { planIndexMigration } from "./index-migration.js";
import {
  buildCompressionDreamD1Prompt,
  buildMicroDreamD0Prompt,
  parseMicroDreamD0Output,
} from "./micro-dream-prompts.js";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  RandomTrajectorySelector,
  measureMemoryIndexBytes,
  turnsToMemoryItems,
  type CompressionDreamD1Attempt,
  type CompressionDreamD1Result,
  type DreamForgettingTeacher,
  type DreamSampleSelector,
  type EmaMicroDreamConfig,
  type ForgettingEvalResult,
  type IndexMigrationPlan,
  type MicroDreamD0Result,
} from "./micro-dream-types.js";

export * from "./micro-dream-types.js";
export * from "./index-migration.js";
export * from "./forgetting-teacher.js";
export * from "./micro-dream-coordinator.js";

type ReadActorTurns = (cursors: Readonly<Record<string, number>>) => ReturnType<typeof committedActorTurns>;

function compressionCandidate(text: string) {
  try {
    const data = extractJsonFromLlm<{ l1MemoryIndex?: unknown; activeL0?: unknown }>(text);
    if (!data || typeof data !== "object") return;
    return {
      rawCandidateL1: Array.isArray(data.l1MemoryIndex) ? data.l1MemoryIndex : [],
      rawCandidateL0: Array.isArray(data.activeL0) ? data.activeL0 : [],
    };
  } catch {
    return;
  }
}

type ReportUsage = (stage: "D0" | "D1", metrics: LlmCallMetrics, model: LlmCallOptions) => void;

export class EmaMicroDreamEngine {
  public readonly config;
  public readonly client: PenguinServerLLMClient;
  public readonly selector: DreamSampleSelector;
  public readonly teacher: DreamForgettingTeacher;
  private readonly readActorTurns?: ReadActorTurns;
  private readonly onUsage?: ReportUsage;

  // A live scene is projected on the next turn, not installed as identity.
  // Standalone archive maintenance retains its prefix sync policy.
  get autoSync() {
    return this.config.syncAgentOnDisk && (!this.readActorTurns || this.config.syncAgentsPolicy === "immediate");
  }

  constructor(
    config: EmaMicroDreamConfig,
    options?: {
      client?: PenguinServerLLMClient;
      readActorTurns?: ReadActorTurns;
      onUsage?: ReportUsage;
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

    const { selector, teacher, ...settings } = config;
    this.config = {
      ...settings,
      targetCharacter: config.targetCharacter || "Companion",
      protagonistCharacter: config.protagonistCharacter || "Owner",
      // Neutral stateless agent by default so Blind Reader never inherits companion AGENTS.md memory.
      evaluatorAgentId: config.evaluatorAgentId || "default_agent",
      syncAgentOnDisk: config.syncAgentOnDisk ?? true,
      syncAgentsPolicy: config.syncAgentsPolicy ?? "on_idle_or_d1",
      maxIndexBytes,
      targetIndexBytes,
      d1MaxAttempts: Math.max(1, config.d1MaxAttempts ?? 4),
      d1SampleCount: Math.max(1, config.d1SampleCount ?? 5),
      d1PassMinScore: config.d1PassMinScore ?? 80,
    };

    this.client = options?.client || new PenguinServerLLMClient();
    this.onUsage = options?.onUsage;
    this.selector = selector || new RandomTrajectorySelector();
    this.teacher =
      teacher ||
      new BlindReaderForgettingTeacher({
        client: { complete: (prompt, opts) => this.complete("D1", prompt, opts) },
        evaluatorAgentId: this.config.evaluatorAgentId,
        model: this.config.model,
      });
    this.readActorTurns = options?.readActorTurns;
  }

  // Charge the returned call before parsing or beginning the next attempt.
  // Stage totals also include child calls; those are diagnostics, not bills.
  private async complete(stage: "D0" | "D1", prompt: string, options: LlmCallOptions = {}) {
    const result = await this.client.complete(prompt, options);
    const m = result.metrics;
    if (m.promptTokens || m.cachedTokens || m.responseTokens || m.costUsd) this.onUsage?.(stage, m, options);
    return result;
  }

  private callOpts(): LlmCallOptions {
    return {
      agentId: this.config.evaluatorAgentId,
      ...(this.config.model?.provider && this.config.model?.modelId
        ? { provider: this.config.model.provider, modelId: this.config.model.modelId }
        : {}),
      thinkingLevel: this.config.model?.thinkingLevel ?? "low",
    };
  }

  /**
   * D_0 (Micro-Dream):
   * Archive the new turns from a single snapshot before summarizing them.
   * Commit a valid index item and its cursor together under the state lock,
   * then trigger D_1 if the Memory Index exceeds `maxIndexBytes`.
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
    // A live reader owns its cursor. Only standalone trace readers and explicit
    // replays resolve a model session, never a missing or reset Actor archive.
    const cursors = state.sessionTurnCursors;
    const read = !tracePathOverride && this.readActorTurns;
    const snapshot = read ? read(cursors) : await this.client.readRouteSessionTurns(
      this.config.companionAgentId, routeSessionId,
      { defaultSender: this.config.protagonistCharacter, tracePathOverride },
    );
    const canonicalSessionId = snapshot.sessionId || routeSessionId;
    const newTurns = read ? snapshot.turns : snapshot.turns.filter(
      t => t.turnIndex > (cursors[canonicalSessionId] ?? cursors[routeSessionId] ?? 0),
    );
    const batch = { routeSessionId: canonicalSessionId, archivedTurnsCount: newTurns.length };
    const unchanged = {
      ...batch, indexBytesBefore, indexBytesAfter: indexBytesBefore, agentsMdSynced: false, d1Triggered: false,
    };
    if (!newTurns.length) {
      return { ...unchanged, status: "no_work", skipped: true, reason: "no_new_turns", metrics: emptyMetrics() };
    }

    const firstTurn = newTurns[0];
    const lastTurn = newTurns[newTurns.length - 1];
    // Deterministic idempotent sceneId independent of `state.memoryIndex.length`
    const sessionTag = canonicalSessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-8) || "live";
    const sceneId = `live_${sessionTag}_${firstTurn.turnIndex}_${lastTurn.turnIndex}`;
    const archiveId = `arc_${sceneId}`;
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

    const pin = this.config.memoryRoute;
    const world = firstTurn.world;
    const same = newTurns.every(t => t.channel === firstTurn.channel && t.world === world);
    const scope = !same ? undefined : world
      ? memoryScope(world, firstTurn.channel, pin && { ...pin, world: pin.world ?? world })
      : pin?.channelId === firstTurn.channel ? pin.scope : undefined;
    const d0Prompt = buildMicroDreamD0Prompt({
      targetCharacter: this.config.targetCharacter,
      firstTurnIndex: firstTurn.turnIndex,
      lastTurnIndex: lastTurn.turnIndex,
      channels,
      archiveRef,
      newTurns,
    });

    const result = await this.complete("D0", d0Prompt, {
      agentId: this.config.evaluatorAgentId,
      provider: this.config.d0Model?.provider ?? this.config.model?.provider,
      modelId: this.config.d0Model?.modelId ?? this.config.model?.modelId,
      thinkingLevel: this.config.d0Model?.thinkingLevel ?? "low",
    });

    const { title, summary, innerOSArc, keyFacts } = parseMicroDreamD0Output(result.text);

    if (!summary) {
      // Keep the cursor where it was. No fabricated scene on malformed output.
      const status = "rejected_invalid_output";
      return { ...unchanged, status, skipped: false, reason: "invalid_d0_json_output", metrics: result.metrics };
    }

    // Both scene order and cursor belong to the latest archive, not the
    // snapshot taken before waiting for the summary.
    const { state: committed, result: newSceneItem } = mutateCognitiveStateAtomic(this.config.statePath, state, latest => {
      const item: SceneMemoryIndexItem = {
        sceneId, chapter: "live_runtime", title: title || defaultTitle, setting, summary, keyFacts, archiveRef,
        order: latest.memoryIndex.reduce((max, scene) => Math.max(max, scene.order || 0), 0) + 1,
        innerOSArc: newTurns.some(t => t.latentOS) ? innerOSArc : "",
        ...(scope ? { scope } : {}),
      };
      return {
        nextState: {
          ...latest,
          memoryIndex: [...latest.memoryIndex.filter(m => m.sceneId !== sceneId), item],
          sessionTurnCursors: { ...latest.sessionTurnCursors, [canonicalSessionId]: lastTurn.turnIndex },
        },
        result: item,
      };
    });
    // Advancing just updatedAt and the index would let a subsequent D1 save
    // an old personality under the revision of a newer user edit.
    Object.assign(state, committed);

    const bytes = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const d1Result = bytes > this.config.maxIndexBytes
      ? await this.runCompressionDreamD1(state, { force: true }) : undefined;
    let agentsMdSynced = !!d1Result?.accepted && this.autoSync;
    if (!agentsMdSynced && this.config.syncAgentOnDisk &&
        (options.forceSyncAgentsMd || this.config.syncAgentsPolicy === "immediate")) {
      this.syncAgentsMd(state);
      agentsMdSynced = true;
    }

    const outcome = {
      ...batch, status: "committed" as const, indexBytesBefore,
      indexBytesAfter: d1Result?.bytesAfter ?? bytes, agentsMdSynced, d1Triggered: !!d1Result,
    };
    // D1 writes its own spend. Only the caller gets the combined cost.
    const metrics = sumMetrics(d1Result ? [result.metrics, d1Result.metrics] : [result.metrics]);
    return { ...outcome, skipped: false, newSceneItem, d1Result, metrics };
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
    const { maxIndexBytes, targetIndexBytes } = this.config;
    const unchanged: CompressionDreamD1Result = {
      skipped: true, bytesBefore, bytesAfter: bytesBefore, maxIndexBytes, targetIndexBytes,
      attemptsRun: 0, accepted: false, bestForgottenCount: 0, bestAvgScore: 0,
      attempts: [], metrics: emptyMetrics(),
    };
    if (!options?.force && bytesBefore <= maxIndexBytes) {
      return { ...unchanged, reason: "below_max_index_bytes", bestAvgScore: 100 };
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
    if (!fixedSampledTrajectories.length) {
      const reason = "no_archived_trajectories_for_verification";
      return { ...unchanged, reason, rejectReason: reason };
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
      const compressPrompt = buildCompressionDreamD1Prompt({
        attempt,
        maxAttempts: this.config.d1MaxAttempts,
        bytesBefore,
        maxIndexBytes,
        targetIndexBytes,
        lastRejectHint,
        feedbackMissingFacts,
        currentIndexMarkdown,
        priorEpochIds: snapshotL1Index.map((ep) => ep.epochId),
        activeL0,
      });

      const compRes = await this.complete("D1", compressPrompt, this.callOpts());
      metricsList.push(compRes.metrics);

      const candidate = compressionCandidate(compRes.text);
      const migration = candidate && planIndexMigration({ snapshotMemoryIndex, snapshotL1Index, ...candidate });
      if (!migration?.valid) {
        attempts.push({
          attempt, candidateBytes: bytesBefore, withinBudget: false, migrationValid: false,
          rejectReason: migration ? `invalid_migration:${migration.reason}` : "invalid_compression_json",
          compressionMetrics: compRes.metrics,
        });
        lastRejectHint = migration
          ? `上一轮索引迁移未通过闭包校验（${migration.reason}）：每个旧章节必须恰好引用一次（sourceEpochIds）；每个原活跃 sceneId 必须恰好保留在 activeL0 或某个 l1MemoryIndex.sourceSceneIds 中。`
          : "上一轮未输出合法 JSON，请严格输出指定字段的纯 JSON。";
        continue;
      }

      const candidateMarkdown = formatMemoryIndexMarkdown(
        migration.nextMemoryIndex,
        migration.nextL1,
      );
      const candidateBytes = Buffer.byteLength(candidateMarkdown, "utf8");
      const withinBudget = candidateBytes <= targetIndexBytes;
      const strictlyShrunk = candidateBytes < bytesBefore;

      // Evaluate forgetting on the FIXED sampled benchmark via Blind Reader + Fact Teacher.
      const evalResult = await this.teacher.evaluateForgetting({
        candidateIndexMarkdown: candidateMarkdown,
        sampledTrajectories: fixedSampledTrajectories,
        targetCharacter: this.config.targetCharacter,
        passMinScore: this.config.d1PassMinScore,
      });
      metricsList.push(evalResult.metrics);

      if (!evalResult.inconclusive && (evalResult.forgottenCount < bestObservedForgotten ||
          (evalResult.forgottenCount === bestObservedForgotten && evalResult.avgScore > bestObservedAvgScore))) {
        bestObservedForgotten = evalResult.forgottenCount;
        bestObservedAvgScore = evalResult.avgScore;
      }

      let rejectReason: string | undefined;
      lastRejectHint = "";
      if (!withinBudget) {
        rejectReason = `exceeds_target_bytes:${candidateBytes}>${targetIndexBytes}`;
        lastRejectHint = `上一轮压缩后仍为 ${candidateBytes} 字节（超出目标 ${targetIndexBytes} 字节），请进一步精简重复措辞，务必压到 ${targetIndexBytes} 字节以内。`;
      } else if (!strictlyShrunk) {
        rejectReason = `did_not_shrink:${candidateBytes}>=${bytesBefore}`;
        lastRejectHint = `上一轮压缩后为 ${candidateBytes} 字节，没有小于原体积 ${bytesBefore} 字节，请进一步精简。`;
      } else if (evalResult.inconclusive) {
        rejectReason = `inconclusive_eval:${evalResult.inconclusiveReason || "unknown"}`;
        lastRejectHint = `上一轮评测结果不确定（${evalResult.inconclusiveReason}），请保持结构清晰后重试。`;
      } else if (!evalResult.passed) {
        rejectReason = `forgetting_gate_failed:forgotten=${evalResult.forgottenCount},score=${evalResult.avgScore}`;
      }

      attempts.push({
        attempt, candidateBytes, withinBudget, migrationValid: true, evalResult,
        ...(rejectReason ? { rejectReason } : {}),
        compressionMetrics: compRes.metrics,
      });

      if (!rejectReason) {
        acceptedCandidate = { migration, bytes: candidateBytes, evalResult };
        break;
      }
      if (evalResult.missingFacts.length > 0) {
        const merged = new Set([...feedbackMissingFacts, ...evalResult.missingFacts]);
        feedbackMissingFacts = [...merged].slice(-12);
      }
    }

    let accepted = false;
    let bytesAfter = bytesBefore;
    let finalRejectReason: string | undefined;

    // Check both the in-memory and on-disk revision before publishing the candidate.
    if (!acceptedCandidate) {
      finalRejectReason = attempts.at(-1)?.rejectReason || "no_candidate_passed_d1_gate";
    } else if (state.updatedAt !== snapshotUpdatedAt) {
      finalRejectReason = "stale_state_revision_during_d1";
    } else {
      const { migration, bytes } = acceptedCandidate;
      const staged = { ...state, l1MemoryIndex: migration.nextL1, memoryIndex: migration.nextMemoryIndex };
      try {
        saveCognitiveStateIfUnchanged(this.config.statePath, staged, snapshotUpdatedAt);
        Object.assign(state, staged);
        if (this.autoSync) this.syncAgentsMd(state);
        accepted = true;
        bytesAfter = bytes;
      } catch (err) {
        if (!(err instanceof StaleCognitiveStateError)) throw err;
        finalRejectReason = "stale_state_revision_during_d1";
      }
    }

    const outcome = {
      bytesBefore, bytesAfter, maxIndexBytes, targetIndexBytes, attemptsRun: attempts.length, accepted,
      ...(finalRejectReason ? { rejectReason: finalRejectReason } : {}),
      bestForgottenCount: acceptedCandidate?.evalResult.forgottenCount ?? bestObservedForgotten,
      bestAvgScore: acceptedCandidate?.evalResult.avgScore ?? bestObservedAvgScore,
      metrics: sumMetrics(metricsList),
    };
    return { ...outcome, skipped: false, attempts };
  }

  public syncAgentsMd(state: CompanionCognitiveState): void {
    syncCompanionAgentState({
      dialogue: this.config.dialogue,
      personality: state.personality,
      memoryIndex: state.memoryIndex,
      l1MemoryIndex: state.l1MemoryIndex,
      agentId: this.config.companionAgentId,
      protagonistName: state.protagonistName,
      appDataDir: this.config.appDataDir,
      personaTomlPath: this.config.personaTomlPath,
    });
  }
}
