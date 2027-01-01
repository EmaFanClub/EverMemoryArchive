import { assertAgentIdentity } from "@prism-shadow/ema-penguin/identity.js";
import type { Disposable, WorldCaller, EmaCtx, Id } from "@prism-shadow/ema-world";
import type { EmaChannelItem } from "@prism-shadow/ema-world/channel.js";
import type { BilibiliPublishDynamicResult } from "./login.js";
import type { BilibiliDispatchRecord, BilibiliWorldOptions } from "./types.js";
import { BILIBILI_OUTBOUND_ACTIONS } from "./world-guards.js";
import type { BilibiliSocialStore } from "./world-social-store.js";

export type BilibiliSenders = Pick<
  BilibiliWorldOptions,
  "danmakuSender" | "commentSender" | "commentLikeSender" | "dmSender" | "dynamicSender"
>;

type IndexedItem = Parameters<BilibiliSocialStore["indexSocialItem"]>[0];

export interface BilibiliOutboundHost {
  readonly env: Record<string, string | undefined>;
  readonly ownerUid?: string;
  readonly dispatchesHistory: BilibiliDispatchRecord[];
  readonly senders: BilibiliSenders;
  normalizePartTarget(raw: string): string;
  checkContentFilter(text: string): string;
  checkDanmakuRateLimit(roomId: string, now: number): void;
  checkCommentRateLimit(targetId: string, now: number): void;
  checkDmRateLimit(mid: string, now: number): void;
  checkDynamicRateLimit(now: number): void;
  indexSocialItem(item: IndexedItem): EmaChannelItem;
}

export interface BilibiliInteraction extends Disposable {
  readonly completion: Promise<BilibiliDispatchRecord>;
}

function requireSender<T>(sender: T | undefined, action: string): T {
  if (typeof sender !== "function") throw new Error("Bilibili sender unavailable: " + action);
  return sender;
}

function requiredId(value: unknown, name: string): string {
  const id =
    typeof value === "string" ? value.trim() : Number.isSafeInteger(value) ? String(value) : "";
  if (!id || id.endsWith(":")) throw new Error("Missing required parameter '" + name + "'");
  return id;
}

const PART_VERBS = new Set([
  ...BILIBILI_OUTBOUND_ACTIONS,
  "danmaku",
  "send_danmaku",
  "barrage",
  "comment",
  "reply_comment",
  "pin_comment",
  "dm",
  "send_dm",
  "reply",
  "post",
  "dynamic",
  "post_dynamic",
  "publish",
  "publish_dynamic",
]);

