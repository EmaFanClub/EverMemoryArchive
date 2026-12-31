import type { LlmCallMetrics, LlmCallOptions } from "../penguin/sse-stream.js";
import type { SceneMemoryIndexItem } from "#actor/cognition/types.js";
import { PenguinServerLLMClient } from "../penguin/llm-client.js";
import { emptyMetrics, sumMetrics } from "../penguin/pricing.js";
import { extractJsonFromLlm, formatMemoryIndexMarkdown, syncCompanionAgentState } from "../persona/persona-mutator.js";
import {
  StaleCognitiveStateError, mutateCognitiveStateAtomic,
  readColdArchiveRecords, saveCognitiveStateIfUnchanged,
  type CompanionCognitiveState as State,
} from "../compaction/archive-store.js";
import { memoryScope, type committedActorTurns } from "#actor/cognition/actor-memory.js";
import { actorDigest } from "#actor/cognition/actor-session.js";
import { BlindReaderForgettingTeacher } from "./forgetting-teacher.js";
import { planIndexMigration } from "./index-migration.js";
import { buildCompressionDreamD1Prompt, buildMicroDreamD0Prompt, parseMicroDreamD0Output } from "./micro-dream-prompts.js";
import {
  DEFAULT_D1_MAX_INDEX_BYTES, DEFAULT_D1_TARGET_INDEX_BYTES, RandomTrajectorySelector,
  measureMemoryIndexBytes, turnsToMemoryItems, type CompressionDreamD1Result, type EmaMicroDreamConfig,
  type MicroDreamD0Result,
} from "./micro-dream-types.js";

export * from "./micro-dream-types.js";
export * from "./index-migration.js";
export * from "./forgetting-teacher.js";
export * from "./micro-dream-coordinator.js";

type Services = {
  client?: PenguinServerLLMClient;
  readActorTurns?: (cursors: Readonly<Record<string, number>>) => ReturnType<typeof committedActorTurns>;
  onUsage?: (stage: "D0" | "D1", metrics: LlmCallMetrics, model: LlmCallOptions) => void;
  current?: () => boolean;
};

export class EmaMicroDreamEngine {
  readonly config;
  readonly client;
  readonly selector;
  readonly teacher;
  private readonly readSample;
  private readonly services: Services;

  constructor(config: EmaMicroDreamConfig, services: Services = {}) {
    const {selector, teacher, maxIndexBytes = DEFAULT_D1_MAX_INDEX_BYTES,
      targetIndexBytes = DEFAULT_D1_TARGET_INDEX_BYTES, ...settings} = config;
    if (!Number.isFinite(targetIndexBytes) || !(0 < targetIndexBytes && targetIndexBytes < maxIndexBytes && Number.isFinite(maxIndexBytes)))
      throw Error("Invalid micro-dream byte thresholds: require 0 < targetIndexBytes < maxIndexBytes.");
    if (config.d1MaxAttempts !== undefined && !Number.isFinite(config.d1MaxAttempts)) throw Error("Invalid attempt limit");
    this.config = {
      ...settings, maxIndexBytes, targetIndexBytes,
      targetCharacter: config.targetCharacter || "Companion",
      protagonistCharacter: config.protagonistCharacter || "Owner",
      evaluatorAgentId: config.evaluatorAgentId || "default_agent",
      syncAgentOnDisk: config.syncAgentOnDisk ?? true,
      syncAgentsPolicy: config.syncAgentsPolicy ?? "on_idle_or_d1",
      d1MaxAttempts: Math.max(1, config.d1MaxAttempts ?? 4),
      d1SampleCount: Math.max(1, config.d1SampleCount ?? 5),
      d1PassMinScore: config.d1PassMinScore ?? 80,
    };
    this.services = services;
    this.client = services.client ?? new PenguinServerLLMClient();
    if (selector) {
      // Custom policies may inspect any trajectory before deciding.
      this.selector = selector;
      this.readSample = (file:string, n:number) => selector.select(readColdArchiveRecords(file), n);
    } else {
      const random = new RandomTrajectorySelector();
      this.selector = random;
      this.readSample = (file:string, n:number) => readColdArchiveRecords(file, ids => random.draw(ids, n));
    }
    this.teacher = teacher ?? new BlindReaderForgettingTeacher({
      client: {complete: prompt => this.complete("D1", prompt)},
    });
  }

