import { addressedElsewhere } from "@prism-shadow/ema-cognition/input-batcher.js";
import { sanitizeSingleLineText } from "./persona-store.js";
import { contactTurn, type encounter } from "./shared-turn.js";
import { runActorSession } from "@prism-shadow/ema-actor";
import { actorConnection, resolveActorContext, type ActorContext, type ActorOptions } from "./actor-context.js";
export { computeAgentsStylePrefixHash } from "./actor-context.js";
import * as path from "node:path";
import type { PostTarget, World } from "@prism-shadow/ema-action";
import { worldSpeaker } from "@prism-shadow/ema-cognition/speaker.js";
import { receivePlaceGuidance } from "@prism-shadow/ema-world/reading/index.js";
import { dialogueForRoute } from "@prism-shadow/ema-penguin/activities.js";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt } from "@prism-shadow/ema-cognition/world-turn.js";
import type { ContextTurn } from "@prism-shadow/ema-cognition/context-perception.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { postWorldMessages } from "@prism-shadow/ema-world/world-post.js";
import { assertSafeId, getPersonasDir } from "../shared.js";
import { noteTurn, type TurnMeta } from "./trajectory-store.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  enqueueCompanionTurn, recordWorldPost, chatStore, type PersonaChatMessage,
} from "./chat-session.js";

export { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt };

/** Keep the original message identity and source for both local and platform input. */
export function receivedMessage(item: EmaInput, now: number, index = 0): PersonaChatMessage {
  const labels = (item.attachments ?? []).map(att => att.kind === "sticker"
    ? (item.content ? "" : "[表情]") : att.kind === "image" ? "[图片]" : `[${att.kind}]`);
  return {
    id: item.id || `msg_u_${now}_${index}`,
    role: "user", speaker: "player",
    text: [item.content, ...labels].filter(Boolean).join(" ").trim() || "[附件]",
    at: new Date(item.timestamp || now).toISOString(),
    world: item.world, channel: item.partId,
    senderId: item.sender.id, senderName: item.sender.name,
  };
}

type Observation = Omit<TurnMeta, "started" | "ended" | "failed" | "posted">;
type InboundStage = (stage:"submitted"|"returned"|"handoff"|"refused"|"posted"|"uncertain"|"phone")=>void;

/** Defer and arrivals differ in what was observed, not how a turn
 * runs or what counts as speech. Only a matching World receipt can speak. */
