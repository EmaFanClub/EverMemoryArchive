import {activeTaste} from "./origin-store.js";
import {affinity,shortlist} from "../origin-taste.js";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  DEFAULT_QUIET_POLICY,
  EmaActivityRegistry,
  chooseDiscoveries,
  readDiscoveryShelf,
  isDiscoveryWindow,
  reactionSample,
  refreshDiscoveryShelf,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaDreamEngine,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  PenguinServerLLMClient,
  formatMemoryIndexMarkdown,
  getLocalTimeParts,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  readActivityStoreSnapshot,
  readColdArchiveRecords,
  readPersonalMemoSnapshot,
  learnOpeningStyle,
  cognitionFor,
  memoryModelsFor,
  resolveEffectiveWakeBand,
  startParallelRouteSessionConsolidator,
  type ActivitySchedulerStatus,
  type DeliverIntentOutcome,
  type EmaGlobalConfig,
  type MicroDreamCoordinatorStatus,
  type ParallelRouteSessionConsolidatorHandle,
  type ProactiveIntent,
  type QuietPolicyConfig,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  toAgentId,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { enqueueCompanionTurn, getPersonaChatState, writeChatSessionAtomic } from "./chat-session.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";
import { getPersona } from "./persona-store.js";
import { nextReading, readingWindow } from "./reading.js";
import { dispatchWorldIdleWakeupToAgentSession } from "./world-dispatch.js";

export function readOpeningContext(personaDir: string, scope: string, native: boolean) {
  if (!scope.trim()) return {}; // empty scope would mean an unfiltered snapshot
  try {
    const statePath = path.join(personaDir, "cognitive-state.json");
    const scenes = !native && fs.existsSync(statePath)
      ? JSON.parse(fs.readFileSync(statePath, "utf8")).memoryIndex : [];
    const keepsakes = readPersonalMemoSnapshot(path.join(personaDir, "personal-memo.sqlite"), {
      scope, tag: "keepsake", kind: "memo", status: "open", limit: 3,
    }).items;
    if (!native) return { keepsakes, openingStyle: learnOpeningStyle(scenes, scope) };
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
 * Attaches EMA's non-blocking RFC-0006/RFC-0007 parallel prefix compactor & dreaming engine
 * to a companion's live persistent Penguin Route Session so that `short_prefix + remaining_tail < threshold`.
 */
export function attachCompanionParallelConsolidator(options: {
  personaId: string;
  routeSessionId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  pollIntervalMs?: number;
  contextBudgetThresholdTokens?: number;
}): ParallelRouteSessionConsolidatorHandle {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName = persona?.profile?.owner || "主人";
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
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
    ...(trainedPersonality ? { initialPersonality: trainedPersonality } : {}),
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    (!state.personality.goldenExemplars || state.personality.goldenExemplars.length === 0)
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const dreamer = new EmaDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      evaluatorAgentId: agentId,
      archiveDbPath,
      statePath,
      syncAgentOnDisk: true,
    },
    { client },
  );

  return startParallelRouteSessionConsolidator({
    dreamer,
    state,
    routeSessionId: options.routeSessionId,
    pollIntervalMs: options.pollIntervalMs ?? 60_000,
    minNewTurnsForCompact: 4,
    dreamEveryNScenes: 3,
    contextBudgetThresholdTokens: options.contextBudgetThresholdTokens ?? 48_000,
    refreshContextOnThreshold: true,
    appDataDir: options.globalCfg.appDataDir,
  });
}

/**
 * Strictly read-only status snapshot for a persona's Micro-Dream (D_0 / D_1) index state.
 */