  get autoSync() {
    return this.config.syncAgentOnDisk && (!this.services.readActorTurns || this.config.syncAgentsPolicy === "immediate");
  }

  private closed = false;
  dispose() { this.closed = true; }
  get disposed() { return this.closed; }
  isCurrent() {
    try { return !this.closed && (this.services.current?.() ?? true); }
    catch { return false; }
  }
  private checkOwner(state?: State) {
    if (!this.isCurrent() || state && state.agentId !== this.config.companionAgentId) throw Error("archive changed");
  }

  // One bill per returned call, even for malformed output or a late reply.
  // Stage totals include child calls and are never billed a second time.
  private async complete(stage: "D0" | "D1", prompt: string) {
    this.checkOwner();
    const {model, d0Model, evaluatorAgentId: agentId} = this.config;
    const pick = stage === "D0" ? d0Model : model;
    const provider = pick?.provider ?? model?.provider, modelId = pick?.modelId ?? model?.modelId;
    const options = {agentId, thinkingLevel: pick?.thinkingLevel ?? "low",
      ...(stage === "D0" || provider && modelId ? {provider, modelId} : {})};
    const result = await this.client.complete(prompt, options), m = result.metrics;
    if (m.promptTokens || m.cachedTokens || m.responseTokens || m.costUsd) this.services.onUsage?.(stage, m, options);
    this.checkOwner();
    return result;
  }

  async runMicroDreamD0(state: State, options: {
    routeSessionId: string; tracePathOverride?: string; forceSyncAgentsMd?: boolean;
  }): Promise<MicroDreamD0Result> {
    this.checkOwner(state);
    const c = this.config, {routeSessionId: requested, tracePathOverride} = options;
    const cursors = state.sessionTurnCursors;
    // A live store owns the cursor. Missing live data is never replaced by a model trace.
    const read = !tracePathOverride && this.services.readActorTurns;
    const snapshot = read ? read(cursors) : await this.client.readRouteSessionTurns(c.companionAgentId, requested,
      {defaultSender: c.protagonistCharacter, tracePathOverride});
    if (!read) this.checkOwner();
    const routeSessionId = snapshot.sessionId || requested;
    const position = (progress: State["sessionTurnCursors"]) =>
      progress[routeSessionId] ?? (read ? 0 : progress[requested] ?? 0);
    const cursor = position(cursors);
    const turns = read ? snapshot.turns : snapshot.turns.filter(t => t.turnIndex > cursor);
    const before = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const batch = {
      routeSessionId, archivedTurnsCount: 0, indexBytesBefore: before, indexBytesAfter: before,
      agentsMdSynced: false, d1Triggered: false, skipped: false,
    };
    if (!turns.length) return {...batch, status: "no_work", skipped: true, reason: "no_new_turns", metrics: emptyMetrics()};

    const first = turns[0], last = turns[turns.length - 1];
    let sceneId = "live_" + actorDigest(JSON.stringify([routeSessionId,first.turnIndex,last.turnIndex]));
    // A pre-transaction Actor write may have left the turns without an index.
    // Only full Actor turn IDs prove ownership; trace replay IDs used suffixes.
    if (read) {
      const tag = routeSessionId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-8) || "live";
      const legacy = `live_${tag}_${first.turnIndex}_${last.turnIndex}`;
      const [prior] = readColdArchiveRecords(c.archiveDbPath, legacy);
      if (prior?.items.length === turns.length && prior.items.every((item, i) =>
        item.turnId === routeSessionId + "#" + turns[i].turnIndex)) sceneId = legacy;
    }
    const channels = [...new Set(turns.map(t => t.channel).filter(Boolean))];
    const setting = (first.timestamp || new Date().toISOString()).slice(0, 10) + " · " + (channels.join(", ") || "direct");
    const title = (first.inputText.replace(/\s+/g, " ").slice(0, 18) || sceneId) + "…";
    const archiveRef = `archive://L0/${sceneId}`;
    const result = await this.complete("D0", buildMicroDreamD0Prompt({
      targetCharacter: c.targetCharacter, firstTurnIndex: first.turnIndex, lastTurnIndex: last.turnIndex,
      channels, archiveRef, newTurns: turns,
    }));
    const summary = parseMicroDreamD0Output(result.text);
    if (!summary.summary) return {
      ...batch, status: "rejected_invalid_output", reason: "invalid_d0_json_output", metrics: result.metrics,
    };

