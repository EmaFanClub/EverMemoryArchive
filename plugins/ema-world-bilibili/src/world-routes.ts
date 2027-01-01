import {
  createTemporalEnvelope, type EmaActionDoc, type EmaChannelItem, type EmaNode,
  type EmaTemporalEnvelope,
} from "@prism-shadow/ema-world/channel.js";
import type { WorldCaller, EmaInput, EmaRouteContext, EmaWorldPart, Id } from "@prism-shadow/ema-world";
import type { BilibiliChannel, BilibiliDispatchRecord, BilibiliRateLimitConfig } from "./types.js";
import type { BilibiliBrowseFeedOptions, BilibiliBrowseFeedResult } from "./login.js";
import type { BilibiliInteraction } from "./world-outbound.js";
import type { BilibiliAuthMediaController, BilibiliAuthStatus, BilibiliMediaSource } from "./world-auth-media.js";

export interface BilibiliRouteHost extends Pick<BilibiliAuthMediaController, "inspectVideo" | "watchVideoFrames" | "listenVideoAudio"> {
  readonly active: boolean;
  readonly passive: boolean;
  readonly timezone: string;
  readonly env: Record<string, string | undefined>;
  readonly rooms: string[];
  readonly videoTargets: string[];
  readonly dmTargets: string[];
  readonly rateLimits: Required<BilibiliRateLimitConfig>;
  readonly seenIds: Set<string>;
  readonly messageHistory: Map<string, EmaInput>;
  readonly recentDanmaku: Map<string, EmaInput[]>;
  readonly recentComments: Map<string, EmaInput[]>;
  readonly recentDms: Map<string, EmaInput[]>;
  readonly dispatchesHistory: BilibiliDispatchRecord[];
  readonly lastBrowseAt: number | null;
  readonly lastBrowseCount: number;
  readonly lastBrowseError: string | null;
  listParts(): EmaWorldPart[];
  listSocialChannels(): BilibiliChannel[];
  getSocialChannel(id: string): BilibiliChannel | null;
  listSocialItems(channelId: string, referenceMs?: number): EmaChannelItem[];
  getSocialNode(id: string): EmaNode | null;
  getSocialItemWithReplies(
    id: string,
    referenceMs?: number,
  ): {
    item: EmaChannelItem;
    replies: EmaChannelItem[];
    context: EmaTemporalEnvelope<EmaChannelItem>["context"];
  } | null;
  listActions(): EmaActionDoc[];
  getAction(name: string): EmaActionDoc | null;
  getAuthStatus(): BilibiliAuthStatus;
  startQrLoginForWorkbench(): Promise<BilibiliAuthStatus>;
  cancelQrLoginForWorkbench(): Promise<BilibiliAuthStatus>;
  logoutWorkbenchAuth(): Promise<BilibiliAuthStatus>;
  browseFeedViaBrowser(options?: BilibiliBrowseFeedOptions): Promise<BilibiliBrowseFeedResult>;
  interact(caller: WorldCaller, id: Id, ...args: unknown[]): BilibiliInteraction;
}