export function readCompanionDreamStatusSnapshot(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  maxIndexBytes?: number;
  targetIndexBytes?: number;
}): MicroDreamCoordinatorStatus | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) return null;

  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");

  let memoryIndex: any[] = [];
  let l1MemoryIndex: any[] = [];
  if (fs.existsSync(statePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (Array.isArray(raw?.memoryIndex)) memoryIndex = raw.memoryIndex;
      if (Array.isArray(raw?.l1MemoryIndex)) l1MemoryIndex = raw.l1MemoryIndex;
    } catch (err) {
      warnNonFatal("companion-lifecycle", err);
    }
  }
  const activeL0Count = memoryIndex.filter((m) => !m?.rolledUpIntoEpochId).length;
  const archiveSceneCount = fs.existsSync(archiveDbPath)
    ? readColdArchiveRecords(archiveDbPath).length
    : 0;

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
export function createCompanionMicroDreamCoordinator(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  maxIndexBytes?: number;
  targetIndexBytes?: number;
  d1MaxAttempts?: number;
  d1SampleCount?: number;
  idleFlushMs?: number;
  tailRefreshThresholdTokens?: number;
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  activityStore?: EmaActivityStore;
  onOpenLoopsUpdated?: () => void;
}): EmaMicroDreamCoordinator {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const charName =
    persona.parsed?.persona?.persona?.display_name ||
    persona.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName = persona.profile?.owner || "主人";
  const agentId = toAgentId(safeId);
  const personaDir = path.join(options.personasDir, safeId);
  const personaTomlPath = path.join(personaDir, "persona.toml");
  const statePath = path.join(personaDir, "cognitive-state.json");
  const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
  const telemetryPath = path.join(personaDir, "dream-telemetry.jsonl");
  const projectId = options.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options.runtime?.dataRoot);

  const trainedPersonality = loadTrainedCheckpointPersonality(personaDir);
  const state = loadOrCreateCognitiveState({
    statePath,
    agentId,
    companionName: charName,
    protagonistName,
    ...(trainedPersonality ? { initialPersonality: trainedPersonality } : {}),
  });
  if (
    trainedPersonality?.goldenExemplars?.length &&
    (!state.personality.goldenExemplars || state.personality.goldenExemplars.length === 0)
  ) {
    state.personality.goldenExemplars = [...trainedPersonality.goldenExemplars];
  }

  const client = new PenguinServerLLMClient({ baseUrl, token, projectId });
  const pinned = options.globalCfg.activities?.personas?.[safeId];
  const { dialogue } = cognitionFor(options.globalCfg, safeId);
  const engine = new EmaMicroDreamEngine(
    {
      targetCharacter: charName,
      protagonistCharacter: protagonistName,
      companionAgentId: agentId,
      evaluatorAgentId: "default_agent",
      archiveDbPath,
      statePath,
      telemetryPath,
      appDataDir: options.globalCfg.appDataDir,
      personaTomlPath,
      syncAgentOnDisk: true,
      syncAgentsPolicy: options.syncAgentsPolicy ?? "on_idle_or_d1",
      d0ExecutionMode: "incremental",
      ...(pinned?.initiative === "outgoing" ? {
        openingRoute: { channelId: pinned.channelId, scope: pinned.scope, timeZone: pinned.quietPolicy?.timeZone },
      } : {}),
      dialogue,
      ...memoryModelsFor(options.globalCfg, safeId),
      maxIndexBytes: options.maxIndexBytes,
      targetIndexBytes: options.targetIndexBytes,
      d1MaxAttempts: options.d1MaxAttempts,
      d1SampleCount: options.d1SampleCount,
    },
    { client },
  );

  return new EmaMicroDreamCoordinator({
    engine,
    state,
    idleFlushMs: options.idleFlushMs ?? 10 * 60_000,
    tailRefreshThresholdTokens: options.tailRefreshThresholdTokens ?? 96_000,
    refreshSessionOnIdle: false,
    onIdleSessionRotate: (oldSessionId) => {
      try {
        const latestChat = getPersonaChatState(safeId, options.personasDir);
        if (latestChat.worldRouteSessionId === oldSessionId) {
          latestChat.worldRouteSessionId = undefined;
          latestChat.updatedAt = new Date().toISOString();
          writeChatSessionAtomic(personaDir, latestChat);
        }
      } catch (err) {
        warnNonFatal("companion-lifecycle", err);
      }
    },
  });
}

