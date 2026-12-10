import path from "node:path";
import {
  EmaActivityScheduler,
  EmaChannelDeferManager,
  EmaMediaScratchpad,
  EmaMicroDreamCoordinator,
  EmaPersonalMemoStore,
  SimpleEmaInputBatcher,
  loadEmaGlobalConfig,
  type EmaGlobalConfig,
  type EmaInput,
  type EmaWorld,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  createCompanionActivityScheduler,
  createCompanionMicroDreamCoordinator,
  deliverProactiveIntentToWorld,
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldInputToAgentSession,
  listPersonas,
} from "../module.js";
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
  dataRoot: string;
  emaConfig: EmaGlobalConfig;
  getWorldHub: () => SharedWorldHub | undefined;
  mountedWorlds: Map<string, EmaWorld>;
  mediaScratchpad: EmaMediaScratchpad;
}

export interface CompanionRuntime {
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
  startConfiguredActivitySchedulers: () => void;
  dispose: () => void;
}

/**
 * Coordinates per-persona serialized foreground dispatch, durable SQLite InputBatcher
 * (RFC-0001), interruptible channel patience defers, non-blocking D_0/D_1 Micro-Dream
 * coordinators, autonomous Activity schedulers, and scoped personal memo stores.
 */
export function createCompanionRuntime(deps: CompanionRuntimeDeps): CompanionRuntime {
  const { dataRoot, emaConfig, getWorldHub, mountedWorlds, mediaScratchpad } = deps;

  const batcherDbPath = path.join(emaConfig.world.dataDir, "input-batcher.sqlite");
  const inputBatcher = new SimpleEmaInputBatcher({
    dbPath: batcherDbPath,
    debounceMs: 1200,
    maxWaitMs: 3000,
    deferredAck: true,
  });

  const companionChains = new Map<string, Promise<unknown>>();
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
    sessionId: string,
    latestCfg: EmaGlobalConfig,
  ) => {
    if (!sessionId) return;
    const coordinator = getOrCreateMicroDreamCoordinator(personaId, latestCfg);
    coordinator?.notifyBatchProcessed(sessionId);
  };

  const getOrCreateActivityScheduler = (
    personaId: string,
    latestCfg: EmaGlobalConfig,
    options?: { startTimer?: boolean },
  ): EmaActivityScheduler | null => {
    const existing = activitySchedulers.get(personaId);
    if (existing) {
      if (options?.startTimer) existing.start();
      return existing;
    }
    try {
      const scheduler = createCompanionActivityScheduler({
        personaId,
        personasDir: latestCfg.personasDir,
        globalCfg: latestCfg,
        runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: getWorldHub() },
        onActorWakeupCompleted: (sessionId) => {
          if (sessionId) {
            scheduleMicroDreamAfterBatch(personaId, sessionId, latestCfg);
          }
        },
        deliverIntent: async (intent) => {
          const hub = getWorldHub();
          if (!hub) {
            return { status: "failed", reason: "world_hub_unavailable" };
          }
          if (inputBatcher.peekPending({ partId: intent.channelId }).length > 0) {
            return { status: "skipped_busy", reason: "pending_inbound_on_channel" };
          }
          return await deliverProactiveIntentToWorld(
            personaId,
            intent,
            hub,
            latestCfg.personasDir,
            latestCfg,
          );
        },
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
    const existing = microDreamCoordinators.get(personaId);
    if (existing) return existing;
    try {
      const activityScheduler = getOrCreateActivityScheduler(personaId, latestCfg, {
        startTimer: true,
      });
      const coordinator = createCompanionMicroDreamCoordinator({
        personaId,
        personasDir: latestCfg.personasDir,
        globalCfg: latestCfg,
        runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: getWorldHub() },
        activityStore: activityScheduler?.store,
        onOpenLoopsUpdated: () => {
          activityScheduler?.rescheduleIfEarlierOpenLoop();
        },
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

  const resolveTargetPersona = (
    worldId: string,
    preferredPersonaId?: string,
  ): { personaId: string; latestCfg: EmaGlobalConfig } | null => {
    const latestCfg = loadLatestConfig();
    const personas = listPersonas(latestCfg.personasDir);
    const validIds = new Set(personas.map((p) => p.id));
    const boundInConfig =
      latestCfg.world.bindings && Object.hasOwn(latestCfg.world.bindings, worldId)
        ? latestCfg.world.bindings[worldId]
        : undefined;
    const candidates = [
      preferredPersonaId,
      boundInConfig,
      worldId === "qqbot" ? latestCfg.world.qqbot?.defaultPersona : undefined,
    ];
    const targetPersonaId = candidates.find(
      (id): id is string => typeof id === "string" && id.trim().length > 0 && validIds.has(id),
    );
    return targetPersonaId ? { personaId: targetPersonaId, latestCfg } : null;
  };

  const deferManager = new EmaChannelDeferManager({
    peekPending: (channelId, world) =>
      inputBatcher.peekPending({
        ...(world ? { world } : {}),
        partId: channelId,
      }),
    onExpire: async (entry) => {
      const preferred =
        entry.personaId ?? channelLastPersona.get(routeTupleKey(entry.world, entry.channelId));
      const resolved = resolveTargetPersona(entry.world, preferred);
      if (!resolved) return;
      const { personaId, latestCfg } = resolved;
      const prev = companionChains.get(personaId) ?? Promise.resolve();
      const task = prev
        .catch(() => {})
        .then(async () => {
          // Re-check inside serialized chain: skip wakeup if real inbound arrived on this exact (world, channel).
          if (
            inputBatcher.peekPending({ world: entry.world, partId: entry.channelId }).length > 0
          ) {
            return;
          }
          const res = await dispatchWorldDeferElapsedToAgentSession(
            personaId,
            {
              world: entry.world,
              channelId: entry.channelId,
              waitedSeconds: entry.seconds,
              reason: entry.reason,
            },
            latestCfg.personasDir,
            {
              runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: getWorldHub() },
              globalCfg: latestCfg,
            },
          );
          if (res.sessionId) {
            scheduleMicroDreamAfterBatch(personaId, res.sessionId, latestCfg);
          }
          return res;
        });
      companionChains.set(personaId, task);
      await task;
    },
  });

  const batchSub = inputBatcher.onBatch(async (batch) => {
    if (batch.length === 0) return;
    const first = batch[0];
    const preferred =
      typeof first.metadata?.targetPersona === "string" ? first.metadata.targetPersona : undefined;
    const resolved = resolveTargetPersona(first.world, preferred);
    if (!resolved) return;

    const { personaId, latestCfg } = resolved;
    channelLastPersona.set(routeTupleKey(first.world, first.partId), personaId);
    deferManager.cancel(first.partId, first.world);
    const prev = companionChains.get(personaId) ?? Promise.resolve();
    const task = prev
      .catch(() => {})
      .then(async () => {
        let enrichedBatch: ReadonlyArray<EmaInput> = batch;
        const worldInst = mountedWorlds.get(first.world) as
          | (EmaWorld & {
              ensureBatchFacesEnriched?: (b: ReadonlyArray<EmaInput>) => Promise<EmaInput[]>;
            })
          | undefined;
        if (worldInst?.ensureBatchFacesEnriched) {
          try {
            enrichedBatch = await worldInst.ensureBatchFacesEnriched(batch);
          } catch {
            // Non-fatal: proceed with original batch
          }
        }
        try {
          const activityScheduler = getOrCreateActivityScheduler(personaId, latestCfg, {
            startTimer: true,
          });
          const uniqueRoutes = new Map<
            string,
            { world: string; channelId: string; nowMs: number }
          >();
          for (const item of enrichedBatch) {
            const key = `${item.world}|${item.partId}`;
            const ts =
              typeof item.timestamp === "number" && Number.isFinite(item.timestamp)
                ? item.timestamp
                : Date.now();
            const existingRoute = uniqueRoutes.get(key);
            if (!existingRoute || ts > existingRoute.nowMs) {
              uniqueRoutes.set(key, { world: item.world, channelId: item.partId, nowMs: ts });
            }
          }
          for (const r of uniqueRoutes.values()) {
            activityScheduler?.recordUserInbound({
              world: r.world,
              channelId: r.channelId,
              scope: r.channelId,
              nowMs: r.nowMs,
            });
          }
        } catch (err) {
          console.warn(
            `[UseEmaPlugin] Non-fatal activity inbound watermark error:`,
            err instanceof Error ? err.message : String(err),
          );
        }

        const res = await dispatchWorldInputToAgentSession(
          personaId,
          enrichedBatch,
          latestCfg.personasDir,
          {
            runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: getWorldHub() },
            globalCfg: latestCfg,
            mediaScratchpad,
          },
        );
        if (res.sessionId) {
          scheduleMicroDreamAfterBatch(personaId, res.sessionId, latestCfg);
        }
        return res;
      });
    companionChains.set(personaId, task);
    await task;
  });

  // Replay any pending/crashed items left in input-batcher.sqlite from a previous run.
  void inputBatcher.flush().catch(() => {});

  const dispatchToCompanion = async (
    req: EmaWorldCompanionDispatchRequest,
  ): Promise<EmaWorldCompanionDispatchResult | null> => {
    const resolved = resolveTargetPersona(req.worldId, req.preferredPersonaId);
    if (!resolved) return null;

    channelLastPersona.set(routeTupleKey(req.worldId, req.channelId), resolved.personaId);
    deferManager.cancel(req.channelId, req.worldId);

    const worldInput: EmaInput = {
      id:
        req.messageId ||
        `msg_${req.worldId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      world: req.worldId,
      partId: req.channelId,
      sender: {
        id: req.senderId || req.senderName,
        name: req.senderName,
      },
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
    if (inputBatcher.attachToPending(req.messageId, [req.attachment])) {
      return { updatedInPlace: true };
    }
    const resolved = resolveTargetPersona(req.worldId, req.preferredPersonaId);
    if (!resolved) return null;
    deferManager.cancel(req.channelId, req.worldId);
    inputBatcher.push({
      id: `${req.messageId}:media:${Date.now().toString(36)}`,
      world: req.worldId,
      partId: req.channelId,
      sender: {
        id: req.senderId || "observer",
        name: req.senderName || "observer",
      },
      content: `[补充表情原图: ${req.summary}]`,
      timestamp: req.timestamp ?? Date.now(),
      replyTo: req.messageId,
      attachments: [req.attachment],
      metadata: { targetPersona: resolved.personaId, lateMediaEnrichFor: req.messageId },
    });
    return { updatedInPlace: false };
  };

  const startConfiguredActivitySchedulers = () => {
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

  const dispose = () => {
    batchSub.dispose();
    deferManager.dispose();
    inputBatcher.dispose();
    mediaScratchpad.dispose();
    for (const coord of microDreamCoordinators.values()) {
      try {
        coord.dispose();
      } catch {
        // Ignore disposal error
      }
    }
    microDreamCoordinators.clear();
    for (const sched of activitySchedulers.values()) {
      try {
        sched.dispose();
      } catch {
        // Ignore disposal error
      }
    }
    activitySchedulers.clear();
    for (const entry of personalMemoStores.values()) {
      try {
        entry.store.dispose();
      } catch {
        // Ignore disposal error
      }
    }
    personalMemoStores.clear();
  };

  return {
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
    startConfiguredActivitySchedulers,
    dispose,
  };
}