async function worldTurn(ctx: ActorContext, meta: Observation, turn: {
  prompt: string;
  shared?: ReturnType<typeof encounter.remote>;
  action?: World;
  discover?: boolean;
  batch?: readonly EmaInput[];
  original?: readonly EmaInput[];
  images?: string[];
  context?: ContextTurn;
  inboundStage?: InboundStage;
  canReply: boolean;
}) {
  const { world, channel } = meta;
  const started = Date.now();
  const request = turn.canReply && ctx.actions?.requestWorld;
  const incoming = () => turn.batch?.map((item, i) => receivedMessage(item, started, i)) ?? [];
  const confirmed: string[] = [];
  const receipts: NonNullable<ReturnType<typeof actorConnection>["turn"]["receipts"]> = { confirmed: [] };
  let outcome: "posted" | "uncertain" | undefined;
  let deliveryError: unknown;
  let completed = false;
  let calls: Parameters<typeof noteTurn>[2];
  try {
    const store = chatStore(ctx.directory);
    const target: PostTarget | undefined = request ? {
      label: "回复当前交谈对象：",
      async post(messages, check) {
        let handedOff: boolean | undefined;
        // One post may yield several ACKs. Other writers can interleave between them.
        let continuation: {postStart:number} | undefined;
        const { pendingInbound, remainingMessages, ...receipt } = await postWorldMessages((path, init) => {
          check();
          if (deliveryError) return Promise.resolve({ ok: false, blocked: true });
          if (init.method !== "POST" || outcome) return request(path, init);
          // Give up automatic replay before the first possible external effect.
          try { turn.inboundStage?.("handoff"); }
          catch (error) { deliveryError = error; throw error; }
          handedOff = false;
          const response = request(path, init);
          handedOff = true;
          return response;
        }, { world, channel, messages }, post => {
          const sentAtMs = Date.now();
          const first = outcome !== "posted";
          outcome = "posted";
          // Neither local write can undo an ACK or make this turn replayable.
          if (first) {
            try { turn.inboundStage?.("posted"); }
            catch (error) { deliveryError = error; }
          }
          try {
            const saved = recordWorldPost(store, ctx.chat, { ...post, sentAtMs },
              continuation ?? (first ? incoming() : []), receipts.anchor);
            if (!saved) return;
            continuation ??= {postStart:saved.start};
            receipts.confirmed.push(...saved.positions);
            if (!saved.fresh) return;
          } catch (error) { deliveryError ??= error; }
          confirmed.push(post.text);
        });
        if (handedOff !== undefined && !outcome) {
          // A synchronous refusal never entered the transport. A lost reply may have.
          if (handedOff && !receipt.blocked) outcome = "uncertain";
          try { turn.inboundStage?.(outcome ?? "refused"); }
          catch (error) { deliveryError = error; }
        }
        return receipt;
      },
    } : undefined;
    const { res, saved } = await runActorSession(ctx.chat, actorConnection(ctx, {
      audience:{world,channel}, prompt:turn.prompt, batch: turn.original, receipts,
      worlds: turn.action ? { [world]: turn.action, ...turn.shared?.worlds } : turn.shared?.worlds,
      discover: turn.discover,
      targets: target && [target],
      transient: turn.batch?.some(item => item.attachments?.some(a => a.localPath || a.fileDataBase64 || a.transcript)),
      images:turn.images,
      onSubmitted() { turn.context?.submitted(); turn.inboundStage?.("submitted"); },
      finish({ metrics, toolCalls }) {
        calls = toolCalls;
        recordSessionBudgetSpend({
          personaId: ctx.safeId, personasDir: path.dirname(ctx.directory), instance: ctx.instance ?? "",
          track: "essential", category: "chat_reply", world, provider: ctx.provider, model: ctx.modelId,
          metrics, trigger: "user_request",
          summary: turn.batch ? `处理 ${world} 来信 (${turn.batch.length} 条)` : `处理 ${world} 延迟提醒`,
        });
        turn.inboundStage?.("returned");
        if (deliveryError) throw deliveryError;
        return outcome === "posted" ? undefined : incoming();
      },
    }, store));
    completed = true;
    turn.shared?.finish(confirmed.length > 0);
    return { actorSessionId: saved.actorSession!.id, sessionId: res.sessionId ?? "",
      replyText: confirmed.join("\n"), toolCallsCount: res.toolCallsCount ?? 0 };
  } finally {
    turn.context?.settled(completed);
    noteTurn(ctx.directory, { ...meta, started, ended: Date.now(), failed: !completed,
      posted: confirmed.length }, calls);
  }
}

function dispatchResult(personaId: string, reply = { actorSessionId: "", sessionId: "", replyText: "", toolCallsCount: 0 }) {
  return { personaId, ...reply, handledByAgent: true as const };
}

/**
 * Dispatches a lightweight `defer_elapsed` wakeup turn into the companion's persistent
 * Penguin Agent Session without adding a synthetic user message to the actor's log.
 */
async function defer(
  personaId: string,
  event: {
    world: string;
    channelId: string;
    waitedSeconds: number;
    reason?: string;
  },
  personasDir = getPersonasDir(),
  options?: ActorOptions,
) {
  const ctx = await resolveActorContext(personaId, personasDir, options);
  const nowMs = Date.now();
  const prompt = buildWorldDeferElapsedPrompt(
    { ...event, ...dialogueForRoute(options?.globalCfg, ctx.safeId, event.world, event.channelId) },
    nowMs);

  const shared = ctx.encounter?.remote(contactTurn(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    event.world,event.channelId,nowMs,[],false,options?.runtime?.actors));
  const reply = await worldTurn(ctx, {
    world: event.world, channel: event.channelId, kind: "defer",
    received: 0, shown: 0, preview: false,
  }, {
    shared, prompt: prompt + (shared?.hint ?? ""), canReply: true,
  });

  return dispatchResult(ctx.safeId, reply);
}

/**
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * Only the bound post tool can speak to the current route. A final answer stays private.
 */