/**
 * Strictly read-only status snapshot for a persona's Open Loops, Dream Journal & Quiet Policy.
 */
export function readCompanionActivityStatusSnapshot(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  policy?: Partial<QuietPolicyConfig>;
}): {
  status: ActivitySchedulerStatus;
  openLoops: Array<{ id: string; title: string; status: string; scope: string; dueAtMs: number | null }>;
  recentJournal: Array<{
    id: string;
    kind: string;
    mood: string;
    title: string;
    content: string;
    delivered: boolean;
    createdAtMs: number;
  }>;
} | null {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) return null;

  const dbPath = path.join(options.personasDir, safeId, "activities.sqlite");
  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const policy: QuietPolicyConfig = {
    ...DEFAULT_QUIET_POLICY,
    mode: "advisory",
    ...(personaActivityCfg?.quietPolicy || {}),
    ...(options.policy || {}),
  };
  const { dayStartMs, dayEndMs } = getLocalTimeParts(Date.now(), policy.timeZone);
  const pinnedRoute = personaActivityCfg
    ? {
        world: personaActivityCfg.world,
        channelId: personaActivityCfg.channelId,
        scope: personaActivityCfg.scope,
      }
    : undefined;
  const snap = readActivityStoreSnapshot(dbPath, dayStartMs, dayEndMs, pinnedRoute);
  const wakeBand = resolveEffectiveWakeBand({
    minWakeMinutes: personaActivityCfg?.minWakeMinutes ?? 120,
    maxWakeMinutes: personaActivityCfg?.maxWakeMinutes ?? 240,
    heartbeatIntervalMinutes: personaActivityCfg?.heartbeatIntervalMinutes,
  });
  const registeredActivities = ["self-schedule", "ambient-safety-net"];

  return {
    status: {
      running: false,
      timerActive: false,
      rhythmMode: "self_schedule",
      nextWakeAtMs: null,
      nextWakeReason: null,
      minWakeMinutes: wakeBand.minWakeMinutes,
      maxWakeMinutes: wakeBand.maxWakeMinutes,
      tickCount: 0,
      openLoopsCount: snap.openLoopsCount,
      pendingSelfSchedulesCount: snap.pendingSelfSchedules.length,
      upcomingSelfSchedules: snap.pendingSelfSchedules,
      journalCount: snap.journalCount,
      personaSentTodayCount: snap.deliveryStats.personaSentTodayCount,
      targetUnansweredStreak: snap.deliveryStats.targetUnansweredStreak,
      targetLastInboundAtMs: snap.deliveryStats.targetLastInboundAtMs,
      pinnedRoute: pinnedRoute
        ? {
            ...pinnedRoute,
            ...(personaActivityCfg?.label ? { label: personaActivityCfg.label } : {}),
          }
        : null,
      allowRouteDrift: false,
      lastActiveRoute: snap.deliveryStats.lastActiveRoute,
      quietPolicy: policy,
      registeredActivities,
      lastTick: null,
      recentTicks: [],
    },
    openLoops: snap.openLoops.map((l) => ({
      id: l.id,
      title: l.title,
      status: l.status,
      scope: l.scope,
      dueAtMs: l.dueAtMs,
    })),
    recentJournal: snap.recentJournal.map((j) => ({
      id: j.id,
      kind: j.kind,
      mood: j.mood,
      title: j.title,
      content: j.content,
      delivered: j.delivered,
      createdAtMs: j.createdAtMs,
    })),
  };
}

/**
 * Creates a per-persona `EmaActivityScheduler` with Open Loops, Dream Journal, Quiet Policy,
 * and strictly scope-filtered memory excerpts.
 */
