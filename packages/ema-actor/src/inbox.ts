import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import type { ProactiveOutboundBrake } from "@prism-shadow/ema-world/world-http.js";
import type { Actors, LocalWorld, WorldContact } from "./host.js";
import path from "node:path";
import { existsSync } from "node:fs";
import { contextSink, createInbox, responseAccess } from "./receipts.js";
import type { World } from "@prism-shadow/ema-action";
import {
  EmaActivityStore, deliveryRoute, evaluateProactiveOutbound,
} from "@prism-shadow/ema-action/delivery-store.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { EmaChannelDeferManager, type ChannelDeferEntry } from "@prism-shadow/ema-cognition/channel-defer.js";
import type { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { configReader, loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { activitySettings } from "@prism-shadow/ema-penguin/activities.js";
import { listPersonaIds, personaExists } from "@prism-shadow/ema-persona/store.js";
import { claimedWorld } from "./world-dispatch.js";
import { enqueueCompanionTurn } from "./chat.js";
import { worldBindingCandidates } from "@prism-shadow/ema-world/settings.js";
import type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest,
} from "@prism-shadow/ema-world/world-ipc.js";

interface InboxOptions {
  actors?: Actors;
  dataRoot: string;
  emaConfig: EmaGlobalConfig;
  worldClient?: Pick<WorldClient<LocalWorld>, "enrich" | "local"> & Partial<Pick<WorldClient<LocalWorld>, "action">>;
  mediaScratchpad: EmaMediaScratchpad;
}

export type Inbox = ReturnType<typeof openInbox>;

/** Route accepted inputs through the actor's own foreground queue. */
export function openInbox({ dataRoot, emaConfig, worldClient, mediaScratchpad, actors }: InboxOptions) {
  const { personasDir } = emaConfig;
  const loadLatestConfig = configReader(emaConfig);
  const runtime = { dataRoot, actors };
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const perception = new ContextPerception();
  const responses = responseAccess(resolveTargetPersona, personasDir, actors);
  const receipts = createInbox(personasDir, actors);
  const inputBatcher = new SimpleEmaInputBatcher({
    dbPath: path.join(emaConfig.world.dataDir, "input-batcher.sqlite"),
    debounceMs: 1200,
    maxWaitMs: 3000,
    deferredAck: true,
    attention: receipts,
  });

  const deliveryStores = new Map<string, EmaActivityStore>();
  const activityFile = (id: string, cfg: EmaGlobalConfig) => path.join(cfg.personasDir, id, "activities.sqlite");
  const getDeliveryStore = (personaId: string, latestCfg: EmaGlobalConfig): EmaActivityStore | null => {
    if (signal.aborted || latestCfg.personasDir !== personasDir ||
        !personaExists(personaId, latestCfg.personasDir)) return null;
    const existing = deliveryStores.get(personaId);
    if (existing) return existing;
    try {
      const store = new EmaActivityStore(activityFile(personaId, latestCfg));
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

  type Target = { personaId: string; latestCfg: EmaGlobalConfig; contact?: WorldContact };
  function resolveTargetPersona(worldId: string, channelId: string, preferredPersonaId?: string): Target | null {
    if (signal.aborted) return null;
    const latestCfg = loadLatestConfig();
    const validIds = listPersonaIds(latestCfg.personasDir);
    // A contact provider knows the intended peer. A stale or deleted override
    // must not cause an incoming conversation to fall through to a different actor.
    const contact = worldClient?.local?.(worldId)?.contact;
    const override = contact ? contact.recipient(latestCfg, channelId) : preferredPersonaId;
    for (const id of worldBindingCandidates(latestCfg, worldId, override)) {
      const personaId = contact ? id.trim() : id;
      if (contact && preferredPersonaId?.trim() && preferredPersonaId.trim() !== personaId) return null;
      if (validIds.includes(personaId)) return { personaId, latestCfg, contact };
      if (contact) return null;
    }
    return null;
  }

  function deliveryFor({ personaId, latestCfg }: Target, world: string, channelId: string) {
    const store = getDeliveryStore(personaId, latestCfg);
    if (!store) return;
    const settings = activitySettings(latestCfg.activities?.personas?.[personaId]);
    return { store, settings, route: deliveryRoute(world, channelId, settings.pinnedRoute) };
  }

  // A preferred recipient is a routing hint, not a grant. Check again at handoff.
  function actionFor({ personaId, latestCfg, contact }: Target, world: string, channel: string): World | undefined {
    const act = worldClient?.action?.(world, personaId);
    const bound = (cfg: EmaGlobalConfig) => {
      const ids = worldBindingCandidates(cfg, world, contact?.recipient(cfg, channel));
      return !signal.aborted && cfg.personasDir === personasDir && ids.length > 0 &&
        ids.every(id => id === personaId) && personaExists(personaId, cfg.personasDir);
    };
    if (!act || !bound(latestCfg)) return;
    return (action, args, check) => {
      if (Object.keys(args).length || !bound(loadEmaGlobalConfig(emaConfig.configPath)))
        return { stage: "rejected", reason: "unavailable" };
      check();
      return act(action);
    };
  }

  // Expired timers are no longer tracked by the defer manager or the batch drain.
  const activeDefers = new Set<Promise<void>>();
  const deferManager = new EmaChannelDeferManager({
    peekPending: (partId, world) => inputBatcher.peekPending({ partId, world }),
    async onExpire(entry) {
      const turn = wake(entry);
      activeDefers.add(turn);
      try { await turn; } finally { activeDefers.delete(turn); }
    },
  });

  function consume(batch: readonly EmaInput[]) {
    if (!batch.length) return;
    const { world, partId: channelId, metadata } = batch[0];
    const preferred = metadata?.targetPersona;
    return wake({ world, channelId, batch, personaId: typeof preferred === "string" ? preferred : undefined });
  }

  // Claim the actor once, before enrichment. Unloading cancels waiters, not late ACKs.
  async function wake(event: ChannelDeferEntry | {
    world: string; channelId: string; personaId?: string; batch: readonly EmaInput[];
  }) {
    const { world, channelId: channel } = event;
    const batch = "batch" in event ? event.batch : undefined;
    const preferred = event.personaId ?? (batch ? undefined : inputBatcher.latestRecipient(world, channel));
    const original = batch && inputBatcher.recipient(batch);
    const queued = resolveTargetPersona(world, channel, preferred);
    if (!queued || original && (queued.personaId !== original || queued.latestCfg.personasDir !== personasDir)) {
      if (batch) inputBatcher.note(batch, original ? "changed" : "unrouted");
      return;
    }

    const { personaId, latestCfg } = queued;
    const dir = latestCfg.personasDir;
    await enqueueCompanionTurn(personaId, async () => {
      let enriched: readonly EmaInput[] | undefined;
      if (batch) {
        inputBatcher.note(batch, "session");
        if (worldClient) {
          try { enriched = await worldClient.enrich(world, batch); }
          catch { /* Missing attachments must not drop the original message. */ }
          signal.throwIfAborted();
        }
      } else if (inputBatcher.hasUnanswered(world, channel)) return;

      const current = queued.contact ? resolveTargetPersona(world, channel, personaId) : queued;
      if (!current || current.contact !== queued.contact || current.latestCfg.personasDir !== dir) {
        if (batch) inputBatcher.note(batch, "changed");
        return;
      }
      // The watermark belongs to the original message, never an attachment or a timer.
      if (batch) try {
        const delivery = deliveryFor(current, world, channel);
        const at = batch[batch.length - 1].timestamp;
        delivery?.store.recordUserInbound({ ...delivery.route, nowMs: Number.isFinite(at) ? at : Date.now() });
      } catch (err) {
        console.warn("[UseEmaPlugin] Non-fatal activity inbound watermark error:", err instanceof Error ? err.message : String(err));
      }

      const options = { runtime, globalCfg: current.latestCfg };
      const run = original === personaId && actionFor(current, world, channel);
      const result = "batch" in event
        ? await claimedWorld.inbound(personaId, enriched ?? event.batch, dir, {
            ...options, mediaScratchpad, perception, responses,
            inboundStage: stage => inputBatcher.note(event.batch, stage),
            actions: run ? { world, channel, run } : undefined,
          })
        : await claimedWorld.defer(personaId, {
            world, channelId: channel, waitedSeconds: event.seconds, reason: event.reason,
          }, dir, options);
      if (!signal.aborted && result.actorSessionId) {
        actors?.dream?.(personaId, latestCfg)?.notifyBatchProcessed(result.actorSessionId);
      }
    }, dir, signal);
  }

  async function dispatchToCompanion(
    req: EmaWorldCompanionDispatchRequest,
  ): Promise<EmaWorldCompanionDispatchResult | null> {
    const { worldId: world, channelId: partId, attachments } = req;
    const resolved = resolveTargetPersona(world, partId, req.preferredPersonaId);
    if (!resolved) return null;

    const worldInput: EmaInput = {
      id: req.messageId || `msg_${world}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      world, partId,
      // A nickname is presentation, not evidence of who spoke next.
      sender: { id: req.senderId ?? "", name: req.senderName },
      content: req.content,
      timestamp: req.timestamp ?? Date.now(),
      ...(attachments?.length ? { attachments } : {}),
      metadata: { ...req.metadata, targetPersona: resolved.personaId },
    };
    // A replay or duplicate is not a new interruption.
    if (inputBatcher.push(worldInput, receipts.classify(worldInput, resolved)))
      deferManager.cancel(partId, world);
    return { personaId: resolved.personaId, replyText: "", handledByAgent: true };
  }

  // The World retains the original attachment even if this batch has already left.
  async function enrichPendingMessage(req: EmaWorldMediaEnrichRequest) {
    if (signal.aborted) return null;
    const source = { world: req.worldId, partId: req.channelId, id: req.messageId };
    return { updatedInPlace: inputBatcher.attachToPending(source, [req.attachment]) };
  }

  const checkProactiveOutboundBrake: ProactiveOutboundBrake = req => {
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
      if (current || activeDefers.size) await Promise.race([
        Promise.allSettled([current, ...activeDefers]),
        new Promise<void>(resolve => { timer = setTimeout(resolve, 5000); }),
      ]);
    } finally {
      clearTimeout(timer);
      inputBatcher.dispose();
      for (const store of deliveryStores.values()) {
        try { store.dispose(); } catch { /* still release the other actors */ }
      }
      deliveryStores.clear();
    }
  };

  return {
    perceptionFor(id: string) {
      return {
        observe: contextSink(id, resolveTargetPersona, personasDir, perception, actors),
        ...responses.bind(id),
      };
    },
    inputBatcher,
    deferManager,
    cancelSelfSchedule(personaId: string, cfg: EmaGlobalConfig, scheduleId: string) {
      return existsSync(activityFile(personaId, cfg)) && getDeliveryStore(personaId, cfg)?.cancelSelfSchedule(scheduleId);
    },
    dispatchToCompanion,
    enrichPendingMessage,
    checkProactiveOutboundBrake,
    start,
    dispose,
  } as const;
}
