import {
  assertAgentIdentity,
  type Disposable,
  type EmaActor,
  type EmaCtx,
  type Id,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import type { BilibiliPublishDynamicResult } from "./login.js";
import type {
  BilibiliCommentSendOptions,
  BilibiliDanmakuSendOptions,
  BilibiliDispatchRecord,
  BilibiliDmSendOptions,
  EmaChannelItem,
  ThankGiftOptions,
  ThankGuardOptions,
  ThankSuperChatOptions,
} from "./types.js";
import type { BilibiliSocialStore } from "./world-social-store.js";

export interface BilibiliOutboundHost {
  readonly env: Record<string, string | undefined>;
  readonly ownerUid?: string;
  readonly rooms: string[];
  readonly videoTargets: string[];
  readonly dmTargets: string[];
  readonly dispatchesHistory: BilibiliDispatchRecord[];
  readonly danmakuSender: (
    roomId: string,
    message: string,
    options?: BilibiliDanmakuSendOptions,
  ) => Promise<void> | void;
  readonly commentSender: (
    targetId: string,
    message: string,
    options?: BilibiliCommentSendOptions,
  ) => Promise<void> | void;
  readonly dmSender: (
    mid: string,
    message: string,
    options?: BilibiliDmSendOptions,
  ) => Promise<void> | void;
  readonly dynamicSender: (
    text: string,
    options?: Record<string, unknown>,
  ) => Promise<BilibiliPublishDynamicResult> | void;
  readonly commentLikeSender?: (targetId: string, commentId: string) => Promise<void> | void;
  normalizePartTarget(raw: string): string;
  formatThankGift(opts: ThankGiftOptions): string;
  formatThankSuperChat(opts: ThankSuperChatOptions): string;
  formatThankGuard(opts: ThankGuardOptions): string;
  checkContentFilter(text: string): string;
  checkDanmakuRateLimit(roomId: string, now: number): void;
  checkCommentRateLimit(targetId: string, now: number): void;
  checkDmRateLimit(mid: string, now: number): void;
  checkDynamicRateLimit(now: number): void;
  indexSocialItem(item: Parameters<BilibiliSocialStore["indexSocialItem"]>[0]): EmaChannelItem;
}

export function dispatchBilibiliInteraction(
  host: BilibiliOutboundHost,
  _ctx: EmaCtx,
  actor: EmaActor,
  id: Id,
  ...args: unknown[]
): Disposable {
  // 1. Strictly verify operating agent identity and actor credentials
  assertAgentIdentity(host.env);
  if (!actor || !actor.id || !actor.agentId || !actor.session) {
    throw new Error("Invalid or unauthenticated EmaActor credentials");
  }

  let normId = host.normalizePartTarget(id);

  // 2. Parse action and payload
  let action = "reply";
  let messageText = "";
  let actionOptions: Record<string, unknown> = {};

  const isDirectHierarchicalAction =
    normId === "comment.like" ||
    normId === "post.publish" ||
    normId === "dynamic.publish" ||
    normId === "comment.reply" ||
    normId === "danmaku.send" ||
    normId === "dm.send" ||
    normId === "danmaku.thank_gift" ||
    normId === "danmaku.thank_superchat" ||
    normId === "danmaku.thank_guard";

  if (isDirectHierarchicalAction) {
    action = normId;
    if (typeof args[0] === "string") {
      messageText = args[0];
      if (typeof args[1] === "object" && args[1] !== null) {
        actionOptions = args[1] as Record<string, unknown>;
      }
    } else if (typeof args[0] === "object" && args[0] !== null) {
      actionOptions = args[0] as Record<string, unknown>;
      messageText = String(
        actionOptions.message || actionOptions.text || actionOptions.content || "",
      );
    }

    if (action === "comment.like") {
      normId = String(
        actionOptions.postId || actionOptions.targetId || host.videoTargets[0] || "video:default",
      );
    } else if (action === "post.publish" || action === "dynamic.publish") {
      normId = "dynamic";
    } else if (action === "danmaku.send" || action.startsWith("danmaku.thank_")) {
      const r = actionOptions.roomId ? String(actionOptions.roomId) : host.rooms[0] || "123456";
      normId = r.startsWith("room:") ? r : `room:${r}`;
    } else if (action === "comment.reply") {
      const t =
        actionOptions.targetId || actionOptions.postId
          ? String(actionOptions.targetId || actionOptions.postId)
          : host.videoTargets[0] || "default";
      normId = t.startsWith("video:") || t.startsWith("opus:") ? t : `video:${t}`;
    } else if (action === "dm.send") {
      const m = actionOptions.mid ? String(actionOptions.mid) : host.dmTargets[0] || "default";
      normId = m.startsWith("dm:") ? m : `dm:${m}`;
    }
  } else {
    if (args.length > 0) {
      const first = args[0];
      if (typeof first === "string") {
        const lower = first.toLowerCase();
        if (
          lower === "danmaku" ||
          lower === "danmaku.send" ||
          lower === "send_danmaku" ||
          lower === "barrage" ||
          lower === "thank_gift" ||
          lower === "danmaku.thank_gift" ||
          lower === "thank_superchat" ||
          lower === "danmaku.thank_superchat" ||
          lower === "thank_guard" ||
          lower === "danmaku.thank_guard" ||
          lower === "comment" ||
          lower === "comment.reply" ||
          lower === "reply_comment" ||
          lower === "comment.like" ||
          lower === "pin_comment" ||
          lower === "dm" ||
          lower === "dm.send" ||
          lower === "send_dm" ||
          lower === "reply" ||
          lower === "post" ||
          lower === "post.publish" ||
          lower === "dynamic.publish" ||
          lower === "dynamic" ||
          lower === "post_dynamic" ||
          lower === "publish" ||
          lower === "publish_dynamic"
        ) {
          action = lower;
          if (typeof args[1] === "string") {
            messageText = args[1];
          } else if (typeof args[1] === "object" && args[1] !== null) {
            actionOptions = args[1] as Record<string, unknown>;
            messageText = String(
              actionOptions.message || actionOptions.text || actionOptions.content || "",
            );
          }
        } else {
          // If not a recognized action verb, treat first argument as the message text
          messageText = first;
          if (typeof args[1] === "object" && args[1] !== null) {
            actionOptions = args[1] as Record<string, unknown>;
          }
        }
      } else if (typeof first === "object" && first !== null) {
        const obj = first as Record<string, unknown>;
        if (typeof obj.action === "string") {
          action = obj.action.toLowerCase();
        }
        actionOptions = obj;
        messageText = String(obj.message || obj.text || obj.content || "");
      }
    }
  }

  // 3. Handle specialized thank-you actions
  if (action === "thank_gift" || action === "danmaku.thank_gift") {
    messageText = host.formatThankGift(actionOptions as unknown as ThankGiftOptions);
  } else if (action === "thank_superchat" || action === "danmaku.thank_superchat") {
    messageText = host.formatThankSuperChat(actionOptions as unknown as ThankSuperChatOptions);
  } else if (action === "thank_guard" || action === "danmaku.thank_guard") {
    messageText = host.formatThankGuard(actionOptions as unknown as ThankGuardOptions);
  }

  if (!messageText && action !== "pin_comment" && action !== "comment.like") {
    throw new Error(`No message text provided for Bilibili interaction on ${id}`);
  }

  // 4. Content safety check (Banned / sensitive words)
  const sanitizedText = messageText ? host.checkContentFilter(messageText) : "";

  // 5. Anti-flooding rate limit check & Dispatch execution
  const now = Date.now();

  if (action === "comment.like") {
    const commentId = String(actionOptions.commentId || "");
    if (!commentId) {
      throw new Error("Missing required parameter 'commentId' for comment.like");
    }
    host.checkCommentRateLimit(normId, now);

    try {
      const res = host.commentLikeSender ? host.commentLikeSender(normId, commentId) : undefined;
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch((err) => {
          console.error(`[BilibiliWorld] Failed to like comment ${commentId} on ${normId}:`, err);
        });
      }
    } catch (err) {
      console.error(`[BilibiliWorld] Failed to like comment ${commentId} on ${normId}:`, err);
    }
  } else if (normId.startsWith("room:")) {
    const roomId = normId.replace(/^room:/, "");
    host.checkDanmakuRateLimit(roomId, now);

    try {
      const res = host.danmakuSender(roomId, sanitizedText, actionOptions);
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch((err) => {
          console.error(`[BilibiliWorld] Failed to dispatch danmaku to room ${roomId}:`, err);
        });
      }
    } catch (err) {
      console.error(`[BilibiliWorld] Failed to dispatch danmaku to room ${roomId}:`, err);
    }

    host.indexSocialItem({
      id: `danmaku-out-${now}-${Math.random().toString(36).slice(2, 7)}`,
      channelId: `bilibili:live_room:${roomId}`,
      authorNodeId: host.ownerUid ? `bilibili:person:${host.ownerUid}` : "bilibili:person:default",
      content: sanitizedText,
      createdAtMs: now,
      fetchedAtMs: now,
      metadata: { type: "outbound_danmaku", roomId, actorId: actor.id },
    });
  } else if (normId.startsWith("video:") || normId.startsWith("opus:")) {
    host.checkCommentRateLimit(normId, now);

    try {
      const res = host.commentSender(normId, sanitizedText, actionOptions);
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch((err) => {
          console.error(`[BilibiliWorld] Failed to dispatch comment to ${normId}:`, err);
        });
      }
    } catch (err) {
      console.error(`[BilibiliWorld] Failed to dispatch comment to ${normId}:`, err);
    }

    const cleanBvid = normId.replace(/^(video|opus):/, "");
    host.indexSocialItem({
      id: `comment-out-${now}-${Math.random().toString(36).slice(2, 7)}`,
      channelId: `bilibili:video:${cleanBvid}`,
      authorNodeId: host.ownerUid ? `bilibili:person:${host.ownerUid}` : "bilibili:person:default",
      content: sanitizedText,
      createdAtMs: now,
      fetchedAtMs: now,
      parentItemId: actionOptions.rootId
        ? String(actionOptions.rootId)
        : actionOptions.parentRpid
          ? String(actionOptions.parentRpid)
          : undefined,
      metadata: { type: "outbound_comment", targetId: normId, actorId: actor.id },
    });
  } else if (normId.startsWith("dm:")) {
    const mid = normId.replace(/^dm:/, "");
    host.checkDmRateLimit(mid, now);

    try {
      const res = host.dmSender(mid, sanitizedText, actionOptions);
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch((err) => {
          console.error(`[BilibiliWorld] Failed to dispatch DM to ${mid}:`, err);
        });
      }
    } catch (err) {
      console.error(`[BilibiliWorld] Failed to dispatch DM to ${mid}:`, err);
    }
  } else if (
    normId === "dynamic" ||
    normId === "feed" ||
    normId.startsWith("dynamic:") ||
    normId.startsWith("feed:") ||
    action === "post_dynamic" ||
    action === "dynamic" ||
    action === "publish_dynamic" ||
    action === "post.publish" ||
    action === "dynamic.publish"
  ) {
    host.checkDynamicRateLimit(now);

    try {
      const res = host.dynamicSender(sanitizedText, actionOptions);
      if (res && typeof (res as unknown as Promise<unknown>).catch === "function") {
        (res as unknown as Promise<unknown>).catch((err) => {
          console.error(`[BilibiliWorld] Failed to dispatch dynamic:`, err);
        });
      }
    } catch (err) {
      console.error(`[BilibiliWorld] Failed to dispatch dynamic:`, err);
    }

    const dynamicChannelId = `bilibili:dynamic:${host.ownerUid || "default"}`;
    const itemId = `dynamic-${now}-${Math.random().toString(36).slice(2, 7)}`;
    host.indexSocialItem({
      id: itemId,
      channelId: dynamicChannelId,
      authorNodeId: host.ownerUid ? `bilibili:person:${host.ownerUid}` : "bilibili:person:default",
      name: sanitizedText.slice(0, 30),
      content: sanitizedText,
      createdAtMs: now,
      fetchedAtMs: now,
      url: `https://t.bilibili.com/${itemId}`,
      metadata: {
        action,
        actorId: actor.id,
      },
    });
  } else {
    // Fallback: default to danmaku broadcast
    host.checkDanmakuRateLimit(normId, now);
    try {
      const res = host.danmakuSender(normId, sanitizedText, actionOptions);
      if (res && typeof (res as Promise<void>).catch === "function") {
        (res as Promise<void>).catch((err) => {
          console.error(`[BilibiliWorld] Failed to dispatch danmaku to ${normId}:`, err);
        });
      }
    } catch (err) {
      console.error(`[BilibiliWorld] Failed to dispatch danmaku to ${normId}:`, err);
    }
  }

  // 6. Record outbound dispatch for auditing and router inspection
  const dispatchRecord: BilibiliDispatchRecord = {
    id: `disp-${now}-${Math.random().toString(36).slice(2, 7)}`,
    target: normId,
    action,
    message:
      action === "comment.like"
        ? `like: comment ${actionOptions.commentId} on ${normId}`
        : sanitizedText,
    options: actionOptions,
    timestamp: now,
    actorId: actor.id,
  };
  if (host.dispatchesHistory.length >= 200) {
    host.dispatchesHistory.shift();
  }
  host.dispatchesHistory.push(dispatchRecord);

  return {
    dispose: () => {},
  };
}

/**
 * Formats a thank-you greeting for live room gift donations.
 */
