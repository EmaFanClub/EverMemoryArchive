import { conversationCue } from "./inbox-receipts.js";
import { contactTurn, type encounter } from "./shared-turn.js";
import { runForeground } from "./actor-runner.js";
import type { ReadingPlan } from "./reading-plan.js";
import { resolveActorContext, type ActorContext, type ActorOptions } from "./actor-context.js";
export { computeAgentsStylePrefixHash } from "./actor-context.js";
import * as path from "node:path";
import {
  EmaConversationFlowTracker,
  worldSpeaker,
  type DiscoveryCard,
  isDiscoveryWindow,
  receivePlaceGuidance,
  dialogueForRoute,
  EmaMediaScratchpad,
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
  type ContextTurn,
  type EmaInput,
  postWorldMessages, type WorldPost,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, getPersonasDir } from "../shared.js";
import { readingChoices } from "./media-choices.js";
import { noteTurn, type TurnMeta } from "./trajectory-store.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  enqueueCompanionTurn, appendWorldPosts, chatStore, type PersonaChatMessage,
  type PersonaChatSession, type ReceiptLookup,
} from "./chat-session.js";

export const sharedConversationFlowTracker = new EmaConversationFlowTracker();

// Re-export canonical World-Agent turn & idle-wakeup prompt builders from `@prism-shadow/EverMemoryArchive`
// so live `use-ema` runtime and the EMA behavioral test harness always share one source of truth.
export { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt, buildWorldIdleWakeupPrompt };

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
type InboundStage = (stage:"submitted"|"returned"|"posted"|"uncertain"|"phone")=>void;

/** Defer, idle and arrivals differ in what was observed, not how a turn
 * runs or what counts as speech. Only a matching World receipt can speak. */
async function worldTurn(ctx: ActorContext, meta: Observation, turn: {
  prompt: string;
  shared?: ReturnType<typeof encounter.remote>;
  batch?: readonly EmaInput[];
  original?: readonly EmaInput[];
  discoveries?: readonly DiscoveryCard[];
  recent?: string;
  images?: string[];
  context?: ContextTurn;
  inboundStage?: InboundStage;
  post: "reply" | "proactive" | false;
}, posts: WorldPost[] = []) {
  const { world, channel } = meta;
  const started = Date.now();
  let store: ReturnType<typeof chatStore> | undefined;
  let turnResult: Awaited<ReturnType<typeof runForeground>> | undefined;
  const request = !meta.preview && turn.post && ctx.actions?.requestWorld;
  function append(chat: PersonaChatSession, confirmed: ReceiptLookup) {
    turn.batch?.forEach((item, i) => chat.messages.push(receivedMessage(item, started, i)));
    if (posts.length) appendWorldPosts(chat, confirmed, posts);
  }
  try {
    store = chatStore(ctx.directory);
    turnResult = await runForeground(ctx, {
      audience:{world,channel}, prompt:turn.prompt, batch: turn.original,
      choices: [
        ...(turn.shared?.choices ?? []),
        ...readingChoices(ctx.safeId, turn.discoveries ?? [], turn.recent, ctx.actions?.requestWorld),
      ],
      reply:request ? async (messages, check) => {
        let handedOff = false;
        const { pendingInbound, remainingMessages, ...receipt } = await postWorldMessages((path, init) => {
          check();
          const response = request(path, init);
          if (init.method === "POST") handedOff = true;
          return response;
        }, { world, channel, messages, proactive:turn.post === "proactive" || undefined }, post => {
          const sentAtMs = Date.now();
          posts.push({ ...post, sentAtMs });
          if (posts.length === 1) {
            turn.inboundStage?.("posted");
            sharedConversationFlowTracker.recordCompanionTurn({ world, channelId: channel, nowMs: sentAtMs });
          }
        });
        // A lost first receipt is not permission to repeat a possible send.
        if (handedOff && receipt.uncertain && !posts.length) turn.inboundStage?.("uncertain");
        return receipt;
      } : undefined,
      transient: turn.batch?.some(item => item.attachments?.some(a => a.localPath || a.fileDataBase64 || a.transcript)),
    }, {
      images:turn.images,
      onSubmitted() { turn.context?.submitted(); turn.inboundStage?.("submitted"); },
    }, store);
    turn.inboundStage?.("returned");
  } catch (error) {
    // Preserve ACKs on the original store, without advancing the failed session.
    if (posts.length && store) store.update(ctx.chat, (chat, confirmed) => {
      append(chat, confirmed);
      chat.updatedAt = new Date().toISOString();
      return true;
    });
    throw error;
  } finally {
    turn.context?.settled(!!turnResult);
    if (!meta.preview) noteTurn(ctx.directory, { ...meta, started, ended: Date.now(), failed: !turnResult,
      posted: posts.length }, turnResult?.res.toolCalls);
  }
  const { res: { sessionId = "", toolCallsCount = 0, metrics }, commit } = turnResult;
  turn.shared?.finish(posts);
  const log = commit(append);
  const replyText = posts.map(p => p.text).join("\n");
  return { metrics, reply: { actorSessionId: log.actorSession!.id, sessionId, replyText, toolCallsCount } };
}

function dispatchResult(personaId: string, reply = { actorSessionId: "", sessionId: "", replyText: "", toolCallsCount: 0 }) {
  return { personaId, ...reply, handledByAgent: true as const };
}