export async function dispatchBilibiliActionEndpoint(
  host: BilibiliRouteHost,
  actionName: string,
  body: Record<string, unknown>,
): Promise<{
  success: boolean;
  action: string;
  target?: string;
  message?: string;
  dispatchId?: string;
  status?: BilibiliDispatchRecord["status"];
  dynamicId?: string;
  result?: unknown;
}> {
  const actionDoc = host.getAction(actionName);
  if (!actionDoc) {
    throw new Error(`Action not found: ${actionName}`);
  }

  if (actionName.toLowerCase() === "browse") {
    const keyword = typeof body.keyword === "string" ? body.keyword.trim() : undefined;
    const maxItems =
      typeof body.maxItems === "number" && Number.isFinite(body.maxItems)
        ? Math.max(1, Math.min(Math.round(body.maxItems), 20))
        : 10;
    const browseResult = await host.browseFeedViaBrowser({
      ...(keyword ? { keyword } : {}),
      maxItems,
    });
    return {
      success: browseResult.success,
      action: "browse",
      message: browseResult.message,
      result: browseResult,
    };
  }

  const action = actionName.toLowerCase();
  if (action === "inspect" || action === "watch" || action === "listen") {
    const bvid = String(body.bvid || body.url || "").trim();
    if (!bvid) throw new Error(`Missing required parameter 'bvid' for action '${action}'`);
    const { forActor, trigger } = body;
    if (forActor !== undefined && (typeof forActor !== "string" || !forActor.trim()))
      throw Error("Invalid Bilibili actor");
    const source: BilibiliMediaSource = {
      bvid, forActor,
      trigger: !forActor && (trigger === "user_request" || trigger === "manual_test") ? trigger : "idle_wakeup",
    };
    const count = (n: unknown) => typeof n === "number" && Number.isFinite(n) ? Math.round(n) : undefined;
    const result = action === "inspect" ? await host.inspectVideo(source)
      : action === "watch" ? await host.watchVideoFrames({ ...source, maxFrames: count(body.maxFrames) })
      : await host.listenVideoAudio({ ...source, mode: !forActor && body.mode === "full" ? "full" : "clip",
        clipSeconds: count(body.clipSeconds) });
    return { success: result.success, action, target: result.bvid, message: result.message, result };
  }

  for (const [paramName, paramDoc] of Object.entries(actionDoc.parameters)) {
    if (paramDoc.required) {
      const val =
        body[paramName] ?? (paramName === "message" ? body.text || body.content : undefined);
      if (val === undefined || val === null || val === "") {
        throw new Error(`Missing required parameter '${paramName}' for action '${actionName}'`);
      }
    }
  }

  const caller: WorldCaller = (body.actor as WorldCaller) || {
    id: (body.actorId as string) || "actor:bilibili-endpoint",
    agentId: host.env.PENGUIN_AGENT_ID || "emafanclub_ema_dev",
    session: (body.session as string) || "session-bilibili-endpoint",
  };

  const dispatch = await host.interact(caller, action, body).completion;

  return {
    success: true,
    action: actionName,
    target: dispatch.target,
    message: dispatch.message,
    dispatchId: dispatch.id,
    status: dispatch.status,
    dynamicId: dispatch.dynamicId,
  };
}

