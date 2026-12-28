import { encounter } from "./shared-turn.js";
import { conversationCue } from "./inbox-receipts.js";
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
  type PersistentSessionResponse,
  postWorldMessages, type WorldPost,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, getPersonasDir } from "../shared.js";
import { recallWindow } from "./reading.js";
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
  shared: ReturnType<typeof encounter>;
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
  let turnResult: Awaited<ReturnType<typeof runForeground>> | undefined;
  const request = !meta.preview && turn.post && ctx.actions?.requestWorld;
  function append(chat: PersonaChatSession, confirmed: ReceiptLookup) {
    chat.messages.push(...(turn.batch ?? []).map((item, i) => receivedMessage(item, started, i)));
    appendWorldPosts(chat, confirmed, posts);
  }
  try {
    turnResult = await runForeground(ctx, {
      audience:{world,channel}, prompt:turn.prompt, batch: turn.original,
      choices: [
        ...turn.shared.choices,
        ...readingChoices(ctx.safeId, turn.discoveries ?? [], turn.recent, ctx.actions?.requestWorld),
      ],
      reply:request ? async (messages, check) => {
        let handedOff = false;
        const result = await postWorldMessages((path, init) => {
          check();
          const response = request(path, init);
          if (init.method === "POST") handedOff = true;
          return response;
        }, { world, channel, messages, proactive:turn.post === "proactive" || undefined }, post => {
          posts.push(post);
          if (posts.length === 1) {
            turn.inboundStage?.("posted");
            sharedConversationFlowTracker.recordCompanionTurn({ world, channelId: channel });
          }
        });
        // A lost first receipt is not permission to repeat a possible send.
        if (handedOff && result.uncertain && !posts.length) turn.inboundStage?.("uncertain");
        const { pendingInbound, remainingMessages, ...receipt } = result;
        return receipt;
      } : undefined,
      transient: turn.batch?.some(item => item.attachments?.some(a => a.localPath || a.fileDataBase64 || a.transcript)),
    }, {
      images:turn.images,
      onSubmitted() { turn.context?.submitted(); turn.inboundStage?.("submitted"); },
    });
    turn.inboundStage?.("returned");
  } catch (error) {
    // A lost model stream cannot undo an acknowledged bubble. Preserve the
    // exchange in the same generation, without advancing the failed session.
    if (posts.length) chatStore(ctx.directory).update(ctx.chat, (chat, confirmed) => {
      append(chat, confirmed);
      chat.updatedAt = new Date().toISOString();
      return true;
    });
    throw error;
  } finally {
    turn.context?.settled(!!turnResult);
    const res = turnResult?.res;
    if (!meta.preview) noteTurn(ctx.directory, { ...meta, started, ended: Date.now(), failed: !res,
      posted: posts.length }, res?.toolCalls);
  }
  const { res, commit } = turnResult;
  turn.shared.finish(posts);
  const log = commit(append);
  // Session handles are for the transport. D0 follows the log even after a cold restart.
  return { res: { ...res, text: posts.map(p => p.text).join("\n") }, actorSessionId: log.actorSession!.id };
}

function dispatchResult(personaId: string, res?: Pick<PersistentSessionResponse, "sessionId" | "text" | "toolCallsCount">, actorSessionId = "") {
  return {
    personaId, actorSessionId,
    sessionId: res?.sessionId ?? "",
    replyText: res?.text ?? "",
    toolCallsCount: res?.toolCallsCount ?? 0,
    handledByAgent: true as const,
  };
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

  const shared = encounter(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    event.world,event.channelId,nowMs,[],false,options?.runtime?.actors);
  const { res, actorSessionId } = await worldTurn(ctx, {
    world: event.world, channel: event.channelId, kind: "defer",
    received: 0, shown: 0, preview: false,
  }, {
    shared, prompt: prompt + shared.hint, post: "reply",
  });

  return dispatchResult(ctx.safeId, res, actorSessionId);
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

  const shared = encounter(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    event.targetWorld,event.targetChannelId,nowMs,[],!!event.preview,options?.runtime?.actors);
  const { res, actorSessionId } = await worldTurn(ctx, {
    world: event.targetWorld, channel: event.targetChannelId, kind: event.dueSelfSchedule?.kind ?? "idle",
    received: 0, shown: discoveries?.length ?? 0, preview: !!event.preview,
    reaction: Boolean(sample),
    wakeId: event.dueSelfSchedule ? `wakeup_${event.dueSelfSchedule.id}_${event.nowMs}` : `wakeup_${event.nowMs}`,
  }, {
    shared, prompt: prompt + shared.hint, post: event.canPostProactive === true ? "proactive" : false,
    discoveries: browsing && route.publicShelf ? discoveries : undefined,
    images: sample ? [sample.image] : undefined,
  }, posts);

  const cleanSummary = res.text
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
    metrics: res.metrics,
    summary: posts.length
      ? `自主活动并冒泡：${cleanSummary.slice(0, 60)}`
      : `自主巡检活动（静默）：${cleanSummary.slice(0, 60) || "无主动发言"}`,
    trigger: "idle_wakeup",
  });

  return {
    actorSessionId,
    sessionId: res.sessionId,
    replyText: res.text,
    acted: (res.toolCallsCount ?? 0) > 0 || Boolean(cleanSummary),
    ...delivery(posts),
    summary: cleanSummary,
    toolCallsCount: res.toolCallsCount,
  };
}

function delivery(posts: WorldPost[]) {
  return { adapterMessageId: posts[0]?.messageId, messagePreview: posts.map(p => p.text).join(" ").slice(0, 160) };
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
  const lookup = route.dialogue === "native" && pin && !placeReceipts.length
    ? recallWindow(ctx.directory, pin, primaryWorld, primaryChannel, nowMs) : undefined;
  const shared = encounter(ctx.directory,ctx.projectId,ctx.safeId,options?.globalCfg,
    primaryWorld,primaryChannel,nowMs,batch,false,options?.runtime?.actors);
  const cue=conversationCue(batch,!!shared.hint,ctx.protagonistName);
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
  const { res, actorSessionId } = await worldTurn(ctx, {
    world: primaryWorld, channel: primaryChannel, kind: "chat",
    received: normalizedBatch.length, shown: 0, preview: false,
  }, {
    shared, prompt: prompt + cue + shared.hint + (contact?.hint ?? ""),
    post: contact?.canReply === false ? false : "reply",
    batch: normalizedBatch, original: batch, images: inlineImageUrls, recent: lookup?.id,
    context, inboundStage: options?.inboundStage,
  }).finally(() => { contact?.close(); lookup?.close(); });

  recordSessionBudgetSpend({
    personaId: ctx.safeId,
    personasDir,
    track: "essential",
    category: "chat_reply",
    world: primaryWorld,
    provider: ctx.provider,
    model: ctx.modelId,
    metrics: res.metrics,
    summary: `处理 ${primaryWorld} 来信 (${batch.length} 条)`,
    trigger: "user_request",
  });

  return dispatchResult(ctx.safeId, res, actorSessionId);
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
