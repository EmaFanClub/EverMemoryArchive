import type { WorldClient } from "../world-client.js";
import path from "node:path";
import { contextSink, createInbox, responseAccess } from "./inbox-receipts.js";
import {
  EmaActivityStore, deliveryRoute, evaluateProactiveOutbound,
} from "@prism-shadow/ema-action/delivery-store.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { EmaChannelDeferManager } from "@prism-shadow/ema-cognition/channel-defer.js";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { EmaMicroDreamCoordinator } from "@prism-shadow/ema-persona/dreaming/micro-dream.js";
import { activitySettings } from "./companion-lifecycle.js";
import { archiveFor, unmountedMemory } from "./session-memory.js";
import { listPersonaIds, personaExists } from "./persona-store.js";
import { claimedWorld } from "./world-dispatch.js";
import { enqueueCompanionTurn } from "./chat-session.js";
import { worldBindingCandidates } from "./world-binding.js";
import type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest,
} from "../world-contract.js";

export interface CompanionRuntimeDeps {
  actors?: import("./actor-host.js").Actors;
  dataRoot: string;
  emaConfig: EmaGlobalConfig;
  worldClient?: Pick<WorldClient, "enrich" | "local"> & Partial<Pick<WorldClient, "action">>;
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

  const loadLatestConfig = (): EmaGlobalConfig => {
    try {
      return loadEmaGlobalConfig(emaConfig.configPath);
    } catch {
      return emaConfig;
    }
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

  type Target = { personaId: string; latestCfg: EmaGlobalConfig; contact?: import("../world-contract.js").WorldContact };
  function resolveTargetPersona(worldId: string, channelId: string, preferredPersonaId?: string): Target | null {
    if (signal.aborted) return null;
    const latestCfg = loadLatestConfig();
    const validIds = listPersonaIds(latestCfg.personasDir);
    // A contact provider knows the intended peer. A stale or deleted override
    // must not cause an incoming conversation to fall through to a different actor.
    const contact = worldClient?.local?.(worldId)?.contact;
    const override = contact ? contact.recipient(latestCfg, channelId) : preferredPersonaId;
    for (const id of worldBindingCandidates(latestCfg, worldId, override, worldClient)) {
      const personaId = contact ? id.trim() : id;
      if (contact && preferredPersonaId?.trim() && preferredPersonaId.trim() !== personaId) return null;
      if (validIds.includes(personaId)) return { personaId, latestCfg, contact };
      if (contact) return null;
    }
    return null;
  }

  function currentTarget(queued: Target, world: string, channelId: string): Target | null {
    if (!queued.contact) return queued;
    const current = resolveTargetPersona(world, channelId, queued.personaId);
    return current?.contact === queued.contact && current?.latestCfg.personasDir === queued.latestCfg.personasDir ? current : null;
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

      // A reply and an action share one inbox claim. Neither may re-enable
      // replay after the other crossed the process boundary.
      let committed = false;
      function inboundStage(stage: Parameters<typeof inputBatcher.note>[1]) {
        if (committed && (stage === "handoff" || stage === "refused")) return;
        inputBatcher.note(batch, stage);
        if (stage === "posted" || stage === "uncertain") committed = true;
      }
      const { world, partId: channel } = first;
      const act = worldClient?.action?.(world, personaId);
      const bound = (cfg: EmaGlobalConfig) => {
        // A sender's preferredPersonaId is a routing hint, not a grant.
        const ids = worldBindingCandidates(cfg, world, current.contact?.recipient(cfg, channel), worldClient);
        return !signal.aborted && cfg.personasDir === emaConfig.personasDir && ids.length > 0 &&
          ids.every(id => id === personaId) && personaExists(personaId, cfg.personasDir);
      };
      return claimedWorld.inbound(personaId, enrichedBatch, latestCfg.personasDir, {
        runtime, globalCfg: latestCfg, mediaScratchpad, perception, responses, inboundStage,
        actions: act && original === personaId && bound(latestCfg) ? {
          world, channel,
          async run(action, args, check) {
            if (Object.keys(args).length || !bound(loadEmaGlobalConfig(emaConfig.configPath)))
              return { stage: "rejected", reason: "unavailable" };
            check();
            if (action === undefined || committed) return act(action);
            inboundStage("handoff");
            committed = true;
            const receipt = await act(action);
            // Only rejection before provider.start proves no effect was attempted.
            if (receipt && "stage" in receipt && receipt.stage === "rejected") {
              inputBatcher.note(batch, "refused");
              committed = false;
            }
            return receipt;
          },
        } : undefined,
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
    const preferred = worldClient?.local?.(world)?.contact ? undefined : inputBatcher.latestRecipient(world, channelId);
    const resolved = resolveTargetPersona(world, channelId, preferred);
    if (!resolved) {
      return { allow: false, reason: "no_bound_persona" };
    }
    const delivery = deliveryFor(resolved, world, channelId);
    if (!delivery) return { allow: false, reason: "delivery_store_unavailable" };
    const { store, route, settings } = delivery;
    const nowMs = Date.now();
    const gate = evaluateProactiveOutbound(store, route, settings, {
      nowMs, ...getLocalTimeParts(nowMs, settings.policy.timeZone),
    });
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

  const dispose = async () => {
    lifetime.abort();
    deferManager.dispose();
    let timer: NodeJS.Timeout | undefined;
    try {
      // Drain the current receipt while the World child is still available.
      const current = inputBatcher.stop();
      if (current) await Promise.race([current, new Promise<void>(resolve => {
        timer = setTimeout(resolve, 5000);
      })]);
    } finally {
      clearTimeout(timer);
      inputBatcher.dispose();
      for (const pool of [microDreamCoordinators, deliveryStores]) {
        for (const worker of pool.values()) {
          try { worker.dispose(); } catch { /* still release the other actors */ }
        }
        pool.clear();
      }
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
    loadLatestConfig,
    getDeliveryStore,
    getOrCreateMicroDreamCoordinator,
    dispatchToCompanion,
    enrichPendingMessage,
    checkProactiveOutboundBrake,
    start,
    dispose,
  } as const;
}
