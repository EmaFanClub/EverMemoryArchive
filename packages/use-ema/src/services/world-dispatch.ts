import { encounter } from "./shared-turn.js";
import { routePosts, conversationCue } from "./inbox-receipts.js";
import { currentOrigin, presentOrigin, withOrigin } from "./origin-store.js";
import type { ReadingPlan } from "./reading-plan.js";
import { resolveActorContext, type ActorContext, type ActorOptions } from "./actor-context.js";
export { computeAgentsStylePrefixHash } from "./actor-context.js";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  EmaConversationFlowTracker,
  stickerDrawerTags,
  isDiscoveryWindow,
  receivePlaceGuidance,
  dialogueForRoute,
  EmaMediaScratchpad,
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
  escapeXml,
  type EmaInput,
  formatWorldLocalTimeContext,
  type PersistentSessionResponse,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, getPersonasDir } from "../shared.js";
import { recallWindow } from "./reading.js";
import { noteTurn, type TurnMeta } from "./trajectory-store.js";
import { recordSessionBudgetSpend } from "./budget-ledger.js";
import {
  getPersonaChatState, appendConfirmedSpeech, type PersonaChatMessage,
  parseCompanionChatReply,
  writeChatSessionAtomic,
} from "./chat-session.js";

export const sharedConversationFlowTracker = new EmaConversationFlowTracker();

// Re-export canonical World-Agent turn & idle-wakeup prompt builders from `@prism-shadow/EverMemoryArchive`
// so live `use-ema` runtime and the EMA behavioral test harness always share one source of truth.
export { buildWorldAgentTurnPrompt, buildWorldDeferElapsedPrompt, buildWorldIdleWakeupPrompt };

const OPAQUE_HEX_OPENID_RE = /^[0-9a-fA-F]{24,}$/;

function normalizeFriendlySpeakerName(
  rawName: string | undefined,
  rawId: string | undefined,
  protagonistName: string,
): string {
  const trimmed = (rawName || "").trim();
  if (
    !trimmed ||
    OPAQUE_HEX_OPENID_RE.test(trimmed) ||
    (rawId && trimmed === rawId && OPAQUE_HEX_OPENID_RE.test(rawId))
  ) {
    return protagonistName;
  }
  return trimmed;
}