async function inbound(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir = getPersonasDir(),
  options?: ActorOptions & {
    actions?: { world: string; channel: string; run: World };
    mediaScratchpad?: EmaMediaScratchpad;
    perception?: import("@prism-shadow/ema-cognition/context-perception.js").ContextPerception;
    responses?: ReturnType<typeof import("./inbox-receipts.js").responseAccess>;
    inboundStage?: InboundStage;
  },
) {
  const safeId = assertSafeId(personaId, "persona id");
  if (!batch.length) return dispatchResult(safeId);

  const primaryWorld = batch[0]?.world?.trim() || "";
  const primaryChannel = batch[0]?.partId?.trim() || "";
  if (!primaryWorld || !primaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of batch) {
    if (item.world !== primaryWorld || item.partId !== primaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
    }
  }

  const ctx = await resolveActorContext(safeId, personasDir, options);
  const nowMs = Date.now();

  let effectiveBatch: ReadonlyArray<EmaInput> = batch;
  let inlineImageUrls: string[] = [];
  const hasAttachments = batch.some((item) => item.attachments && item.attachments.length > 0);
  if (hasAttachments) {
    let tempScratchpad: EmaMediaScratchpad | null = null;
    const scratchpad =
      options?.mediaScratchpad ??
      (options?.globalCfg?.world?.dataDir
        ? (tempScratchpad = new EmaMediaScratchpad({
            dir: path.join(options.globalCfg.world.dataDir, "media-scratchpad"),
          }))
        : null);
    if (scratchpad) {
      try {
        const prepared = await scratchpad.prepareBatch(batch);
        effectiveBatch = prepared.batch;
        inlineImageUrls = prepared.inlineImages.map((img) => img.imageUrl);
      } finally {
        tempScratchpad?.dispose();
      }
    }
  }

  const normalizedBatch: ReadonlyArray<EmaInput> = effectiveBatch.map((item) => {
    const name = worldSpeaker(item.world, item.partId, item.sender.id, item.sender.name);
    return name === item.sender.name ? item : { ...item, sender: { ...item.sender, name } };
  });

  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, primaryWorld, primaryChannel);
  // Cross-world control is opt-in per sender. Never parse recaps, titles or model output.
  const pin = options?.globalCfg?.activities?.personas[ctx.safeId];
  let placeReceipts: string[] = [];
  if (pin?.publicShelf && pin.placeGuides?.length) {
    try {
      placeReceipts = receivePlaceGuidance(ctx.directory, pin, normalizedBatch);
    } catch {
      placeReceipts = ["去处设置暂不可用，本轮不能确认变更。"];
    }
  }
  const current = contactTurn(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    primaryWorld,primaryChannel,nowMs,batch,false,options?.runtime?.actors);
  const shared = ctx.encounter?.remote(current);
  const pairedConversation = !!current.peer && !batch.some(addressedElsewhere);
  const context=options?.perception?.turn({actor:ctx.safeId,world:primaryWorld,channel:primaryChannel},pairedConversation);
  const prompt = buildWorldAgentTurnPrompt(normalizedBatch, nowMs, {
    ...route,
    pairedConversation, contextLine: context?.include,
    protagonistName: pairedConversation ? sanitizeSingleLineText(ctx.protagonistName ?? "") : undefined,
    placeReceipts,
    inlineImagesCount: inlineImageUrls.length,
  });

  const contact = options?.responses?.begin(ctx.safeId, batch, () => options?.inboundStage?.("phone"));
  const actions = options?.actions;
  const reply = await worldTurn(ctx, {
    world: primaryWorld, channel: primaryChannel, kind: "chat",
    received: normalizedBatch.length, shown: 0, preview: false,
  }, {
    // Enrichment cannot redirect an installed World's grant. A reply window is separate.
    action: current.eligible && actions?.world === primaryWorld && actions.channel === primaryChannel
      ? actions.run : undefined,
    discover: route.publicShelf && current.eligible && !placeReceipts.length,
    shared, prompt: prompt + (shared?.hint ?? "") + (contact?.hint ?? ""),
    canReply: contact?.canReply !== false,
    batch: normalizedBatch, original: batch, images: inlineImageUrls,
    context, inboundStage: options?.inboundStage,
  }).finally(() => contact?.close());

  return dispatchResult(ctx.safeId, reply);
}

// The runtime already owns the turn while it prepares an observation. Only
// direct SDK callers need to claim it here; never enqueue twice.
function queued<E, O, R>(dispatch: (id:string, event:E, dir:string, options?:O) => Promise<R>) {
  return (id:string, event:E, dir=getPersonasDir(), options?:O) =>
    enqueueCompanionTurn(id, () => dispatch(id, event, dir, options), dir);
}
export const dispatchWorldInputToAgentSession = queued(inbound);
export const dispatchWorldDeferElapsedToAgentSession = queued(defer);

export const claimedWorld = { inbound, defer };
