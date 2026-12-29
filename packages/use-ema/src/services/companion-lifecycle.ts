import * as fs from "node:fs";
import * as path from "node:path";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  DEFAULT_QUIET_POLICY,
  chooseDiscoveries,
  readDiscoveryShelf,
  isDiscoveryWindow,
  reactionSample,
  refreshDiscoveryShelf,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  PenguinServerLLMClient,
  getLocalTimeParts,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  readActivityStoreSnapshot,
  countColdArchiveScenes,
  readArchiveIndex,
  readPersonalMemoSnapshot,
  cognitionFor,
  committedActorTurns,
  memoryModelsFor,
  resolveEffectiveWakeBand,
  type ActivitySchedulerStatus,
  type EmaGlobalConfig,
  type EmaPersonaActivityConfig,
  type EmaMicroDreamConfig,
  type MicroDreamCoordinatorStatus,
  type QuietPolicyConfig,
  type ReadingAgents,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  toAgentId,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { chatStore, enqueueCompanionTurn } from "./chat-session.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";
import { personaExists, readActorProfile } from "./persona-store.js";
import { prepareReading } from "./reading-plan.js";
import { claimedWorld } from "./world-dispatch.js";

interface CompanionOptions {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
}

type DreamOptions = CompanionOptions & Pick<EmaMicroDreamConfig, "maxIndexBytes" | "targetIndexBytes">;

interface ActivityOptions extends CompanionOptions {
  policy?: Partial<QuietPolicyConfig>;
  heartbeatIntervalMs?: number;
}

function routeOf(pin?: EmaPersonaActivityConfig) {
  if (!pin) return;
  const { world, channelId, scope } = pin;
  return { world, channelId, scope };
}

/** Read-only status and the live scheduler must describe the same clock. */
export function activitySettings(pin: EmaPersonaActivityConfig | undefined, options: Pick<ActivityOptions, 'heartbeatIntervalMs' | 'policy'> = {}) {
  const { minWakeMinutes, maxWakeMinutes } = pin ?? {};
  const ms = options.heartbeatIntervalMs;
  const heartbeatIntervalMinutes = ms && Number.isFinite(ms) && ms > 0
    ? Math.round(ms / 60_000) : pin?.heartbeatIntervalMinutes;
  const wakeBand = minWakeMinutes === undefined && maxWakeMinutes === undefined && heartbeatIntervalMinutes === undefined
    ? { minWakeMinutes: 120, maxWakeMinutes: 240 }
    : resolveEffectiveWakeBand({ minWakeMinutes, maxWakeMinutes, heartbeatIntervalMinutes });
  const policy: QuietPolicyConfig = {
    ...DEFAULT_QUIET_POLICY, mode: "advisory", ...pin?.quietPolicy, ...options.policy,
  };
  return { pinnedRoute: routeOf(pin), policy, ...wakeBand };
}

export function readOpeningContext(personaDir: string, scope: string, native: boolean) {
  if (!scope.trim()) return {}; // empty scope would mean an unfiltered snapshot
  try {
    const keepsakes = readPersonalMemoSnapshot(path.join(personaDir, "personal-memo.sqlite"), {
      scope, tag: "keepsake", kind: "memo", status: "open", limit: 3,
    }).items;
    if (!native) return { keepsakes };
    // A question left for myself is not a result, a shared interest or a promise.
    const pursuits = readPersonalMemoSnapshot(path.join(personaDir, "personal-memo.sqlite"), {
      scope, tag: "pursuit", kind: "memo", status: "open", limit: 2,
    }).items;
    return { keepsakes: keepsakes.filter(item => !item.tags.includes("pursuit")), pursuits };
  } catch (err) {
    warnNonFatal("companion-opening-context", err);
    return {};
  }
}

function loadTrainedCheckpointPersonality(personaDir: string) {
  const checkpointPath = path.join(personaDir, "trained-checkpoint.json");
  if (!fs.existsSync(checkpointPath)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as {
      personality?: any;
    };
    if (raw?.personality && typeof raw.personality === "object") {
      return raw.personality;
    }
  } catch (err) {
    warnNonFatal("companion-lifecycle", err);
  }
  return undefined;
}

/**
 * Strictly read-only status snapshot for a persona's Micro-Dream (D_0 / D_1) index state.
 */