function receivedMessage(item: EmaInput, now: number, index: number): PersonaChatMessage {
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

/** Defer, idle and arrivals differ in what was observed, not how a turn
 * runs or what counts as speech. Only a matching World receipt can speak. */
async function worldTurn(ctx: ActorContext, dir: string, meta: Observation, turn: {
  prompt: string;
  shared: ReturnType<typeof encounter>;
  batch?: readonly EmaInput[];
  images?: string[];
  submitted?: () => void;
  settled?: (ok: boolean) => void;
}) {
  const { world, channel } = meta;
  const started = Date.now();
  let res: PersistentSessionResponse | undefined;
  try {
    const pending = ctx.client.runInPersistentSession(turn.prompt, {
      sessionId: ctx.targetSessionId, agentId: ctx.chat.agentId, projectId: ctx.projectId,
      provider: ctx.provider, modelId: ctx.modelId, thinkingLevel: ctx.thinkingLevel,
      title: `${ctx.charName} · 常驻会话`, approvalMode: "allow-all",
      ...(turn.images?.length ? { images: turn.images } : {}),
    });
    turn.submitted?.();
    res = await pending;
  } finally {
    turn.settled?.(!!res);
    if (!meta.preview) noteTurn(dir, { ...meta, started, ended: Date.now(), failed: !res,
      posted: routePosts(res?.worldPosts, world, channel).length }, res?.toolCalls);
  }
  turn.shared.finish(res);
  const posts = routePosts(res.worldPosts, world, channel);
  const chat = getPersonaChatState(ctx.safeId, path.dirname(dir), ctx.chat);
  chat.messages.push(...(turn.batch ?? []).map((item, i) => receivedMessage(item, started, i)));
  const { os } = parseCompanionChatReply(res.text || "", { allowSilent: true });
  const sent = new Date().toISOString();
  posts.forEach((p, i) => appendConfirmedSpeech(chat, world, channel, p.messageId, p.text, sent, i ? "" : os));
  if (turn.batch?.length || posts.length || chat.worldRouteSessionId !== res.sessionId ||
      chat.worldRouteStyleHash !== ctx.currentStyleHash) {
    chat.worldRouteSessionId = res.sessionId;
    chat.worldRouteStyleHash = ctx.currentStyleHash;
    chat.updatedAt = sent;
    writeChatSessionAtomic(dir, chat);
  }
  return { res, posts };
}

export function recentTurns(ctx: ActorContext, world: string, channel: string,
                            resumed = !!ctx.targetSessionId): string | undefined {
  // A device ACK happens *after* the Actor turn and is therefore not a tool
  // result in the warm session. Supply the confirmed bubble, not the draft.
  const recent = ctx.chat.messages
    .filter(m => m.world === world && m.channel === channel)
    .slice(-6);
  const lines = (resumed ? recent.slice(recent.map(m => m.role).lastIndexOf("user")+1)
    .filter(m => m.role === "companion" && m.speaker === ctx.safeId && /^msg_c_(life|post)_/.test(m.id)) : recent)
    .map(m => {
      const speaker = m.role === "companion"
        ? ctx.charName
        : normalizeFriendlySpeakerName(m.senderName, m.senderId, ctx.protagonistName);
      const ts = Date.parse(m.at);
      const at = Number.isFinite(ts) ? ` at="${formatWorldLocalTimeContext(ts).slice(0, 16)}"` : "";
      return `  <Turn role="${m.role}" speaker="${escapeXml(speaker)}"${at}>${escapeXml((m.text || "").slice(0, 140))}</Turn>`;
    });
  if (!lines.length) return;
  return ['<RecentTurns note="历史对话，不是新来信">', ...lines, "</RecentTurns>"].join("\n");
}

interface CompanionSessionDispatchOptions extends ActorOptions {
  pendingSelfSchedules?: ReadonlyArray<{id:string; kind:string; fireAtMs:number; note:string}>;
}

/**
 * Dispatches a lightweight `defer_elapsed` wakeup turn into the companion's persistent
 * Penguin Agent Session without polluting `chat-session.json` with a synthetic user message.
 */
export async function dispatchWorldDeferElapsedToAgentSession(
  personaId: string,
  event: {
    world: string;
    channelId: string;
    waitedSeconds: number;
    reason?: string;
  },
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions,
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const ctx = await resolveActorContext(personaId, personasDir, options);
  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const prompt = buildWorldDeferElapsedPrompt(
    { ...event, ...dialogueForRoute(options?.globalCfg, ctx.safeId, event.world, event.channelId) },
    nowMs, explicitWorldUrl);

  const shared = encounter(path.join(personasDir,ctx.safeId),ctx.projectId,ctx.safeId,options?.globalCfg,
    event.world,event.channelId,nowMs);
  const { res } = await worldTurn(ctx, path.join(personasDir, ctx.safeId), {
    world: event.world, channel: event.channelId, kind: "defer",
    received: 0, shown: 0, preview: false,
  }, {
    shared, prompt: withOrigin(path.join(personasDir, ctx.safeId),
      [recentTurns(ctx, event.world, event.channelId), prompt + shared.hint].filter(Boolean).join("\n")),
  });

  return {
    personaId: ctx.safeId,
    sessionId: res.sessionId,
    replyText: res.text,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
  };
}

/**
 * Dispatches an autonomous `<Event type="idle_wakeup">` turn directly into the companion's
 * persistent `actor.session`, upholding the Single-Actor Execution Invariant.
 */
export async function dispatchWorldIdleWakeupToAgentSession(
  personaId: string,
  event: IdleWakeupActorSessionInput & { interestsTopics?: ReadonlyArray<string> },
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions & { reading?: ReadingPlan },
): Promise<IdleWakeupActorSessionOutcome & { sessionId: string; replyText: string }> {
  const ctx = await resolveActorContext(personaId, personasDir, options);

  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;
  const recentTurnsRecap = recentTurns(ctx, event.targetWorld, event.targetChannelId);
  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, event.targetWorld, event.targetChannelId);
  const drawer = route.stickerDrawer && route.dialogue === "native" && !event.preview;
  // Resolve once after host awaits. An edit while advisers were working must
  // neither expose old choices nor consume their reading trail.
  const dir = path.join(personasDir, ctx.safeId);
  const origin = currentOrigin(dir);
  const discoveries = options?.reading
    ? (route.dialogue === "native" && route.initiative === "outgoing" && route.publicShelf
       ? options.reading.take(dir, event, origin) : [])
    : event.discoveries;
  // Only an assisted ambient turn consumes the old, actor-wide topic hints.
  // Never read them on the scheduled or native path, or spread an untrusted snapshot.
  let hints = {};
  if (route.dialogue === "assisted" && !event.dueSelfSchedule) {
    try {
      const { softThreads, commonGround } = JSON.parse(fs.readFileSync(path.join(dir, "cognitive-state.json"), "utf8"));
      hints = { softThreads, commonGround };
    } catch { /* Optional history must not prevent a wake. */ }
  }
  const prompt = buildWorldIdleWakeupPrompt(
    { ...event, ...route, ...hints, discoveries,
      ...(drawer ? { stickerTags: stickerDrawerTags(path.join(personasDir, ctx.safeId)) } : {}),
      ...(recentTurnsRecap ? { recentTurnsRecap } : {}) },
    nowMs,
    explicitWorldUrl,
    ctx.safeId,
  );

  const shared = encounter(path.join(personasDir,ctx.safeId),ctx.projectId,ctx.safeId,options?.globalCfg,
    event.targetWorld,event.targetChannelId,nowMs,[],!!event.preview);
  const { res, posts } = await worldTurn(ctx, dir, {
    world: event.targetWorld, channel: event.targetChannelId, kind: event.dueSelfSchedule?.kind ?? "idle",
    received: 0, shown: discoveries?.length ?? 0, preview: !!event.preview,
    reaction: Boolean(drawer && route.initiative === "outgoing" && isDiscoveryWindow(event) && event.sample),
    wakeId: event.dueSelfSchedule ? `wakeup_${event.dueSelfSchedule.id}_${event.nowMs}` : `wakeup_${event.nowMs}`,
  }, {
    shared, prompt: presentOrigin(origin, prompt + shared.hint),
    images: drawer && route.initiative === "outgoing" && isDiscoveryWindow(event) && event.sample
      ? [event.sample.image] : undefined,
  });
  const postedBubbles = posts.map(p => p.text).filter(Boolean);
  const adapterMessageId = posts[0]?.messageId;

  const parsed = parseCompanionChatReply(res.text || "", { allowSilent: true });
  const cleanSummary = (parsed.text || parsed.action || parsed.os || res.text || "")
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
    summary: adapterMessageId
      ? `自主活动并冒泡：${cleanSummary.slice(0, 60)}`
      : `自主巡检活动（静默）：${cleanSummary.slice(0, 60) || "无主动发言"}`,
    trigger: "idle_wakeup",
  });

  return {
    sessionId: res.sessionId,
    replyText: res.text,
    acted: (res.toolCallsCount ?? 0) > 0 || Boolean(cleanSummary),
    adapterMessageId,
    messagePreview: postedBubbles.join(" ").slice(0, 160),
    summary: cleanSummary,
    toolCallsCount: res.toolCallsCount,
  };
}

