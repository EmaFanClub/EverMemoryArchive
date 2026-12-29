import type { WorldClient } from "../world-client.js";
import path from "node:path";
import { contextSink, createInbox, responseAccess } from "./inbox-receipts.js";
import {
  EmaActivityStore,
  deliveryRoute,
  evaluateProactiveOutbound,
  EmaChannelDeferManager,
  EmaMediaScratchpad,
  EmaPersonalMemoStore,
  ContextPerception,
  SimpleEmaInputBatcher,
  loadEmaGlobalConfig,
  qqChannelPersona,
  type EmaGlobalConfig,
  type EmaInput,
  type EmaMicroDreamCoordinator,
} from "@prism-shadow/EverMemoryArchive";
import { activitySettings } from "./companion-lifecycle.js";
import { archiveFor, unmountedMemory } from "./session-memory.js";
import { listPersonaIds, personaExists } from "./persona-store.js";
import { claimedWorld } from "./world-dispatch.js";
import { enqueueCompanionTurn } from "./chat-session.js";
import { worldBindingCandidates } from "../shared.js";
import type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest,
} from "../world-contract.js";

export interface CompanionRuntimeDeps {
  actors?: import("./actor-host.js").Actors;
  dataRoot: string;
  emaConfig: EmaGlobalConfig;
  worldClient?: Pick<WorldClient, "enrich">;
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
  recordDeliveryAfterSend?: (adapterMessageId: string) => void;
}

export type CompanionRuntime = ReturnType<typeof createCompanionRuntime>;