interface CompanionSessionDispatchOptions extends ActorOptions {
  pendingSelfSchedules?: ReadonlyArray<{id:string; kind:string; fireAtMs:number; note:string}>;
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
  options?: CompanionSessionDispatchOptions,
) {
  const ctx = await resolveActorContext(personaId, personasDir, options);
  const nowMs = Date.now();
  const prompt = buildWorldDeferElapsedPrompt(
    { ...event, ...dialogueForRoute(options?.globalCfg, ctx.safeId, event.world, event.channelId) },
    nowMs);

  const shared = ctx.encounter?.remote(contactTurn(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    event.world,event.channelId,nowMs,[],false,options?.runtime?.actors));
  const { reply } = await worldTurn(ctx, {
    world: event.world, channel: event.channelId, kind: "defer",
    received: 0, shown: 0, preview: false,
  }, {
    shared, prompt: prompt + (shared?.hint ?? ""), post: "reply",
  });

  return dispatchResult(ctx.safeId, reply);
}

/**
 * Dispatches an autonomous `<Event type="idle_wakeup">` turn directly into the companion's
 * persistent `actor.session`, upholding the Single-Actor Execution Invariant.
 */
async function idle(
  personaId: string,
  event: IdleWakeupActorSessionInput & { interestsTopics?: ReadonlyArray<string> },
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions & { reading?: ReadingPlan },
  posts: WorldPost[] = [],
): Promise<IdleWakeupActorSessionOutcome & { sessionId: string; actorSessionId: string; replyText: string }> {
  const ctx = await resolveActorContext(personaId, personasDir, options);

  const nowMs = Date.now();
  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, event.targetWorld, event.targetChannelId);
  const drawer = route.stickerDrawer && route.dialogue === "native" && !event.preview;
  // Resolve once after host awaits. An edit while advisers were working must
  // neither expose old choices nor consume their reading trail.
  const browsing = route.dialogue === "native" && route.initiative === "outgoing" && isDiscoveryWindow(event);
  const sample = drawer && browsing ? event.sample : undefined;
  const discoveries = options?.reading
    ? (browsing && route.publicShelf
       ? options.reading.take(ctx.directory, event, ctx.origin) : [])
    : event.discoveries;
  const prompt = buildWorldIdleWakeupPrompt({ ...event, ...route, discoveries }, nowMs);

  const shared = ctx.encounter?.remote(contactTurn(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    event.targetWorld,event.targetChannelId,nowMs,[],!!event.preview,options?.runtime?.actors));
  const { metrics, reply } = await worldTurn(ctx, {
    world: event.targetWorld, channel: event.targetChannelId, kind: event.dueSelfSchedule?.kind ?? "idle",
    received: 0, shown: discoveries?.length ?? 0, preview: !!event.preview,
    reaction: Boolean(sample),
    wakeId: event.dueSelfSchedule ? `wakeup_${event.dueSelfSchedule.id}_${event.nowMs}` : `wakeup_${event.nowMs}`,
  }, {
    shared, prompt: prompt + (shared?.hint ?? ""), post: event.canPostProactive === true ? "proactive" : false,
    discoveries: browsing && route.publicShelf ? discoveries : undefined,
    images: sample ? [sample.image] : undefined,
  }, posts);

  const cleanSummary = reply.replyText
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

  recordSessionBudgetSpend({
    personaId: ctx.safeId,
    personasDir,
    track: "leisure",
    category: "world_proactive",
    world: event.targetWorld || "qqbot",
    provider: ctx.provider,
    model: ctx.modelId,
    metrics,
    summary: posts.length
      ? `自主活动并冒泡：${cleanSummary.slice(0, 60)}`
      : "自主巡检活动（静默）：无主动发言",
    trigger: "idle_wakeup",
  });

  return {
    ...reply,
    acted: reply.toolCallsCount > 0 || posts.length > 0,
    ...delivery(posts),
    summary: cleanSummary,
  };
}

function delivery(posts: WorldPost[]) {
  const first = posts[0];
  return {
    adapterMessageId: first?.messageId,
    sentAtMs: first?.sentAtMs,
    messagePreview: posts.map(p => p.text).join(" ").slice(0, 160),
  };
}

/**
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * Only the bound post tool can speak to the current route. A final answer stays private.
 */
async function inbound(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions & {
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
    pendingSelfSchedules: options?.pendingSelfSchedules,
  });

  const contact = options?.responses?.begin(ctx.safeId, batch, () => options?.inboundStage?.("phone"));
  const { metrics, reply } = await worldTurn(ctx, {
    world: primaryWorld, channel: primaryChannel, kind: "chat",
    received: normalizedBatch.length, shown: 0, preview: false,
  }, {
    shared, prompt: prompt + cue + (shared?.hint ?? "") + (contact?.hint ?? ""),
    post: contact?.canReply === false ? false : "reply",
    batch: normalizedBatch, original: batch, images: inlineImageUrls, recent: shared?.lookup?.id,
    context, inboundStage: options?.inboundStage,
  }).finally(() => { contact?.close(); shared?.lookup?.close(); });

  recordSessionBudgetSpend({
    personaId: ctx.safeId,
    personasDir,
    track: "essential",
    category: "chat_reply",
    world: primaryWorld,
    provider: ctx.provider,
    model: ctx.modelId,
    metrics,
    summary: `处理 ${primaryWorld} 来信 (${batch.length} 条)`,
    trigger: "user_request",
  });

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
export const dispatchWorldIdleWakeupToAgentSession = queued(idle);

export const claimedWorld = {
  inbound, defer,
  // The activity tick owns delivery accounting, even if the Actor stream failed.
  async idle(...[id, event, dir, options]: Parameters<typeof dispatchWorldIdleWakeupToAgentSession>):
    Promise<IdleWakeupActorSessionOutcome & { sessionId?: string; actorSessionId?: string }> {
    const posts: WorldPost[] = [];
    try {
      return await idle(id, event, dir, options, posts);
    } catch (error) {
      if (!posts.length) throw error;
      return { ...delivery(posts), acted: true, error: error instanceof Error ? error.message : String(error) };
    }
  },
};