/**
 * Delivers an RFC-0001 `<Input>` XML batch into the companion's persistent Penguin Agent Session.
 * The Actor keeps its session across turns,
 * executes `ema world post` directly to reply (or send multiple bubbles / schedule delayed
 * messages via background commands), and never scrapes plain text to auto-send.
 */
export async function dispatchWorldInputToAgentSession(
  personaId: string,
  batch: ReadonlyArray<EmaInput>,
  personasDir = getPersonasDir(),
  options?: CompanionSessionDispatchOptions & {
    mediaScratchpad?: EmaMediaScratchpad;
    perception?: import("@prism-shadow/EverMemoryArchive").ContextPerception;
    responses?: ReturnType<typeof import("./inbox-receipts.js").responseAccess>;
    inboundStage?: (stage:"submitted"|"returned"|"posted"|"phone")=>void;
  },
): Promise<{
  personaId: string;
  sessionId: string;
  replyText: string;
  toolCallsCount: number;
  handledByAgent: true;
}> {
  const safeId = assertSafeId(personaId, "persona id");
  if (batch.length === 0) {
    return {
      personaId: safeId,
      sessionId: "",
      replyText: "",
      toolCallsCount: 0,
      handledByAgent: true,
    };
  }

  const ctx = await resolveActorContext(safeId, personasDir, options);
  const nowMs = Date.now();
  const explicitWorldUrl = process.env.EMA_WORLD_URL?.trim() || undefined;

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

  const primaryWorld = effectiveBatch[0]?.world?.trim() || "";
  const primaryChannel = effectiveBatch[0]?.partId?.trim() || "";
  if (!primaryWorld || !primaryChannel) {
    throw new Error("[EMA Route Isolation] Cannot dispatch batch without world and channelId.");
  }
  for (const item of effectiveBatch) {
    if (item.world !== primaryWorld || item.partId !== primaryChannel) {
      throw new Error(
        "[EMA Route Isolation] Refusing mixed-route batch dispatch across multiple worlds or channels.",
      );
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
    const friendlyName = normalizeFriendlySpeakerName(
      item.sender?.name,
      item.sender?.id,
      ctx.protagonistName,
    );
    if (friendlyName === item.sender?.name) return item;
    return {
      ...item,
      sender: {
        ...item.sender,
        name: friendlyName,
      },
    };
  });

  const recentTurnsRecap = recentTurns(ctx, primaryWorld, primaryChannel);

  const route = dialogueForRoute(options?.globalCfg, ctx.safeId, primaryWorld, primaryChannel);
  // Cross-world control is opt-in per sender. Never parse recaps, titles or model output.
  const pin = options?.globalCfg?.activities?.personas[ctx.safeId];
  let placeReceipts: string[] = [];
  if (pin?.publicShelf && pin.placeGuides?.length) {
    try {
      placeReceipts = receivePlaceGuidance(path.join(personasDir, ctx.safeId), pin, normalizedBatch);
    } catch {
      placeReceipts = ["去处设置暂不可用，本轮不能确认变更。"];
    }
  }
  const lookup = route.dialogue === "native" && pin && !placeReceipts.length
    ? recallWindow(path.join(personasDir, ctx.safeId), pin, primaryWorld, primaryChannel, nowMs) : undefined;
  const shared = encounter(path.join(personasDir,ctx.safeId),ctx.projectId,ctx.safeId,options?.globalCfg,
    primaryWorld,primaryChannel,nowMs,batch);
  const cue=conversationCue(batch,!!shared.hint);
  const context=options?.perception?.turn({actor:ctx.safeId,world:primaryWorld,channel:primaryChannel},!!cue);
  const prompt = buildWorldAgentTurnPrompt(normalizedBatch, nowMs, explicitWorldUrl, {
    ...route,
    pairedConversation:!!cue,contextLine:context?.include,
    recentReading: lookup?.id,
    placeReceipts,
    ...(route.stickerDrawer && route.dialogue === "native"
      ? { stickerTags: stickerDrawerTags(path.join(personasDir, ctx.safeId)) } : {}),
    inlineImagesCount: inlineImageUrls.length,
    personaId: ctx.safeId,
    flowState,
    recentTurnsRecap,
    ...(options?.pendingSelfSchedules ? { pendingSelfSchedules: options.pendingSelfSchedules } : {}),
  });

  const dir = path.join(personasDir, ctx.safeId);
  const contact = options?.responses?.begin(ctx.safeId, batch, () => options?.inboundStage?.("phone"));
  const { res, posts } = await worldTurn(ctx, dir, {
    world: primaryWorld, channel: primaryChannel, kind: "chat",
    received: normalizedBatch.length, shown: 0, preview: false,
  }, {
    shared, prompt: withOrigin(dir, prompt + cue + shared.hint + (contact?.hint ?? "")),
    batch: normalizedBatch, images: inlineImageUrls,
    submitted() { context?.submitted(); options?.inboundStage?.("submitted"); },
    settled(ok) { context?.settled(ok); },
  }).finally(() => { contact?.close(); lookup?.close(); });
  options?.inboundStage?.("returned");
  if (posts.length) options?.inboundStage?.("posted");
  sharedConversationFlowTracker.recordCompanionTurn({
    world: primaryWorld,
    channelId: primaryChannel,
    nowMs: Date.now(),
  });

  recordSessionBudgetSpend({
    personaId: ctx.safeId,
    personasDir,
    track: "essential",
    category: "chat_reply",
    world: batch[0]?.world || "qqbot",
    provider: ctx.provider,
    model: ctx.modelId,
    metrics: res.metrics,
    summary: `回复 ${batch[0]?.world || "外部世界"} 消息 (${batch.length} 条)`,
    trigger: "user_request",
  });

  return {
    personaId: ctx.safeId,
    sessionId: res.sessionId,
    replyText: res.text,
    toolCallsCount: res.toolCallsCount,
    handledByAgent: true,
  };
}
