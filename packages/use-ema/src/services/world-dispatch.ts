import { conversationCue } from "./inbox-receipts.js";
import { contactTurn, type encounter } from "./shared-turn.js";
import { runForeground } from "./actor-runner.js";
import { resolveActorContext, type ActorContext, type ActorOptions } from "./actor-context.js";
export { computeAgentsStylePrefixHash } from "./actor-context.js";
import * as path from "node:path";
import {
  EmaConversationFlowTracker,
  worldSpeaker,
  receivePlaceGuidance,
  dialogueForRoute,
  EmaMediaScratchpad,
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  type ContextTurn,
  type EmaInput,
  postWorldMessages,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, getPersonasDir } from "../shared.js";
import { readingChoices } from "./media-choices.js";
import { openReading } from "./reading-plan.js";
import { noteTurn, type TurnMeta } from "./trajectory-store.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  enqueueCompanionTurn, recordWorldPost, chatStore, type PersonaChatMessage,
  type PersonaChatSession,
} from "./chat-session.js";

export const sharedConversationFlowTracker = new EmaConversationFlowTracker();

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
  pages?: ReturnType<typeof openReading>;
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
  function incoming(chat: PersonaChatSession) {
    turn.batch?.forEach((item, i) => chat.messages.push(receivedMessage(item, started, i)));
  }
  let posted = 0, replyText = "", presented = false, uncertain = false;
  let deliveryError: unknown;
  let turnResult: Awaited<ReturnType<typeof runForeground>> | undefined;
  try {
    const store = chatStore(ctx.directory);
    turnResult = await runForeground(ctx, {
      audience:{world,channel}, prompt:turn.prompt, batch: turn.original,
      choices: [
        ...(turn.shared?.choices ?? []),
        ...readingChoices(ctx.safeId, turn.pages?.cards ?? [], turn.shared?.lookup?.id, ctx.actions?.requestWorld),
      ],
      reply:request ? async (messages, check) => {
        let handedOff: boolean | undefined;
        const { pendingInbound, remainingMessages, ...receipt } = await postWorldMessages((path, init) => {
          check();
          if (deliveryError) return Promise.resolve({ ok: false, blocked: true });
          if (init.method !== "POST" || posted || uncertain) return request(path, init);
          // Give up automatic replay before the first possible external effect.
          try { turn.inboundStage?.("handoff"); }
          catch (error) { deliveryError = error; throw error; }
          handedOff = false;
          const response = request(path, init);
          handedOff = true;
          return response;
        }, { world, channel, messages }, post => {
          const sentAtMs = Date.now();
          if (!posted) {
            turn.inboundStage?.("posted");
            sharedConversationFlowTracker.recordCompanionTurn({ world, channelId: channel, nowMs: sentAtMs });
          }
          replyText += (posted ? "\n" : "") + post.text;
          posted++;
          // An archive failure must stop further sends, not turn an actual ACK
          // into a tool failure that invites the model to send the bubble again.
          try { recordWorldPost(store, ctx.chat, { ...post, sentAtMs }, posted === 1 ? incoming : undefined); }
          catch (error) { deliveryError = error; }
        });
        if (handedOff !== undefined && !posted) {
          // A synchronous refusal never entered the transport. A lost reply may have.
          uncertain = handedOff && !receipt.blocked;
          try { turn.inboundStage?.(uncertain ? "uncertain" : "refused"); }
          catch (error) { deliveryError = error; }
        }
        return receipt;
      } : undefined,
      transient: turn.batch?.some(item => item.attachments?.some(a => a.localPath || a.fileDataBase64 || a.transcript)),
    }, {
      images:turn.images,
      onSubmitted() { presented = true; turn.context?.submitted(); turn.inboundStage?.("submitted"); },
    }, store);
    recordSessionBudgetSpend({
      personaId: ctx.safeId, personasDir: path.dirname(ctx.directory), instance: ctx.instance ?? "",
      track: "essential", category: "chat_reply", world, provider: ctx.provider, model: ctx.modelId,
      metrics: turnResult.res.metrics, trigger: "user_request",
      summary: turn.batch ? `处理 ${world} 来信 (${turn.batch.length} 条)` : `处理 ${world} 延迟提醒`,
    });
    turn.inboundStage?.("returned");
    if (deliveryError) throw deliveryError;
  } finally {
    turn.pages?.close(presented);
    turn.context?.settled(!!turnResult);
    noteTurn(ctx.directory, { ...meta, started, ended: Date.now(), failed: !turnResult || !!deliveryError,
      posted }, turnResult?.res.toolCalls);
  }
  const { res: { sessionId = "", toolCallsCount = 0 }, commit } = turnResult;
  turn.shared?.finish(posted > 0);
  const log = posted ? commit() : commit(incoming);
  return { actorSessionId: log.actorSession!.id, sessionId, replyText, toolCallsCount };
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
    mediaScratchpad?: EmaMediaScratchpad;
    perception?: import("@prism-shadow/EverMemoryArchive").ContextPerception;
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

  const joinedUserText = effectiveBatch.map((m) => m.content || "").join(" ").trim();
  const flowState = sharedConversationFlowTracker.recordUserTurn({
    world: primaryWorld,
    channelId: primaryChannel,
    text: joinedUserText,
    nowMs,
  });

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
    primaryWorld,primaryChannel,nowMs,batch,false,options?.runtime?.actors,
    route.dialogue === "native" && !placeReceipts.length ? pin : undefined);
  const shared = ctx.encounter?.remote(current);
  const cue=conversationCue(batch,!!current.peer,ctx.protagonistName);
  const context=options?.perception?.turn({actor:ctx.safeId,world:primaryWorld,channel:primaryChannel},!!cue);
  const prompt = buildWorldAgentTurnPrompt(normalizedBatch, nowMs, {
    ...route,
    pairedConversation:!!cue,contextLine:context?.include,
    placeReceipts,
    inlineImagesCount: inlineImageUrls.length,
    flowState,
  });

  const contact = options?.responses?.begin(ctx.safeId, batch, () => options?.inboundStage?.("phone"));
  const reply = await worldTurn(ctx, {
    world: primaryWorld, channel: primaryChannel, kind: "chat",
    received: normalizedBatch.length, shown: 0, preview: false,
  }, {
    pages: shared && current.shelf && pin && ctx.mcpUrl && ctx.actions?.requestWorld
      ? openReading(ctx.directory, pin, primaryWorld, primaryChannel, nowMs) : undefined,
    shared, prompt: prompt + cue + (shared?.hint ?? "") + (contact?.hint ?? ""),
    canReply: contact?.canReply !== false,
    batch: normalizedBatch, original: batch, images: inlineImageUrls,
    context, inboundStage: options?.inboundStage,
  }).finally(() => { contact?.close(); shared?.lookup?.close(); });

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
