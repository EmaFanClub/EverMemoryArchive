import { join } from "node:path";
import { assertSafeId, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { cognitionFor } from "@prism-shadow/ema-cognition/profile.js";
import { committedActorTurns } from "@prism-shadow/ema-cognition/evidence.js";
import { DEFAULT_PENGUIN_PROJECT_ID, toAgentId } from "@prism-shadow/ema-penguin/paths.js";
import { activityRoute } from "@prism-shadow/ema-penguin/activities.js";
import { recordSessionBudgetSpend } from "@prism-shadow/ema-penguin/meter.js";
import { memoryModelsFor } from "@prism-shadow/ema-penguin/model.js";
import { resolvePenguinServerConnection } from "@prism-shadow/ema-penguin/model-catalog.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { LlmCallMetrics, LlmCallOptions } from "@prism-shadow/ema-penguin/sse-stream.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { emptyMetrics, sumMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import type { SceneMemoryIndexItem } from "@prism-shadow/ema-memory/records.js";
import { syncCompanionAgentState } from "../sync.js";
import { coldArchive } from "@prism-shadow/ema-memory/archive/verbatim.js";
import { StaleCognitiveStateError, readArchiveIndex, readColdArchiveRecords } from "@prism-shadow/ema-memory/archive/store.js";
import { readActorProfile, readCheckpoint } from "../card.js";
import { personaExists } from "../store.js";
import {
  loadOrCreateCognitiveState, mutateCognitiveStateAtomic, saveCognitiveStateIfUnchanged, type CompanionCognitiveState as State,
} from "../state.js";
import { EmaMicroDreamCoordinator, inspectMicroDream } from "./micro-dream-coordinator.js";
import { BlindReaderForgettingTeacher, decodeDreamReply } from "./forgetting-teacher.js";
import { incompleteEvaluation } from "@prism-shadow/ema-memory/forgetting.js";
import { turnsToMemoryItems } from "@prism-shadow/ema-memory/episodes.js";
import { buildCompressionDreamD1Prompt, prepareDreamScene, parseMicroDreamD0Output, compressionCandidate } from "@prism-shadow/ema-memory/micro-dream.js";
import {
  DEFAULT_D1_MAX_INDEX_BYTES, DEFAULT_D1_TARGET_INDEX_BYTES, RandomTrajectorySelector,
  measureMemoryIndexBytes, formatMemoryIndexMarkdown,
} from "@prism-shadow/ema-memory/memory-index.js";
import type { CompressionDreamD1Result, EmaMicroDreamConfig, MicroDreamD0Result } from "./micro-dream-types.js";

export * from "./micro-dream-types.js";
export { BlindReaderForgettingTeacher, type BlindReaderTeacherOptions } from "./forgetting-teacher.js";
export * from "./micro-dream-coordinator.js";

type Services = {
  client?: PenguinServerLLMClient;
  readActorTurns?: (cursors: Readonly<Record<string, number>>) => ReturnType<typeof committedActorTurns>;
  onUsage?: (stage: "D0" | "D1", metrics: LlmCallMetrics, model: LlmCallOptions) => void;
  current?: () => boolean;
};

export class EmaMicroDreamEngine {
  readonly config: Omit<EmaMicroDreamConfig, "selector" | "teacher"> & Required<Pick<EmaMicroDreamConfig,
    "maxIndexBytes" | "targetIndexBytes" | "protagonistCharacter" | "evaluatorAgentId" |
    "syncAgentOnDisk" | "syncAgentsPolicy" | "d1MaxAttempts" | "d1SampleCount" | "d1PassMinScore">>;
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

    const { prompt, sceneId, title, setting, archiveRef, scope, last } = prepareDreamScene(
      routeSessionId, turns, c.targetCharacter, c.memoryRoute, read ? c.archiveDbPath : undefined,
    );
    const result = await this.complete("D0", prompt);
    const summary = parseMicroDreamD0Output(decodeDreamReply(result.text));
    if (!summary.summary) return {
      ...batch, status: "rejected_invalid_output", reason: "invalid_d0_json_output", metrics: result.metrics,
    };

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
      const candidate = compressionCandidate(decodeDreamReply(text), {snapshotMemoryIndex, snapshotL1Index}, input);
      const entry: CompressionDreamD1Result["attempts"][number] = {
        attempt, ...candidate.check, compressionMetrics: metrics,
      };
      report.attempts.push(entry);
      const reject = (why: string) => { report.rejectReason = entry.rejectReason = why; };
      if ("reason" in candidate) { reject(candidate.reason); continue; }
      const { plan, candidateIndexMarkdown, check: {candidateBytes: bytes} } = candidate;

      const grade = await this.teacher.evaluateForgetting({
        candidateIndexMarkdown, sampledTrajectories: sample, targetCharacter: c.targetCharacter, passMinScore: c.d1PassMinScore,
      });
      entry.evalResult = grade;
      report.metrics = sumMetrics([report.metrics, grade.metrics]);
      const problem = incompleteEvaluation(grade, sample);
      if (problem) { reject(problem); continue; }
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

type DreamOptions = Pick<EmaMicroDreamConfig, "maxIndexBytes" | "targetIndexBytes"> & {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
};

function dreamPersona({ personaId, personasDir, maxIndexBytes, targetIndexBytes }: DreamOptions) {
  const id = assertSafeId(personaId, "persona id");
  if (!personaExists(id, personasDir)) return;
  const directory = join(personasDir, id);
  const config = {
    companionAgentId: toAgentId(id), ...coldArchive(directory), maxIndexBytes, targetIndexBytes,
  };
  return { id, directory, config };
}

/** Inspect the same index without opening a live coordinator or resolving credentials. */
export function readCompanionDreamStatusSnapshot(options: DreamOptions) {
  const persona = dreamPersona(options);
  if (!persona) return null;
  let index;
  try {
    index = readArchiveIndex(persona.directory);
  } catch (error) {
    warnNonFatal("micro-dream", error);
  }
  return inspectMicroDream(persona.config, index);
}

export function createCompanionMicroDreamCoordinator(options: DreamOptions &
  Pick<EmaMicroDreamConfig, "d1MaxAttempts" | "d1SampleCount" | "syncAgentsPolicy"> & {
    runtime?: { dataRoot?: string };
    projectId?: string;
    idleFlushMs?: number;
  },
) {
  const persona = dreamPersona(options);
  if (!persona) throw Error(`Persona "${options.personaId.trim()}" not found in ${options.personasDir}.`);
  const { id, directory, config } = persona;
  const { globalCfg, d1MaxAttempts, d1SampleCount, syncAgentsPolicy, idleFlushMs } = options;
  const { charName, protagonistName } = readActorProfile(directory);
  let initialPersonality: State["personality"] | undefined;
  try {
    const trained = readCheckpoint(directory)?.personality;
    if (trained && typeof trained === "object") initialPersonality = trained;
  } catch (error) {
    warnNonFatal("micro-dream", error);
  }
  const state = loadOrCreateCognitiveState({
    ...config, agentId: config.companionAgentId, companionName: charName, protagonistName, initialPersonality,
  });
  if (initialPersonality?.goldenExemplars?.length && !state.personality.goldenExemplars?.length) {
    state.personality.goldenExemplars = [...initialPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({
    ...resolvePenguinServerConnection(options.runtime?.dataRoot),
    projectId: options.projectId || DEFAULT_PENGUIN_PROJECT_ID,
  });
  const store = new ActorReader(directory);
  const reset = store.head()?.resetId;
  const engine = new EmaMicroDreamEngine({
    ...config, ...memoryModelsFor(globalCfg, id),
    targetCharacter: charName, protagonistCharacter: protagonistName,
    appDataDir: globalCfg.appDataDir, personaTomlPath: join(directory, "persona.toml"),
    memoryRoute: activityRoute(globalCfg.activities?.personas[id]),
    dialogue: cognitionFor(globalCfg, id).dialogue,
    syncAgentsPolicy, d1MaxAttempts, d1SampleCount,
  }, {
    client,
    readActorTurns: cursors => committedActorTurns(store, cursors),
    // head() also verifies that the published instance has not been replaced.
    current: () => store.head()?.resetId === reset,
    onUsage(stage, metrics, model) {
      recordSessionBudgetSpend({
        personaId: id, personasDir: options.personasDir, instance: store.instance,
        track: "essential", trigger: "background_dream", category: stage === "D0" ? "dream_d0" : "dream_d1",
        provider: model.provider, model: model.modelId, metrics,
        summary: stage === "D0" ? "后台短期记忆归档 (D0)" : "后台长期记忆压缩 (D1)",
      });
    },
  });
  return new EmaMicroDreamCoordinator({ engine, state, idleFlushMs });
}
