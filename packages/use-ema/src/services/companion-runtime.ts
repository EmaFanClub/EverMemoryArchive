import type { WorldClient } from "../world-client.js";
import path from "node:path";
import { contextSink, createInbox, responseAccess } from "./inbox-receipts.js";
import {
  EmaActivityScheduler,
  EmaChannelDeferManager,
  EmaMediaScratchpad,
  EmaPersonalMemoStore,
  ContextPerception, type ContextSink,
  SimpleEmaInputBatcher,
  loadEmaGlobalConfig,
  type EmaGlobalConfig,
  type EmaInput,
  type EmaMicroDreamCoordinator,
  type SelfScheduleRecord,
} from "@prism-shadow/EverMemoryArchive";
import { createCompanionActivityScheduler } from "./companion-lifecycle.js";
import { archiveFor, unmountedMemory } from "./session-memory.js";
import { listPersonaIds } from "./persona-store.js";
import { claimedWorld } from "./world-dispatch.js";
import { enqueueCompanionTurn } from "./chat-session.js";
import { worldBindingCandidates } from "../shared.js";
import type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest,
} from "../world-contract.js";

export function routeTupleKey(world: string | undefined, channelId: string): string {
  const ch = channelId.trim();
  const w = world?.trim() || (ch.includes(":") ? ch.split(":")[0] : "world");
  return `${w}|${ch}`;
}

export interface CompanionRuntimeDeps {
  actors?: import("./actor-host.js").Actors;
  dataRoot: string;
  emaConfig: EmaGlobalConfig;
  worldClient?: WorldClient;
  mediaScratchpad: EmaMediaScratchpad;
}

export interface ProactiveOutboundBrakeRequest {
  world: string;
  channelId: string;
  messagePreview?: string;
}

export interface ProactiveOutboundBrakeDecision {
  allow: boolean;
  reason: string;
  nextAllowedAtMs?: number;
  recordDeliveryAfterSend?: (adapterMessageId?: string) => void;
}

export interface CompanionRuntime {
  perceptionFor(id: string): { observe: ContextSink } & ReturnType<ReturnType<typeof responseAccess>["bind"]>;
  readonly inputBatcher: SimpleEmaInputBatcher;
  readonly deferManager: EmaChannelDeferManager;
  readonly microDreamCoordinators: Map<string, EmaMicroDreamCoordinator>;
  readonly activitySchedulers: Map<string, EmaActivityScheduler>;
  readonly personalMemoStores: Map<string, { dbPath: string; store: EmaPersonalMemoStore }>;
  readonly channelLastPersona: Map<string, string>;
  loadLatestConfig: () => EmaGlobalConfig;
  getOrCreatePersonalMemoStore: (
    personaId: string,
    latestCfg: EmaGlobalConfig,
  ) => EmaPersonalMemoStore;
  getOrCreateActivityScheduler: (
    personaId: string,
    latestCfg: EmaGlobalConfig,
    options?: { startTimer?: boolean },
  ) => EmaActivityScheduler | null;
  getOrCreateMicroDreamCoordinator: (
    personaId: string,
    latestCfg: EmaGlobalConfig,
  ) => EmaMicroDreamCoordinator | null;
  dispatchToCompanion: (
    req: EmaWorldCompanionDispatchRequest,
  ) => Promise<EmaWorldCompanionDispatchResult | null>;
  enrichPendingMessage: (
    req: EmaWorldMediaEnrichRequest,
  ) => Promise<{ updatedInPlace: boolean } | null>;
  checkProactiveOutboundBrake: (
    req: ProactiveOutboundBrakeRequest,
  ) => ProactiveOutboundBrakeDecision;
  start: () => void;
  dispose: () => Promise<void>;
}

/**
 * Coordinates per-persona serialized foreground dispatch, durable SQLite InputBatcher
 * (RFC-0001), interruptible channel patience defers, non-blocking D_0/D_1 Micro-Dream
 * coordinators, autonomous Activity schedulers, and scoped personal memo stores.
 */