/** Route accepted inputs through the actor's own foreground queue. */
export function createCompanionRuntime(deps: CompanionRuntimeDeps) {
  const { dataRoot, emaConfig, worldClient, mediaScratchpad, actors } = deps;
  const runtime = { dataRoot, actors };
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
  const deliveryStores = new Map<string, EmaActivityStore>();
  const personalMemoStores = new Map<string, { dbPath: string; store: EmaPersonalMemoStore }>();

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

  const getDeliveryStore = (personaId: string, latestCfg: EmaGlobalConfig): EmaActivityStore | null => {
    if (signal.aborted || latestCfg.personasDir !== emaConfig.personasDir ||
        !personaExists(personaId, latestCfg.personasDir)) return null;
    const existing = deliveryStores.get(personaId);
    if (existing) return existing;
    try {
      const store = new EmaActivityStore(path.join(latestCfg.personasDir, personaId, "activities.sqlite"));
      deliveryStores.set(personaId, store);
      return store;
    } catch (err) {
      console.warn(
        `[UseEmaPlugin] Failed to open delivery records for ${personaId}:`,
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
  function resolveTargetPersona(worldId: string, channelId: string, preferredPersonaId?: string): Target | null {
    if (signal.aborted) return null;
    const latestCfg = loadLatestConfig();
    const validIds = listPersonaIds(latestCfg.personasDir);
    // QQ names the recipient it observed. This constrains delivery, never overrides a changed binding.
    const qq = worldId === "qqbot";
    const override = qq ? qqChannelPersona(latestCfg.world.qqbot?.personaByOpenId, channelId) : preferredPersonaId;
    const candidates = [override, ...worldBindingCandidates(latestCfg, worldId)];
    for (const id of candidates) {
      if (typeof id !== "string" || !id.trim()) continue;
      const personaId = qq ? id.trim() : id;
      if (qq && preferredPersonaId?.trim() && preferredPersonaId.trim() !== personaId) return null;
      if (validIds.includes(personaId)) return { personaId, latestCfg };
      // A deleted QQ group/contact binding must not leak its input to the default actor.
      if (qq) return null;
    }
    return null;
  }

  // A QQ binding can change while a wake waits for the actor or for attachments.
  function currentTarget(queued: Target, world: string, channelId: string): Target | null {
    if (world !== "qqbot") return queued;
    const current = resolveTargetPersona(world, channelId, queued.personaId);
    return current?.latestCfg.personasDir === queued.latestCfg.personasDir ? current : null;
  }

  function deliveryFor({ personaId, latestCfg }: Target, world: string, channelId: string) {
    const store = getDeliveryStore(personaId, latestCfg);
    if (!store) return;
    const settings = activitySettings(latestCfg.activities?.personas?.[personaId]);
    return { store, settings, route: deliveryRoute(world, channelId, settings.pinnedRoute) };
  }

  // The queue owns the lease until the turn settles. Unloading cancels waiters,
  // not acknowledgements from an already submitted turn.
  function wake({ personaId, latestCfg }: Target, run: () => Promise<{ actorSessionId: string } | undefined>) {
    return enqueueCompanionTurn(personaId, async () => {
      const result = await run();
      if (result?.actorSessionId) {
        getOrCreateMicroDreamCoordinator(personaId, latestCfg)?.notifyBatchProcessed(result.actorSessionId);
      }
    }, latestCfg.personasDir, signal);
  }

  const deferManager = new EmaChannelDeferManager({
    peekPending: (channelId, world) =>
      inputBatcher.peekPending({
        ...(world ? { world } : {}),
        partId: channelId,
      }),
    onExpire: async ({ world, channelId, personaId: preferred, seconds, reason }) => {
      const resolved = resolveTargetPersona(world, channelId, preferred ?? inputBatcher.latestRecipient(world, channelId));
      if (!resolved) return;
      await wake(resolved, async () => {
        // While this wake waited for the actor, the same route's input may
        // already have moved from the pending queue into a batch behind us.
        if (inputBatcher.hasUnanswered(world, channelId)) return;
        const current = currentTarget(resolved, world, channelId);
        if (!current) return;
        const { personaId, latestCfg } = current;
        return claimedWorld.defer(personaId, {
          world, channelId, waitedSeconds: seconds, reason,
        }, latestCfg.personasDir, { runtime, globalCfg: latestCfg });
      });
    },
  });

  async function consume(batch: readonly EmaInput[]) {
    if (batch.length === 0) return;
    const first = batch[0];
    const preferred =
      typeof first.metadata?.targetPersona === "string" ? first.metadata.targetPersona : undefined;
    const original = inputBatcher.recipient(batch);
    const resolved = resolveTargetPersona(first.world, first.partId, preferred);
    if (!resolved || original && (resolved.personaId !== original || resolved.latestCfg.personasDir !== emaConfig.personasDir)) {
      inputBatcher.note(batch, original ? "changed" : "unrouted");
      return;
    }

    const { personaId } = resolved;
    await wake(resolved, async () => {
      inputBatcher.note(batch,"session");
      let enrichedBatch = batch;
      if (worldClient) {
        try {
          enrichedBatch = await worldClient.enrich(first.world, batch) ?? batch;
        } catch { /* Missing attachments must not drop the original message. */ }
        signal.throwIfAborted();
      }
      const current = currentTarget(resolved, first.world, first.partId);
      if (!current) {
        inputBatcher.note(batch, "changed");
        return;
      }
      const { latestCfg } = current;
      // The batcher already selects one actor, world and channel, in timestamp order.
      // Attachments can enrich the observation but do not set the inbound watermark.
      try {
        const delivery = deliveryFor(current, first.world, first.partId);
        if (delivery) {
          const at = batch[batch.length - 1].timestamp;
          delivery.store.recordUserInbound({ ...delivery.route, nowMs: Number.isFinite(at) ? at : Date.now() });
        }
      } catch (err) {
        console.warn(
          `[UseEmaPlugin] Non-fatal activity inbound watermark error:`,
          err instanceof Error ? err.message : String(err),
        );
      }

      return claimedWorld.inbound(personaId, enrichedBatch, latestCfg.personasDir, {
        runtime, globalCfg: latestCfg, mediaScratchpad, perception, responses,
        inboundStage: stage=>inputBatcher.note(batch,stage),
      });
    });
  }

  function enqueue(req: EmaWorldCompanionDispatchRequest, replyTo?: string) {
    const resolved = resolveTargetPersona(req.worldId, req.channelId, req.preferredPersonaId);
    if (!resolved) return null;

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
      ...(replyTo !== undefined ? { replyTo } : {}),
      ...(req.attachments && req.attachments.length > 0 ? { attachments: req.attachments } : {}),
      metadata: {
        ...(req.metadata ?? {}),
        targetPersona: resolved.personaId,
      },
    };
    // A replay or duplicate is not a new interruption.
    if (inputBatcher.push(worldInput)) deferManager.cancel(req.channelId, req.worldId);
    return resolved.personaId;
  }

  const dispatchToCompanion = async (
    req: EmaWorldCompanionDispatchRequest,
  ): Promise<EmaWorldCompanionDispatchResult | null> => {
    const personaId = enqueue(req);
    return personaId ? { personaId, replyText: "", handledByAgent: true } : null;
  };

  const enrichPendingMessage = async (
    req: EmaWorldMediaEnrichRequest,
  ): Promise<{ updatedInPlace: boolean } | null> => {
    if (signal.aborted) return null;
    const source = { world: req.worldId, partId: req.channelId, id: req.messageId };
    if (inputBatcher.attachToPending(source, [req.attachment])) {
      return { updatedInPlace: true };
    }
    const personaId = enqueue({
      ...req,
      messageId: `${req.messageId}:media:${Date.now().toString(36)}`,
      senderName: req.senderName || "observer",
      content: `[补充表情原图: ${req.summary}]`,
      attachments: [req.attachment],
      metadata: { lateMediaEnrichFor: req.messageId },
    }, req.messageId);
    return personaId ? { updatedInPlace: false } : null;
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
    const preferred = world === "qqbot" ? undefined : inputBatcher.latestRecipient(world, channelId);
    const resolved = resolveTargetPersona(world, channelId, preferred);
    if (!resolved) {
      return { allow: false, reason: "no_bound_persona" };
    }
    const delivery = deliveryFor(resolved, world, channelId);
    if (!delivery) return { allow: false, reason: "delivery_store_unavailable" };
    const { store, route, settings } = delivery;
    const gate = evaluateProactiveOutbound(store, route, settings);
    if (!gate.allow) {
      return {
        allow: false,
        reason: `quiet_policy_blocked:${gate.reason}`,
        ...(gate.nextAllowedAtMs !== undefined ? { nextAllowedAtMs: gate.nextAllowedAtMs } : {}),
      };
    }
    return {
      allow: true,
      reason: gate.reason,
      recordDeliveryAfterSend: (adapterMessageId) => {
        store.commitProactiveDelivery({
          ...route,
          messagePreview: (req.messagePreview ?? "").slice(0, 160),
          adapterMessageId,
          nowMs: Date.now(),
        });
      },
    };
  };

  const start = () => {
    if (signal.aborted) return;
    // World can persist mail during boot. Only claim it once actor tools are ready.
    inputBatcher.onBatch(consume);
    void inputBatcher.flush().catch(() => {});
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
      drain(microDreamCoordinators, worker => worker.dispose());
      drain(deliveryStores, store => store.dispose());
      drain(personalMemoStores, entry => entry.store.dispose());
    }
  };

  return {
    perceptionFor(id: string) {
      return {
        observe: contextSink(id, resolveTargetPersona, emaConfig.personasDir, perception, actors),
        ...responses.bind(id),
      };
    },
    inputBatcher,
    deferManager,
    microDreamCoordinators,
    deliveryStores,
    personalMemoStores,
    loadLatestConfig,
    getOrCreatePersonalMemoStore,
    getDeliveryStore,
    getOrCreateMicroDreamCoordinator,
    dispatchToCompanion,
    enrichPendingMessage,
    checkProactiveOutboundBrake,
    start,
    dispose,
  } as const;
}
