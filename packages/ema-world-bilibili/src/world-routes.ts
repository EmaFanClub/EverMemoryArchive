import type {
  EmaActionDoc,
  EmaActor,
  EmaCtx,
  EmaInput,
  EmaRouteContext,
  EmaWorldPart,
  Id,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import {
  createTemporalEnvelope,
  type BilibiliChannel,
  type BilibiliDispatchRecord,
  type BilibiliRateLimitConfig,
  type EmaChannelItem,
  type EmaNode,
  type EmaTemporalEnvelope,
} from "./types.js";
import type { BilibiliBrowseFeedOptions, BilibiliBrowseFeedResult } from "./login.js";
import type { BilibiliInspectResult, BilibiliMediaSenseResult } from "./media-sense.js";
import type { BilibiliAuthStatus } from "./world-auth-media.js";

export interface BilibiliRouteHost {
  readonly active: boolean;
  readonly passive: boolean;
  readonly timezone: string;
  readonly env: Record<string, string | undefined>;
  readonly runtimeCtx: EmaCtx | null;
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
  inspectVideo(options: {
    bvid: string;
    trigger?: "user_request" | "idle_wakeup" | "manual_test";
  }): Promise<BilibiliInspectResult & { cached?: boolean }>;
  watchVideoFrames(options: {
    bvid: string;
    maxFrames?: number;
    trigger?: "user_request" | "idle_wakeup" | "manual_test";
  }): Promise<BilibiliMediaSenseResult>;
  listenVideoAudio(options: {
    bvid: string;
    mode?: "clip" | "full";
    clipSeconds?: number;
    startSeconds?: number;
    trigger?: "user_request" | "idle_wakeup" | "manual_test";
  }): Promise<BilibiliMediaSenseResult>;
  interact(ctx: EmaCtx, actor: EmaActor, id: Id, ...args: unknown[]): unknown;
}

export async function dispatchBilibiliActionEndpoint(
  host: BilibiliRouteHost,
  actionName: string,
  body: Record<string, unknown>,
  routeCtx: EmaRouteContext,
): Promise<{
  success: boolean;
  action: string;
  target?: string;
  message?: string;
  dispatchId?: string;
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

  if (actionName.toLowerCase() === "inspect") {
    const bvid = String(body.bvid || body.url || "").trim();
    if (!bvid) throw new Error("Missing required parameter 'bvid' for action 'inspect'");
    const trigger =
      body.trigger === "user_request" || body.trigger === "manual_test"
        ? body.trigger
        : "idle_wakeup";
    const inspectRes = await host.inspectVideo({ bvid, trigger });
    return {
      success: inspectRes.success,
      action: "inspect",
      target: inspectRes.bvid,
      message: inspectRes.message,
      result: inspectRes,
    };
  }

  if (actionName.toLowerCase() === "watch") {
    const bvid = String(body.bvid || body.url || "").trim();
    if (!bvid) throw new Error("Missing required parameter 'bvid' for action 'watch'");
    const trigger =
      body.trigger === "user_request" || body.trigger === "manual_test"
        ? body.trigger
        : "idle_wakeup";
    const maxFrames =
      typeof body.maxFrames === "number" && Number.isFinite(body.maxFrames)
        ? Math.round(body.maxFrames)
        : undefined;
    const watchRes = await host.watchVideoFrames({ bvid, maxFrames, trigger });
    return {
      success: watchRes.success,
      action: "watch",
      target: watchRes.bvid,
      message: watchRes.message,
      result: watchRes,
    };
  }

  if (actionName.toLowerCase() === "listen") {
    const bvid = String(body.bvid || body.url || "").trim();
    if (!bvid) throw new Error("Missing required parameter 'bvid' for action 'listen'");
    const trigger =
      body.trigger === "user_request" || body.trigger === "manual_test"
        ? body.trigger
        : "idle_wakeup";
    const mode = body.mode === "full" ? "full" : "clip";
    const clipSeconds =
      typeof body.clipSeconds === "number" && Number.isFinite(body.clipSeconds)
        ? Math.round(body.clipSeconds)
        : undefined;
    const listenRes = await host.listenVideoAudio({ bvid, mode, clipSeconds, trigger });
    return {
      success: listenRes.success,
      action: "listen",
      target: listenRes.bvid,
      message: listenRes.message,
      result: listenRes,
    };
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

  const actor: EmaActor = (body.actor as EmaActor) || {
    id: (body.actorId as string) || "actor:bilibili-endpoint",
    agentId: host.env.PENGUIN_AGENT_ID || "emafanclub_ema_dev",
    session: (body.session as string) || "session-bilibili-endpoint",
  };

  const dummyCtx: EmaCtx = host.runtimeCtx || {
    router: routeCtx as unknown as any,
    inputBatcher: null as any,
    registry: null as any,
  };

  host.interact(dummyCtx, actor, actionName, body);

  const lastDispatch = host.dispatchesHistory[host.dispatchesHistory.length - 1];

  return {
    success: true,
    action: actionName,
    target: lastDispatch?.target,
    message: lastDispatch?.message,
    dispatchId: lastDispatch?.id,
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
        return dispatchBilibiliActionEndpoint(host, actionName, body, routeCtx);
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