export function createBilibiliRouteHandler(
  host: BilibiliRouteHost,
): (routeCtx: EmaRouteContext) => unknown {
  const routeHandler = (routeCtx: EmaRouteContext) => {
    const subpath = routeCtx.path.replace(/^\/world\/bilibili\/?/, "");

    if (subpath === "" || subpath === "parts") {
      return {
        world: "bilibili",
        parts: host.listParts(),
      };
    }

    if (subpath.startsWith("parts/")) {
      const rawPartId = decodeURIComponent(subpath.replace(/^parts\//, ""));
      const part = host
        .listParts()
        .find(
          (p) =>
            p.id === rawPartId ||
            p.id === `room:${rawPartId}` ||
            p.id === `video:${rawPartId}` ||
            p.id === `dm:${rawPartId}`,
        );
      if (!part) {
        throw new Error(`Part not found: ${rawPartId}`);
      }
      return part;
    }

    if (subpath.startsWith("messages/")) {
      const id = decodeURIComponent(subpath.replace(/^messages\//, ""));
      const msg = host.messageHistory.get(id);
      if (!msg) {
        throw new Error(`Message not found: ${id}`);
      }
      return msg;
    }

    if (subpath.startsWith("danmaku/")) {
      const roomId = decodeURIComponent(subpath.replace(/^danmaku\//, "")).replace(/^room:/, "");
      const danmakuList = host.recentDanmaku.get(roomId) ?? [];
      return {
        roomId,
        count: danmakuList.length,
        danmaku: danmakuList,
      };
    }

    if (subpath.startsWith("comments/")) {
      const targetId = decodeURIComponent(subpath.replace(/^comments\//, ""));
      const normalizedTarget =
        targetId.startsWith("video:") || targetId.startsWith("opus:")
          ? targetId
          : `video:${targetId}`;
      const commentsList = host.recentComments.get(normalizedTarget) ?? [];
      return {
        targetId: normalizedTarget,
        count: commentsList.length,
        comments: commentsList,
      };
    }

    if (subpath.startsWith("dms/")) {
      const mid = decodeURIComponent(subpath.replace(/^dms\//, "")).replace(/^dm:/, "");
      const dmsList = host.recentDms.get(mid) ?? [];
      return {
        mid,
        count: dmsList.length,
        dms: dmsList,
      };
    }

    if (subpath === "dispatches") {
      return {
        count: host.dispatchesHistory.length,
        dispatches: host.dispatchesHistory,
      };
    }

    // RFC-0002 Social Media Channel Endpoints
    if (subpath === "channels") {
      return {
        channels: host.listSocialChannels(),
      };
    }

    if (subpath.startsWith("channels/")) {
      const channelSubpath = decodeURIComponent(subpath.replace(/^channels\//, ""));
      if (channelSubpath.endsWith("/items")) {
        const rawChannelId = channelSubpath.replace(/\/items$/, "");
        const channel = host.getSocialChannel(rawChannelId);
        if (!channel) {
          throw new Error(`Channel not found: ${rawChannelId}`);
        }
        const referenceMs = routeCtx.query?.get("time")
          ? new Date(routeCtx.query.get("time")!).getTime()
          : Date.now();
        const items = host.listSocialItems(channel.id, referenceMs);
        const envelope = createTemporalEnvelope(items, referenceMs, host.timezone);
        return {
          context: envelope.context,
          channel,
          items: envelope.items,
        };
      } else {
        const channel = host.getSocialChannel(channelSubpath);
        if (!channel) {
          throw new Error(`Channel not found: ${channelSubpath}`);
        }
        return channel;
      }
    }

    if (subpath.startsWith("nodes/")) {
      const rawNodeId = decodeURIComponent(subpath.replace(/^nodes\//, ""));
      const node = host.getSocialNode(rawNodeId);
      if (!node) {
        throw new Error(`Node not found: ${rawNodeId}`);
      }
      return node;
    }

    if (subpath.startsWith("items/")) {
      const rawItemId = decodeURIComponent(subpath.replace(/^items\//, ""));
      const referenceMs = routeCtx.query?.get("time")
        ? new Date(routeCtx.query.get("time")!).getTime()
        : Date.now();
      const itemWithReplies = host.getSocialItemWithReplies(rawItemId, referenceMs);
      if (!itemWithReplies) {
        throw new Error(`Item not found: ${rawItemId}`);
      }
      return itemWithReplies;
    }

    if (subpath === "actions") {
      return {
        actions: host.listActions(),
      };
    }

    if (subpath.startsWith("actions/")) {
      const actionName = decodeURIComponent(subpath.replace(/^actions\//, ""));
      if (routeCtx.method === "POST") {
        const body = (routeCtx.body || {}) as Record<string, unknown>;
        return dispatchBilibiliActionEndpoint(host, actionName, body);
      }
      const actionDoc = host.getAction(actionName);
      if (!actionDoc) {
        throw new Error(`Action not found: ${actionName}`);
      }
      return actionDoc;
    }

    if (subpath === "auth/status") {
      return { ok: true, ...host.getAuthStatus() };
    }

    if (subpath === "auth/qr/start") {
      if (routeCtx.method !== "POST") {
        throw new Error("POST required for /world/bilibili/auth/qr/start");
      }
      return host.startQrLoginForWorkbench().then((st) => ({ ok: true, ...st }));
    }

    if (subpath === "auth/qr/cancel") {
      if (routeCtx.method !== "POST") {
        throw new Error("POST required for /world/bilibili/auth/qr/cancel");
      }
      return host.cancelQrLoginForWorkbench().then((st) => ({ ok: true, ...st }));
    }

    if (subpath === "auth/logout") {
      if (routeCtx.method !== "POST") {
        throw new Error("POST required for /world/bilibili/auth/logout");
      }
      return host.logoutWorkbenchAuth().then((st) => ({ ok: true, ...st }));
    }

    if (subpath === "status") {
      const auth = host.getAuthStatus();
      return {
        world: "bilibili",
        active: host.active,
        passive: host.passive,
        browserCapable: true,
        browserProfileDir: auth.browserProfileDir,
        authenticated: auth.authenticated,
        uid: auth.uid,
        uname: auth.uname,
        qrState: auth.qr.state,
        lastBrowseAt: host.lastBrowseAt,
        lastBrowseCount: host.lastBrowseCount,
        lastBrowseError: host.lastBrowseError,
        rooms: host.rooms,
        videoTargets: host.videoTargets,
        dmTargets: host.dmTargets,
        seenEventsCount: host.seenIds.size,
        messageHistoryCount: host.messageHistory.size,
        rateLimits: host.rateLimits,
      };
    }

    return {
      world: "bilibili",
      parts: host.listParts(),
    };
  };

  return routeHandler;
}