export function readCompanionDreamStatusSnapshot(options: DreamOptions): MicroDreamCoordinatorStatus | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  if (!personaExists(safeId, options.personasDir)) return null;

  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  let index;
  try {
    index = readArchiveIndex(personaDir);
  } catch (err) {
    warnNonFatal("companion-lifecycle", err);
  }
  const { memoryIndex = [], l1MemoryIndex = [] } = index ?? {};
  const activeL0Count = memoryIndex.filter(m => !m?.rolledUpIntoEpochId).length;
  const archiveSceneCount = countColdArchiveScenes(path.join(personaDir, "cold-archive.sqlite"));

  return {
    agentId,
    routeSessionId: null,
    running: false,
    pendingD0: false,
    indexBytes: measureMemoryIndexBytes(memoryIndex, l1MemoryIndex),
    maxIndexBytes: options.maxIndexBytes ?? DEFAULT_D1_MAX_INDEX_BYTES,
    targetIndexBytes: options.targetIndexBytes ?? DEFAULT_D1_TARGET_INDEX_BYTES,
    activeL0Count,
    l1Count: l1MemoryIndex.length,
    archiveSceneCount,
    stateRevision: 0,
    syncedRevision: 0,
    agentsSyncPending: false,
    d0Runs: 0,
    d1Runs: 0,
    selectorId: "random-trajectory-selector",
    teacherId: "blind-reader-fact-teacher",
    lastD0: null,
    lastD1: null,
  };
}

/**
 * Creates a non-blocking Step-1 Micro-Dream (D_0) & Continuous Compression Dream (D_1)
 * coordinator for a live companion persona.
 */
export function createCompanionMicroDreamCoordinator(options: DreamOptions &
  Pick<EmaMicroDreamConfig, "d1MaxAttempts" | "d1SampleCount" | "syncAgentsPolicy"> & {
    runtime?: UseEmaRuntimeOptions;
    projectId?: string;
    idleFlushMs?: number;
  },
): EmaMicroDreamCoordinator {
  const safeId = assertSafeId(options.personaId, "persona id");
  if (!personaExists(safeId, options.personasDir)) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const { charName, protagonistName } = readActorProfile(personaDir);
  const personaTomlPath = path.join(personaDir, "persona.toml");
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
  const projectId = options.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options.runtime?.dataRoot);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: charName,
    protagonistName,
    initialPersonality: trainedPersonality,
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    !state.personality.goldenExemplars?.length
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const store = chatStore(personaDir);
  const pinned = options.globalCfg.activities?.personas?.[safeId];
  const { dialogue } = cognitionFor(options.globalCfg, safeId);
  const engine = new EmaMicroDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      archiveDbPath,
      statePath,
      appDataDir: options.globalCfg.appDataDir,
      personaTomlPath,
      syncAgentsPolicy: options.syncAgentsPolicy,
      memoryRoute: routeOf(pinned),
      dialogue,
      ...memoryModelsFor(options.globalCfg, safeId),
      maxIndexBytes: options.maxIndexBytes,
      targetIndexBytes: options.targetIndexBytes,
      d1MaxAttempts: options.d1MaxAttempts,
      d1SampleCount: options.d1SampleCount,
    },
    {
      client, readActorTurns: cursors => committedActorTurns(store, cursors),
      onUsage(stage, metrics, model) {
        recordSessionBudgetSpend({
          personaId: safeId, personasDir: options.personasDir, instance: store.instance,
          track: "essential", trigger: "background_dream", category: stage === "D0" ? "dream_d0" : "dream_d1",
          provider: model.provider, model: model.modelId,
          metrics: { ...metrics, promptTokens: metrics.promptTokens + metrics.cachedTokens },
          summary: stage === "D0" ? "后台短期记忆归档 (D0)" : "后台长期记忆压缩 (D1)",
        });
      },
    },
  );

  return new EmaMicroDreamCoordinator({
    engine,
    state,
    idleFlushMs: options.idleFlushMs ?? 10 * 60_000,
  });
}

/**
 * Strictly read-only status snapshot for a persona's Open Loops, Dream Journal & Quiet Policy.
 */
export function readCompanionActivityStatusSnapshot(options: ActivityOptions) {
  const safeId = assertSafeId(options.personaId, "persona id");
  if (!personaExists(safeId, options.personasDir)) return null;

  const dbPath = path.join(options.personasDir, safeId, "activities.sqlite");
  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const { policy, pinnedRoute, ...wakeBand } = activitySettings(personaActivityCfg, options);
  const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), policy.timeZone);
  const snap = readActivityStoreSnapshot(dbPath, dayStartMs, dayEndMs, pinnedRoute);
  const label = personaActivityCfg?.label;

  const status: ActivitySchedulerStatus = {
    running: false,
    timerActive: false,
    rhythmMode: "self_schedule",
    nextWakeAtMs: null,
    nextWakeReason: null,
    ...wakeBand,
    tickCount: 0,
    openLoopsCount: snap.openLoopsCount,
    pendingSelfSchedulesCount: snap.pendingSelfSchedules.length,
    upcomingSelfSchedules: snap.pendingSelfSchedules,
    journalCount: snap.journalCount,
    personaSentTodayCount: snap.deliveryStats.personaSentTodayCount,
    targetUnansweredStreak: snap.deliveryStats.targetUnansweredStreak,
    targetLastInboundAtMs: snap.deliveryStats.targetLastInboundAtMs,
    pinnedRoute: pinnedRoute ? { ...pinnedRoute, ...(label ? { label } : {}) } : null,
    allowRouteDrift: false,
    lastActiveRoute: snap.deliveryStats.lastActiveRoute,
    quietPolicy: policy,
    lastTick: null,
    recentTicks: [],
  };
  return {
    status,
    openLoops: snap.openLoops.map(({ id, title, status, scope, dueAtMs }) =>
      ({ id, title, status, scope, dueAtMs })),
    recentJournal: snap.recentJournal.map(({ id, kind, mood, title, content, delivered, createdAtMs }) =>
      ({ id, kind, mood, title, content, delivered, createdAtMs })),
  };
}