export function dispatchBilibiliInteraction(
  host: BilibiliOutboundHost,
  _ctx: EmaCtx,
  caller: WorldCaller,
  id: Id,
  ...args: unknown[]
): BilibiliInteraction {
  assertAgentIdentity(host.env);
  if (!caller || !caller.id || !caller.agentId || !caller.session) {
    throw new Error("Missing or invalid caller credentials for this action");
  }

  // A named action supplies its own target. A part already identifies the target.
  let target = host.normalizePartTarget(id);
  const direct = BILIBILI_OUTBOUND_ACTIONS.has(target);
  const first = args[0];
  const verb = !direct && typeof first === "string" ? first.toLowerCase() : "";
  const hasVerb = PART_VERBS.has(verb);
  const payload = hasVerb ? args[1] : first;
  const options = typeof payload === "string" ? args[hasVerb ? 2 : 1] : payload;
  const body = options && typeof options === "object" ? (options as Record<string, unknown>) : {};
  const action = direct
    ? target
    : hasVerb
      ? verb
      : typeof payload === "object" && typeof body.action === "string"
        ? body.action.toLowerCase()
        : "reply";

  // A retired command must not fall through as literal speech or repeat a viewer's message.
  const retired = /^(?:danmaku\.)?thank_(?:gift|superchat|guard)$/i;
  if (retired.test(target) || retired.test(verb) || retired.test(action)) {
    throw new Error(
      "Unsupported Bilibili action: use danmaku.send with explicit roomId and message",
    );
  }

  if (direct) {
    if (action === "comment.like") {
      target = requiredId(body.postId ?? body.targetId, "postId");
    } else if (action === "comment.reply") {
      const t = requiredId(body.targetId ?? body.postId, "targetId");
      target = /^(video|opus):/.test(t) ? t : "video:" + t;
    } else if (action === "danmaku.send") {
      target = "room:" + requiredId(body.roomId, "roomId").replace(/^room:/, "");
    } else if (action === "dm.send") {
      target = "dm:" + requiredId(body.mid, "mid").replace(/^dm:/, "");
    } else {
      target = "dynamic";
    }
  }

  let message = "";
  if (action !== "comment.like") {
    const text =
      typeof payload === "string" ? payload : (body.message ?? body.text ?? body.content);
    if (typeof text !== "string" || !text.trim()) {
      throw new Error("No message text provided for Bilibili interaction on " + id);
    }
    message = host.checkContentFilter(text);
  }
  const now = Date.now();
  const dispatchId = "disp-" + now + "-" + Math.random().toString(36).slice(2, 7);
  const authorNodeId = "bilibili:person:" + (host.ownerUid || "default");
  const indexed = { authorNodeId, content: message, createdAtMs: now, fetchedAtMs: now };
  let item: IndexedItem | undefined;
  let outcome: void | Promise<void | BilibiliPublishDynamicResult>;

  if (action === "comment.like") {
    const commentId = requiredId(body.commentId, "commentId");
    const send = requireSender(host.senders.commentLikeSender, "comment.like");
    host.checkCommentRateLimit(target, now);
    outcome = send(target, commentId);
  } else if (target.startsWith("room:")) {
    const roomId = requiredId(target.slice(5), "roomId");
    const send = requireSender(host.senders.danmakuSender, "danmaku.send");
    host.checkDanmakuRateLimit(roomId, now);
    outcome = send(roomId, message, body);
    item = {
      ...indexed,
      id: "danmaku-out-" + dispatchId,
      channelId: "bilibili:live_room:" + roomId,
      metadata: { type: "outbound_danmaku", roomId, actorId: caller.id },
    };
  } else if (target.startsWith("video:") || target.startsWith("opus:")) {
    const video = requiredId(target.replace(/^(video|opus):/, ""), "targetId");
    const send = requireSender(host.senders.commentSender, "comment.reply");
    host.checkCommentRateLimit(target, now);
    outcome = send(target, message, body);
    const parent = body.rootId ?? body.parentRpid;
    item = {
      ...indexed,
      id: "comment-out-" + dispatchId,
      channelId: "bilibili:video:" + video,
      parentItemId: parent ? String(parent) : undefined,
      metadata: { type: "outbound_comment", targetId: target, actorId: caller.id },
    };
  } else if (target.startsWith("dm:")) {
    const mid = requiredId(target.slice(3), "mid");
    const send = requireSender(host.senders.dmSender, "dm.send");
    host.checkDmRateLimit(mid, now);
    outcome = send(mid, message, body);
  } else if (/^(?:dynamic|feed)(?::|$)/.test(target)) {
    const send = requireSender(host.senders.dynamicSender, "post.publish");
    host.checkDynamicRateLimit(now);
    outcome = send(message, body);
    item = {
      ...indexed,
      id: "dynamic-" + dispatchId,
      channelId: "bilibili:dynamic:" + (host.ownerUid || "default"),
      name: message.slice(0, 30),
      metadata: { action, actorId: caller.id },
    };
  } else {
    throw new Error("Unknown Bilibili target: " + target);
  }

  function record(result?: BilibiliPublishDynamicResult | void): BilibiliDispatchRecord {
    if (result && !result.success) throw new Error(result.message || "Bilibili publication failed");
    const dynamicId = result?.dynamicId?.trim() || undefined;
    const status = dynamicId ? "published" : "accepted";
    const dispatch: BilibiliDispatchRecord = {
      id: dispatchId,
      status,
      dynamicId,
      target,
      action,
      message:
        action === "comment.like" ? "like: comment " + body.commentId + " on " + target : message,
      options: body,
      timestamp: now,
      actorId: caller.id,
    };
    if (item) {
      host.indexSocialItem({
        ...item,
        ...(dynamicId ? { id: "dynamic-" + dynamicId, url: result?.url } : {}),
        metadata: { ...item.metadata, status },
      });
    }
    if (host.dispatchesHistory.length >= 200) host.dispatchesHistory.shift();
    host.dispatchesHistory.push(dispatch);
    return dispatch;
  }

  // Keep synchronous mock handoffs synchronous. A rejected send must never become a local success.
  const completion =
    outcome && typeof outcome.then === "function"
      ? outcome.then(record)
      : Promise.resolve(record());
  // Disposable-only SDK callers may not await completion. Do not replace the rejected promise.
  void completion.catch((err) => console.error("[BilibiliWorld] Dispatch failed:", err));
  return { completion, dispose: () => {} };
}