export function createCompanionActivityScheduler(options: {
  personaId: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  projectId?: string;
  policy?: Partial<QuietPolicyConfig>;
  heartbeatIntervalMs?: number;
  deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  onActorWakeupCompleted?: (sessionId: string) => void;
}): EmaActivityScheduler {
  const safeId = assertSafeId(options.personaId, "persona id");
  const persona = getPersona(safeId, options.personasDir, options.globalCfg);
  if (!persona) {
    throw new Error(`Persona "${safeId}" not found in ${options.personasDir}.`);
  }
  const personaDir = path.join(options.personasDir, safeId);
  const statePath = path.join(personaDir, "cognitive-state.json");
  const activitiesDbPath = path.join(personaDir, "activities.sqlite");
  const projectId = options.projectId || "default_project";

  const store = new EmaActivityStore(activitiesDbPath);
  const registry = new EmaActivityRegistry();

  const personaActivityCfg = options.globalCfg.activities?.personas?.[safeId];
  const pinnedRoute = personaActivityCfg
    ? {
        world: personaActivityCfg.world,
        channelId: personaActivityCfg.channelId,
        scope: personaActivityCfg.scope,
      }
    : undefined;
  const effectivePolicy: Partial<QuietPolicyConfig> = {
    mode: "advisory",
    ...(personaActivityCfg?.quietPolicy || {}),
    ...(options.policy || {}),
  };
  const hasExplicitWakeBand =
    personaActivityCfg?.minWakeMinutes !== undefined ||
    personaActivityCfg?.maxWakeMinutes !== undefined ||
    personaActivityCfg?.heartbeatIntervalMinutes !== undefined ||
    (options.heartbeatIntervalMs !== undefined && options.heartbeatIntervalMs > 0);
  const wakeBand = resolveEffectiveWakeBand(
    hasExplicitWakeBand
      ? {
          minWakeMinutes: personaActivityCfg?.minWakeMinutes,
          maxWakeMinutes: personaActivityCfg?.maxWakeMinutes,
          heartbeatIntervalMinutes:
            options.heartbeatIntervalMs &&
            Number.isFinite(options.heartbeatIntervalMs) &&
            options.heartbeatIntervalMs > 0
              ? Math.round(options.heartbeatIntervalMs / 60_000)
              : personaActivityCfg?.heartbeatIntervalMinutes,
        }
      : {
          minWakeMinutes: 120,
          maxWakeMinutes: 240,
        },
  );

  return new EmaActivityScheduler({
    store,
    registry,
    policy: effectivePolicy,
    allowInterimWakes: personaActivityCfg?.initiative === "outgoing",
    pinnedRoute,
    pinnedLabel: personaActivityCfg?.label,
    allowRouteDrift: false,
    minWakeMinutes: wakeBand.minWakeMinutes,
    maxWakeMinutes: wakeBand.maxWakeMinutes,
    getCognitiveSocialContext: () => {
      // Native wakes use scoped evidence; don't recast global inferred threads as shared facts.
      if (cognitionFor(options.globalCfg, safeId).dialogue === "native") return {};
      try {
        const stateFile = path.join(personaDir, "cognitive-state.json");
        if (!fs.existsSync(stateFile)) return {};
        const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
          softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
          commonGround?: any;
        };
        return {
          ...(Array.isArray(parsed.softThreads) ? { softThreads: parsed.softThreads } : {}),
          ...(parsed.commonGround && typeof parsed.commonGround === "object"
            ? { commonGround: parsed.commonGround }
            : {}),
        };
      } catch {
        return {};
      }
    },
    runIdleWakeupInActorSession: async (input) => {
      return enqueueCompanionTurn(safeId, async () => {
        const outgoing = personaActivityCfg?.initiative === "outgoing" &&
          input.targetWorld === personaActivityCfg.world &&
          input.targetChannelId === personaActivityCfg.channelId && input.targetScope === personaActivityCfg.scope;
        const native = cognitionFor(options.globalCfg, safeId).dialogue === "native";
        const opening = outgoing && !(native && (input.preview || input.dueSelfSchedule?.kind === "commitment"))
          ? readOpeningContext(personaDir, input.targetScope, native) : undefined;
        const leisure = native && outgoing && isDiscoveryWindow(input);
        const free = leisure && !opening?.pursuits?.length;
        const discoveries = (() => {
          if (!free || !personaActivityCfg?.publicShelf) return [];
          const taste = activeTaste(personaDir);
          const shelf = readDiscoveryShelf(personaDir,personaActivityCfg,input.nowMs);
          // Rank the full unseen pool *before* cutting to two. Also filter the
          // separate byline / section / revisit pool so a pass cannot reappear.
          const fresh = chooseDiscoveries(personaDir,personaActivityCfg,store,input.nowMs,taste?96:2);
          return nextReading(personaDir, personaActivityCfg,
            taste ? shortlist(fresh,taste) : fresh,
            taste ? shelf.filter(card=>affinity(card,taste)!=="pass") : shelf,
            input.nowMs, urls => store.filterUnseenSocialUrls(urls, input.nowMs));
        })();
        // Stale-while-revalidate: never hold up a conversation or wait on the network.
        if (leisure && personaActivityCfg?.publicShelf) {
          void refreshDiscoveryShelf(personaDir, personaActivityCfg, input.nowMs)
            .catch(() => warnNonFatal("public-shelf", new Error("cache unavailable")));
        }
        const sample = free && personaActivityCfg?.stickerDrawer && options.globalCfg.world?.dataDir
          ? reactionSample(options.globalCfg.world.dataDir, personaDir, store, input.nowMs) : undefined;
        const reading = discoveries.length && personaActivityCfg
          ? readingWindow(personaDir, personaActivityCfg, discoveries) : undefined;
        const outcome = await dispatchWorldIdleWakeupToAgentSession(
          safeId,
          {
            ...input,
            interestsTopics: personaActivityCfg?.interests?.topics,
            discoveries: reading?.cards ?? [], sample,
            ...(outgoing ? {
              initiative: "outgoing" as const,
              ...opening,
              ...(!native ? {
                recentOpeners: store.listRecentProactiveDeliveries(3, pinnedRoute).map(x => x.messagePreview),
              } : {}),
            } : {}),
          },
          options.personasDir,
          {
            projectId,
            runtime: options.runtime,
            globalCfg: options.globalCfg,
          },
        ).then(result => {
          reading?.close(!!result.sessionId && !result.error);
          return result;
        }, error => {
          reading?.close(false);
          throw error;
        });
        if (outcome.sessionId && !outcome.error && (discoveries.length || sample)) {
          // Seen means "presented", never "read", "liked", "saved" or "sent".
          try {
            store.markSocialItemsSeen([...discoveries.map(x => x.url), ...(sample ? [sample.key, sample.slot] : [])], input.nowMs);
          } catch (err) { warnNonFatal("shelf-exposure", err); }
        }
        if (outcome.sessionId && outcome.postedProactive) {
          options.onActorWakeupCompleted?.(outcome.sessionId);
        }
        return outcome;
      });
    },
    getScopedMemoryExcerpt: (scope: string) => {
      if (!scope || !fs.existsSync(statePath)) return "";
      try {
        const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
        const allL0 = Array.isArray(raw?.memoryIndex) ? raw.memoryIndex : [];
        const scopedL0 = allL0
          .filter(
            (m: any) =>
              typeof m?.setting === "string" &&
              m.setting.includes(scope) &&
              !m.rolledUpIntoEpochId,
          )
          .slice(-4);
        if (scopedL0.length === 0) return "";
        return formatMemoryIndexMarkdown(scopedL0, []);
      } catch {
        return "";
      }
    },
    deliverIntent: options.deliverIntent,
  });
}