    const {world, channel} = first, pin = c.memoryRoute;
    const scope = !turns.every(t => t.world === world && t.channel === channel) ? undefined : world
      ? memoryScope(world, channel, pin && {...pin, world: pin.world ?? world})
      : pin?.channelId === channel ? pin.scope : undefined;
    const record = {archiveId: "arc_" + sceneId, sceneId, title, setting, items: turnsToMemoryItems(sceneId, turns)};
    let newSceneItem: SceneMemoryIndexItem;
    try {
      const committed = mutateCognitiveStateAtomic(c, state, latest => {
        // Preserve unrelated edits. An overlapping summary cannot describe just the uncommitted tail.
        if (position(latest.sessionTurnCursors) !== cursor) {
          Object.assign(state, latest);
          throw new StaleCognitiveStateError();
        }
        const item: SceneMemoryIndexItem = {
          ...summary, title: summary.title || title, sceneId, chapter: "live_runtime", setting, archiveRef,
          order: latest.memoryIndex.reduce((n, m) => Math.max(n, m.order || 0), 0) + 1,
          innerOSArc: turns.some(t => t.latentOS) ? summary.innerOSArc : "", ...(scope ? {scope} : {}),
        };
        const memoryIndex = [...latest.memoryIndex.filter(m => m.sceneId !== sceneId), item];
        const sessionTurnCursors = {...latest.sessionTurnCursors, [routeSessionId]: last.turnIndex};
        return {nextState: {...latest, memoryIndex, sessionTurnCursors}, records: [record], result: item};
      });
      Object.assign(state, committed.state);
      newSceneItem = committed.result;
    } catch (error) {
      if (!(error instanceof StaleCognitiveStateError)) throw error;
      return {...batch, status: "rejected_stale_cursor", reason: "cursor_changed", metrics: result.metrics,
        indexBytesAfter: measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex)};
    }
    const bytes = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const d1Result = bytes > c.maxIndexBytes ? await this.runCompressionDreamD1(state, {force: true}) : undefined;
    let agentsMdSynced = !!d1Result?.accepted && this.autoSync;
    if (!agentsMdSynced && c.syncAgentOnDisk && (options.forceSyncAgentsMd || c.syncAgentsPolicy === "immediate")) {
      this.syncAgentsMd(state);
      agentsMdSynced = true;
    }
    return {
      ...batch, status: "committed", archivedTurnsCount: turns.length, newSceneItem, agentsMdSynced, d1Result,
      d1Triggered: !!d1Result, indexBytesAfter: d1Result?.bytesAfter ?? bytes,
      metrics: d1Result ? sumMetrics([result.metrics, d1Result.metrics]) : result.metrics,
    };
  }

  async runCompressionDreamD1(state: State, {force = false} = {}): Promise<CompressionDreamD1Result> {
    this.checkOwner(state);
    const c = this.config, {maxIndexBytes, targetIndexBytes} = c;
    const currentIndexMarkdown = formatMemoryIndexMarkdown(state.memoryIndex, state.l1MemoryIndex);
    const bytesBefore = Buffer.byteLength(currentIndexMarkdown);
    const report: CompressionDreamD1Result = {
      skipped: true, accepted: false, attemptsRun: 0, attempts: [], metrics: emptyMetrics(),
      bytesBefore, bytesAfter: bytesBefore, maxIndexBytes, targetIndexBytes, bestAvgScore: 0, bestForgottenCount: 0,
    };
    if (!force && bytesBefore <= maxIndexBytes) return {...report, reason: "below_max_index_bytes", bestAvgScore: 100};
    const sample = this.readSample(c.archiveDbPath, c.d1SampleCount);
    const missing = "no_archived_trajectories_for_verification";
    if (!sample.length) return {...report, reason: missing, rejectReason: missing};

    const revision = state.updatedAt;
    const snapshotMemoryIndex = structuredClone(state.memoryIndex), snapshotL1Index = structuredClone(state.l1MemoryIndex);
    const input = {
      maxAttempts: c.d1MaxAttempts, currentIndexMarkdown, bytesBefore, maxIndexBytes, targetIndexBytes,
      priorEpochIds: snapshotL1Index.map(e => e.epochId), activeL0: snapshotMemoryIndex.filter(m => !m.rolledUpIntoEpochId),
    };
    let feedbackMissingFacts: string[] = [];
    report.skipped = false;
    report.bestForgottenCount = sample.length;
    while (report.attemptsRun < c.d1MaxAttempts) {
      const attempt = ++report.attemptsRun;
      const prompt = buildCompressionDreamD1Prompt({...input, attempt, feedbackMissingFacts, lastRejectHint: report.rejectReason ?? ""});
      const {text, metrics} = await this.complete("D1", prompt);
      report.metrics = sumMetrics([report.metrics, metrics]);
      const entry: CompressionDreamD1Result["attempts"][number] = {
        attempt, candidateBytes: bytesBefore, withinBudget: false, migrationValid: false, compressionMetrics: metrics,
      };
      report.attempts.push(entry);
      const reject = (why: string) => { report.rejectReason = entry.rejectReason = why; };
      let raw;
      try { raw = extractJsonFromLlm<{l1MemoryIndex?: unknown; activeL0?: unknown}>(text); }
      catch { reject("invalid_compression_json"); continue; }
      const plan = planIndexMigration({
        snapshotMemoryIndex, snapshotL1Index,
        rawCandidateL1: Array.isArray(raw?.l1MemoryIndex) ? raw.l1MemoryIndex : [],
        rawCandidateL0: Array.isArray(raw?.activeL0) ? raw.activeL0 : [],
      });
      if (!plan.valid) { reject("invalid_migration:" + plan.reason); continue; }
      entry.migrationValid = true;
      const candidateIndexMarkdown = formatMemoryIndexMarkdown(plan.nextMemoryIndex, plan.nextL1);
      const bytes = entry.candidateBytes = Buffer.byteLength(candidateIndexMarkdown);
      entry.withinBudget = bytes <= targetIndexBytes;
      if (!entry.withinBudget) { reject(`exceeds_target_bytes:${bytes}>${targetIndexBytes}`); continue; }
      if (bytes >= bytesBefore) { reject(`did_not_shrink:${bytes}>=${bytesBefore}`); continue; }

      // Never pay for blind evaluation of an impossible candidate; compare eligible ones to the same sample.
      const grade = await this.teacher.evaluateForgetting({
        candidateIndexMarkdown, sampledTrajectories: sample, targetCharacter: c.targetCharacter, passMinScore: c.d1PassMinScore,
      });
      entry.evalResult = grade;
      report.metrics = sumMetrics([report.metrics, grade.metrics]);
      if (grade.inconclusive) { reject("inconclusive_eval:" + (grade.inconclusiveReason || "unknown")); continue; }
      const verified = new Set(grade.verdicts.map(v => v.sceneId));
      if (grade.sampledCount !== sample.length || grade.verdicts.length !== sample.length ||
          verified.size !== sample.length ||
          !sample.every(t => verified.has(t.sceneId))) {
        reject("inconclusive_eval:invalid_coverage");
        continue;
      }
      if (grade.forgottenCount < report.bestForgottenCount ||
          grade.forgottenCount === report.bestForgottenCount && grade.avgScore > report.bestAvgScore) {
        report.bestForgottenCount = grade.forgottenCount;
        report.bestAvgScore = grade.avgScore;
      }
      if (!grade.passed || grade.forgottenCount || !(grade.avgScore >= c.d1PassMinScore)) {
        feedbackMissingFacts = [...new Set([...feedbackMissingFacts, ...grade.missingFacts])].slice(-12);
        reject(`forgetting_gate_failed:forgotten=${grade.forgottenCount},score=${grade.avgScore}`);
        continue;
      }
      const staged = {...state, memoryIndex: plan.nextMemoryIndex, l1MemoryIndex: plan.nextL1};
      this.checkOwner();
      try {
        if (state.updatedAt !== revision) throw new StaleCognitiveStateError("stale revision");
        saveCognitiveStateIfUnchanged(c, staged, revision);
      } catch (error) {
        if (!(error instanceof StaleCognitiveStateError)) throw error;
        return {...report, rejectReason: "stale_state_revision_during_d1"};
      }
      Object.assign(state, staged);
      if (this.autoSync) this.syncAgentsMd(state);
      delete report.rejectReason;
      return {...report, accepted: true, bytesAfter: bytes};
    }
    return report;
  }

  syncAgentsMd({personality, memoryIndex, l1MemoryIndex, protagonistName}: State) {
    this.checkOwner();
    const {dialogue, companionAgentId: agentId, appDataDir, personaTomlPath} = this.config;
    syncCompanionAgentState({dialogue, personality, memoryIndex, l1MemoryIndex, protagonistName, agentId, appDataDir, personaTomlPath});
  }
}