export function createCompanionRuntime(deps: CompanionRuntimeDeps): CompanionRuntime {
  const { dataRoot, emaConfig, worldClient, mediaScratchpad, actors } = deps;
  const runtime = { dataRoot, configPath: emaConfig.configPath, worldClient, actors };
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const perception=new ContextPerception();
  const responses=responseAccess(resolveTargetPersona,emaConfig.personasDir,actors);
  const batcherDbPath = path.join(emaConfig.world.dataDir, "input-batcher.sqlite");
  const inputBatcher = new SimpleEmaInputBatcher({
    dbPath: batcherDbPath,
    debounceMs: 1200,
    maxWaitMs: 3000,
    deferredAck: true,
    attention: createInbox(resolveTargetPersona,emaConfig.personasDir,actors),
  });

  const microDreamCoordinators = new Map<string, EmaMicroDreamCoordinator>();
  const activitySchedulers = new Map<string, EmaActivityScheduler>();
  const personalMemoStores = new Map<string, { dbPath: string; store: EmaPersonalMemoStore }>();
  const channelLastPersona = new Map<string, string>();

  const loadLatestConfig = (): EmaGlobalConfig => {
    try {
      return loadEmaGlobalConfig(emaConfig.configPath);
    } catch {
      return emaConfig;
    }
  };

  const getOrCreatePersonalMemoStore = (
    personaId: string,
    latestCfg: EmaGlobalConfig,
  ): EmaPersonalMemoStore => {
    signal.throwIfAborted();
    const resolvedDbPath = path.resolve(latestCfg.personasDir, personaId, "personal-memo.sqlite");
    const existing = personalMemoStores.get(personaId);
    if (existing) {
      if (existing.dbPath === resolvedDbPath) {
        return existing.store;
      }
      try {
        existing.store.dispose();
      } catch {
        // Ignore close error on personasDir change
      }
      personalMemoStores.delete(personaId);
    }
    const store = new EmaPersonalMemoStore(resolvedDbPath);
    personalMemoStores.set(personaId, { dbPath: resolvedDbPath, store });
    return store;
  };

  const scheduleMicroDreamAfterBatch = (
    personaId: string,
    actorSessionId: string,
    latestCfg: EmaGlobalConfig,
  ) => {
    if (actorSessionId) getOrCreateMicroDreamCoordinator(personaId, latestCfg)?.notifyBatchProcessed(actorSessionId);
  };

  const getOrCreateActivityScheduler = (
    personaId: string,
    latestCfg: EmaGlobalConfig,
    options?: { startTimer?: boolean },
  ): EmaActivityScheduler | null => {
    if (signal.aborted) return null;
    const existing = activitySchedulers.get(personaId);
    const managed=actors?.ownsClock(personaId)===true;
    if (existing && existing.deliveryOnly===managed) {
      if (options?.startTimer) existing.start();
      return existing;
    }
    if (existing) {
      existing.dispose();
      activitySchedulers.delete(personaId);
    }
    try {
      const scheduler = createCompanionActivityScheduler({
        clockOwner: managed ? "actor" : "activity",
        personaId,
        personasDir: latestCfg.personasDir,
        globalCfg: latestCfg,
        runtime, signal,
        onActorWakeupCompleted: id => scheduleMicroDreamAfterBatch(personaId, id, latestCfg),
      });
      if (options?.startTimer) {
        scheduler.start();
      }
      activitySchedulers.set(personaId, scheduler);
      return scheduler;
    } catch (err) {
      console.warn(
        `[UseEmaPlugin] Failed to initialize ActivityScheduler for ${personaId}:`,
        err instanceof Error ? err.message : String(err),
      );
      return null;
    }
  };

  const getOrCreateMicroDreamCoordinator = (
    personaId: string,
    latestCfg: EmaGlobalConfig,
  ): EmaMicroDreamCoordinator | null => {
    if (signal.aborted) return null;
    try {
      const createCoordinator = archiveFor(actors?.memory?.(personaId) ?? unmountedMemory)?.createCoordinator;
      if (!createCoordinator) return null;
      const existing = microDreamCoordinators.get(personaId);
      if (existing?.isCurrent()) return existing;
      if (existing) {
        microDreamCoordinators.delete(personaId);
        existing.dispose();
      }
      getOrCreateActivityScheduler(personaId, latestCfg, { startTimer: true });
      const coordinator = createCoordinator({
        personaId,
        personasDir: latestCfg.personasDir,
        globalCfg: latestCfg,
        runtime,
      });
      microDreamCoordinators.set(personaId, coordinator);
      return coordinator;
    } catch (err) {
      console.warn(
        `[UseEmaPlugin] Failed to initialize MicroDreamCoordinator for ${personaId}:`,
        err instanceof Error ? err.message : String(err),
      );
      return null;
    }
  };

  type Target = { personaId: string; latestCfg: EmaGlobalConfig };
  function resolveTargetPersona(worldId: string, preferredPersonaId?: string): Target | null {
    if (signal.aborted) return null;
    const latestCfg = loadLatestConfig();
    const validIds = listPersonaIds(latestCfg.personasDir);
    const candidates = [preferredPersonaId, ...worldBindingCandidates(latestCfg, worldId)];
    for (const id of candidates) {
      if (typeof id !== "string" || !id.trim()) continue;
      const personaId = worldId === "qqbot" ? id.trim() : id;
      if (validIds.includes(personaId)) return { personaId, latestCfg };
      // A deleted QQ group/contact binding must not leak its input to the default actor.
      if (worldId === "qqbot") return null;
    }
    return null;
  }

  // The queue owns the lease until the turn settles. Unloading cancels waiters,
  // not acknowledgements from an already submitted turn.
  function wake({ personaId, latestCfg }: Target, run: () => Promise<{ actorSessionId: string } | undefined>) {
    return enqueueCompanionTurn(personaId, async () => {
      const result = await run();
      if (result) scheduleMicroDreamAfterBatch(personaId, result.actorSessionId, latestCfg);
    }, latestCfg.personasDir, signal);
  }

  const deferManager = new EmaChannelDeferManager({
    peekPending: (channelId, world) =>
      inputBatcher.peekPending({
        ...(world ? { world } : {}),
        partId: channelId,
      }),
    onExpire: async ({ world, channelId, personaId: preferred, seconds, reason }) => {
      const resolved = resolveTargetPersona(world, preferred ?? channelLastPersona.get(routeTupleKey(world, channelId)));
      if (!resolved) return;
      const { personaId, latestCfg } = resolved;
      await wake(resolved, async () => {
        // While this wake waited for the actor, the same route's input may
        // already have moved from the pending queue into a batch behind us.
        if (inputBatcher.hasUnanswered(world, channelId)) return;
        return claimedWorld.defer(personaId, {
          world, channelId, waitedSeconds: seconds, reason,
        }, latestCfg.personasDir, { runtime, globalCfg: latestCfg });
      });
    },
  });

  // New arrivals cancel immediately; restored batches enter here too.
  function acceptRoute(world: string, channel: string, persona: string) {
    channelLastPersona.set(routeTupleKey(world, channel), persona);
    deferManager.cancel(channel, world);
  }

  inputBatcher.onBatch(async (batch) => {
    if (batch.length === 0) return;
    const first = batch[0];
    const preferred =
      typeof first.metadata?.targetPersona === "string" ? first.metadata.targetPersona : undefined;
    const resolved = resolveTargetPersona(first.world, preferred);
    if (!resolved) { inputBatcher.note(batch,"unrouted"); return; }
    const original=inputBatcher.recipient(batch);
    if(original && (resolved.personaId!==original || resolved.latestCfg.personasDir!==emaConfig.personasDir)){
      inputBatcher.note(batch,"changed");
      return;
    }

    const { personaId, latestCfg } = resolved;
    acceptRoute(first.world, first.partId, personaId);
    await wake(resolved, async () => {
      inputBatcher.note(batch,"session");
      let enrichedBatch: ReadonlyArray<EmaInput> = batch;
      const worldInst = worldClient?.adapters.get(first.world);
      if (worldInst?.ensureBatchFacesEnriched) {
        try {
          enrichedBatch = await worldInst.ensureBatchFacesEnriched(batch);
        } catch {
          // Non-fatal: proceed with original batch
        }
        signal.throwIfAborted();
      }
      // The batcher already selects one actor, world and channel, in timestamp order.
      // Attachments can enrich the observation but do not set the inbound watermark.
      let pendingSelfSchedules: SelfScheduleRecord[] = [];
      try {
        const scheduler = getOrCreateActivityScheduler(personaId, latestCfg, { startTimer: true });
        if (scheduler) {
          const route = scheduler.routeFor(first.world, first.partId);
          const at = batch[batch.length - 1].timestamp;
          scheduler.recordUserInbound({ ...route, nowMs: Number.isFinite(at) ? at : Date.now() });
          pendingSelfSchedules = scheduler.store.listSelfSchedules({ ...route, statuses: ["pending"], limit: 3 });
        }
      } catch (err) {
        console.warn(
          `[UseEmaPlugin] Non-fatal activity inbound watermark error:`,
          err instanceof Error ? err.message : String(err),
        );
      }

      return claimedWorld.inbound(personaId, enrichedBatch, latestCfg.personasDir, {
        runtime, globalCfg: latestCfg, mediaScratchpad, pendingSelfSchedules, perception, responses,
        inboundStage: stage=>inputBatcher.note(batch,stage),
      });
    });
  });

  const dispatchToCompanion = async (
    req: EmaWorldCompanionDispatchRequest,
  ): Promise<EmaWorldCompanionDispatchResult | null> => {
    const resolved = resolveTargetPersona(req.worldId, req.preferredPersonaId);
    if (!resolved) return null;

    acceptRoute(req.worldId, req.channelId, resolved.personaId);

    const worldInput: EmaInput = {
      id:
        req.messageId ||
        `msg_${req.worldId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      world: req.worldId,
      partId: req.channelId,
      // A nickname is presentation, not evidence of who spoke next.
      sender: { id: req.senderId ?? "", name: req.senderName },
      content: req.content,
      timestamp: req.timestamp ?? Date.now(),
      ...(req.attachments && req.attachments.length > 0 ? { attachments: req.attachments } : {}),
      metadata: {
        ...(req.metadata ?? {}),
        targetPersona: resolved.personaId,
      },
    };
    inputBatcher.push(worldInput);
    return {
      personaId: resolved.personaId,
      replyText: "",
      handledByAgent: true,
    };
  };

  const enrichPendingMessage = async (
    req: EmaWorldMediaEnrichRequest,
  ): Promise<{ updatedInPlace: boolean } | null> => {
    if (signal.aborted) return null;
    const source = { world: req.worldId, partId: req.channelId, id: req.messageId };
    if (inputBatcher.attachToPending(source, [req.attachment])) {
      return { updatedInPlace: true };
    }
    const resolved = resolveTargetPersona(req.worldId, req.preferredPersonaId);
    if (!resolved) return null;
    deferManager.cancel(req.channelId, req.worldId);
    inputBatcher.push({
      id: `${req.messageId}:media:${Date.now().toString(36)}`,
      world: req.worldId,
      partId: req.channelId,
      sender: { id: req.senderId ?? "", name: req.senderName || "observer" },
      content: `[补充表情原图: ${req.summary}]`,
      timestamp: req.timestamp ?? Date.now(),
      replyTo: req.messageId,
      attachments: [req.attachment],
      metadata: { targetPersona: resolved.personaId, lateMediaEnrichFor: req.messageId },
    });
    return { updatedInPlace: false };
  };

  const checkProactiveOutboundBrake = (
    req: ProactiveOutboundBrakeRequest,
  ): ProactiveOutboundBrakeDecision => {
    const world = req.world.trim();
    const channelId = req.channelId.trim();
    if (!world || !channelId) {
      return { allow: true, reason: "no_route" };
    }
    if (inputBatcher.hasUnanswered(world, channelId)) {
      return { allow: false, reason: "pending_inbound_on_channel" };
    }
    const preferred = channelLastPersona.get(routeTupleKey(world, channelId));
    const resolved = resolveTargetPersona(world, preferred);
    if (!resolved) {
      return { allow: false, reason: "no_bound_persona" };
    }
    const scheduler = getOrCreateActivityScheduler(resolved.personaId, resolved.latestCfg, {
      startTimer: true,
    });
    if (!scheduler) {
      return { allow: false, reason: "no_scheduler" };
    }
    const route = scheduler.routeFor(world, channelId);
    const { scope } = route;
    const gate = scheduler.evaluateProactiveOutbound(route);
    if (!gate.allow) {
      return {
        allow: false,
        reason: `quiet_policy_blocked:${gate.reason}`,
        ...(gate.nextAllowedAtMs !== undefined ? { nextAllowedAtMs: gate.nextAllowedAtMs } : {}),
      };
    }
    if (gate.managedByActiveTick) {
      return { allow: true, reason: gate.reason };
    }
    return {
      allow: true,
      reason: gate.reason,
      recordDeliveryAfterSend: (adapterMessageId) => {
        const nowMs = Date.now();
        scheduler.store.commitProactiveDelivery({
          intentId: `outbound_${nowMs}`,
          world,
          channelId,
          scope,
          activityId: "outbound-proactive",
          loopId: null,
          mood: "calm",
          title: "主动消息",
          messagePreview: (req.messagePreview || "(proactive message)").slice(0, 160),
          diaryNote: (req.messagePreview || "主动发了一条消息。").slice(0, 240),
          adapterMessageId,
          nowMs,
        });
      },
    };
  };

  const start = () => {
    // Replay only after both sides have installed routes and callbacks.
    void inputBatcher.flush().catch(() => {});
    const startupActivityPersonas = new Set<string>(
      Object.keys(emaConfig.activities?.personas ?? {}),
    );
    if (emaConfig.world.qqbot?.defaultPersona?.trim()) {
      startupActivityPersonas.add(emaConfig.world.qqbot.defaultPersona.trim());
    }
    for (const pid of startupActivityPersonas) {
      getOrCreateActivityScheduler(pid, emaConfig, { startTimer: true });
    }
  };

  function drain<T>(workers: Map<string, T>, close: (worker: T) => void) {
    for (const worker of workers.values()) {
      try { close(worker); } catch { /* still release the other actors */ }
    }
    workers.clear();
  }

  const dispose = async () => {
    lifetime.abort();
    deferManager.dispose();
    let timer: NodeJS.Timeout | undefined;
    try {
      // Drain the current receipt in parallel with the World child's shutdown.
      const current = inputBatcher.stop();
      if (current) await Promise.race([current, new Promise<void>(resolve => {
        timer = setTimeout(resolve, 5000);
      })]);
    } finally {
      clearTimeout(timer);
      inputBatcher.dispose();
      channelLastPersona.clear();
      drain(microDreamCoordinators, worker => worker.dispose());
      drain(activitySchedulers, worker => worker.dispose());
      drain(personalMemoStores, entry => entry.store.dispose());
    }
  };

  return {
    perceptionFor(id) {
      return {
        observe: contextSink(id, resolveTargetPersona, emaConfig.personasDir, perception, actors),
        ...responses.bind(id),
      };
    },
    inputBatcher,
    deferManager,
    microDreamCoordinators,
    activitySchedulers,
    personalMemoStores,
    channelLastPersona,
    loadLatestConfig,
    getOrCreatePersonalMemoStore,
    getOrCreateActivityScheduler,
    getOrCreateMicroDreamCoordinator,
    dispatchToCompanion,
    enrichPendingMessage,
    checkProactiveOutboundBrake,
    start,
    dispose,
  };
}