/** Wake this persona in the same serialized session as incoming messages. */
export function createCompanionActivityScheduler(options: ActivityOptions & {
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  clockOwner?: "actor" | "activity";
  /** Stop waiting for the lease, never discard an in-flight delivery. */
  signal?: AbortSignal;
  /** Trusted, bounded local adapters. No model calls, World or memory authority. */
  readingAgents?: ReadingAgents;
  onActorWakeupCompleted?: (actorSessionId: string) => void;
}): EmaActivityScheduler {
  const safeId = assertSafeId(options.personaId, "persona id");
  if (!personaExists(safeId, options.personasDir)) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const personaDir = path.join(options.personasDir, safeId);
  const activitiesDbPath = path.join(personaDir, "activities.sqlite");
  const projectId = options.projectId || "default_project";

  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const settings = activitySettings(personaActivityCfg, options);
  const store = new EmaActivityStore(activitiesDbPath);
  return new EmaActivityScheduler({
    store,
    ...settings,
    allowInterimWakes: personaActivityCfg?.initiative === "outgoing",
    pinnedLabel: personaActivityCfg?.label,
    allowRouteDrift: false,
    runIdleWakeupInActorSession: options.clockOwner === "actor" ? undefined : input =>
      enqueueCompanionTurn(safeId, async () => {
        const outgoing = personaActivityCfg?.initiative === "outgoing" &&
          input.targetWorld === personaActivityCfg.world &&
          input.targetChannelId === personaActivityCfg.channelId && input.targetScope === personaActivityCfg.scope;
        const native = cognitionFor(options.globalCfg, safeId).dialogue === "native";
        const opening = outgoing && !(native && (input.preview || input.dueSelfSchedule?.kind === "commitment"))
          ? readOpeningContext(personaDir, input.targetScope, native) : undefined;
        const leisure = native && outgoing && isDiscoveryWindow(input);
        const free = leisure && !opening?.pursuits?.length;
        const reading = free && personaActivityCfg?.publicShelf
          ? await prepareReading(
              personaDir, personaActivityCfg,
              chooseDiscoveries(personaDir, personaActivityCfg, store, input.nowMs, 96),
              readDiscoveryShelf(personaDir, personaActivityCfg, input.nowMs),
              input.nowMs, urls => store.filterUnseenSocialUrls(urls, input.nowMs),
              options.readingAgents,
            )
          : undefined;
        let sample: ReturnType<typeof reactionSample> | undefined;
        let outcome: Awaited<ReturnType<typeof claimedWorld.idle>> | undefined;
        try {
          options.signal?.throwIfAborted();
          // Refresh the shelf without blocking the conversation.
          if (leisure && personaActivityCfg?.publicShelf) {
            void refreshDiscoveryShelf(personaDir, personaActivityCfg, input.nowMs)
              .catch(() => warnNonFatal("public-shelf", new Error("cache unavailable")));
          }
          if (free && personaActivityCfg?.stickerDrawer && options.globalCfg.world?.dataDir)
            sample = reactionSample(options.globalCfg.world.dataDir, personaDir, store, input.nowMs);
          outcome = await claimedWorld.idle(safeId, {
            ...input, interestsTopics: personaActivityCfg?.interests?.topics, sample, ...opening,
          }, options.personasDir, { projectId, runtime: options.runtime, globalCfg: options.globalCfg, reading });
        } finally {
          // Seen means presented, not read or sent. A later failure may still have a delivery receipt.
          const accepted = !!outcome?.sessionId && !outcome.error;
          const presented = reading?.close(accepted) ?? [];
          if (accepted && (presented.length || sample)) {
            try {
              store.markSocialItemsSeen([...presented, ...(sample ? [sample.key, sample.slot] : [])], input.nowMs);
            } catch (err) { warnNonFatal("shelf-exposure", err); }
          }
        }
        if (outcome.adapterMessageId && outcome.actorSessionId) options.onActorWakeupCompleted?.(outcome.actorSessionId);
        return outcome;
      }, options.personasDir, options.signal),
  });
}
