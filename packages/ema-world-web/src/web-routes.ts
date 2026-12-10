/**
 * @penguinharness/ema-world-web - Action Schema & Router Endpoint Registration
 */

import {
  createTemporalEnvelope,
  type Disposable,
  type EmaActionDoc,
  type EmaChannelItem,
  type EmaCtx,
  type EmaInput,
  type EmaNode,
  type EmaRouteContext,
  type EmaTemporalContext,
  type EmaWorldPart,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import type {
  WebChannel,
  WebClientMetadata,
  WebInboundEventPayload,
  WebOutboundEvent,
  WebSessionPart,
  WebTelemetryData,
  WebTouchData,
} from "./types.js";

export const WEB_WORLD_ACTIONS: ReadonlyArray<EmaActionDoc> = [
  {
    name: "message.post",
    description: "Posts a message to a Web chatroom channel",
    parameters: {
      channelId: {
        type: "string",
        required: false,
        description: "Target chatroom channel ID (default: 'web:chatroom:default')",
        default: "web:chatroom:default",
      },
      message: {
        type: "string",
        required: true,
        description: "Message text content to post to the chatroom channel",
      },
      parentItemId: {
        type: "string",
        required: false,
        description: "Optional message ID being replied to",
      },
    },
    rateLimit: "60/minute",
    example: {
      channelId: "web:chatroom:default",
      message: "你好呀，很高兴在这个时刻遇见你，今天也让我安静地陪在你身边吧。",
    },
  },
  {
    name: "message.reply",
    description: "Replies to a specific message item inside a Web chatroom channel",
    parameters: {
      channelId: {
        type: "string",
        required: false,
        description: "Target chatroom channel ID (default: 'web:chatroom:default')",
        default: "web:chatroom:default",
      },
      parentItemId: {
        type: "string",
        required: true,
        description: "Target message item ID to reply to",
      },
      message: {
        type: "string",
        required: true,
        description: "Reply message text content",
      },
    },
    rateLimit: "60/minute",
    example: {
      channelId: "web:chatroom:default",
      parentItemId: "msg_123",
      message: "收到你的消息啦，我一直在这里听你说。",
    },
  },
];

export interface WebWorldRouteHost {
  readonly routePrefix: string;
  readonly isActive: () => boolean;
  readonly companionId: string;
  readonly companionName: string;
  readonly ownerId: string;
  readonly ownerName: string;
  readonly timezone: string;
  readonly activeSessionsCount: () => number;
  readonly getHistoryItem: (id: string) => EmaInput | WebOutboundEvent | undefined;
  listParts(): EmaWorldPart[];
  getPart(id: string): WebSessionPart | undefined;
  unregisterPart(id: string): boolean;
  normalizePartId(id: string): string;
  extractSessionId(id: string): string;
  getSocialNode(id: string): EmaNode | null;
  listSocialChannels(): WebChannel[];
  getSocialChannel(id: string): WebChannel | null;
  listSocialItems(channelId: string, referenceMs?: number): EmaChannelItem[];
  getSocialItem(id: string, referenceMs?: number): EmaChannelItem | null;
  getSocialItemWithReplies(
    id: string,
    referenceMs?: number,
  ):
    | ({
        context: EmaTemporalContext;
        item: EmaChannelItem;
        replies: EmaChannelItem[];
      } & EmaChannelItem)
    | null;
  listActions(): EmaActionDoc[];
  getAction(name: string): EmaActionDoc | null;
  dispatchActionEndpoint(
    actionName: string,
    body: Record<string, unknown>,
    routeCtx: EmaRouteContext,
  ): {
    success: boolean;
    action: string;
    channelId: string;
    message: string;
    item: EmaChannelItem;
  };
  ingest(payload: WebInboundEventPayload): EmaInput;
  ingestMessage(
    sessionId: string,
    text: string,
    sender?: { id: string; name: string; isOwner?: boolean },
    clientMetadata?: WebClientMetadata,
  ): EmaInput;
  ingestTouch(
    sessionId: string,
    touch: WebTouchData,
    sender?: { id: string; name: string; isOwner?: boolean },
    clientMetadata?: WebClientMetadata,
  ): EmaInput;
  ingestTelemetry(
    sessionId: string,
    telemetry: WebTelemetryData,
    sender?: { id: string; name: string; isOwner?: boolean },
    clientMetadata?: WebClientMetadata,
  ): EmaInput;
  getEventBuffer(sessionId: string): WebOutboundEvent[];
  createSseStream(sessionId: string, lastEventId?: number | string): ReadableStream<Uint8Array>;
}

export function registerWebWorldRoutes(ctx: EmaCtx, host: WebWorldRouteHost): Disposable[] {
  const base = host.routePrefix;
  const routeHandles: Disposable[] = [];

  const serve = (
    routePath: string,
    handler: Parameters<typeof ctx.router.serve>[1],
    desc: string,
  ) => {
    routeHandles.push(ctx.router.serve(routePath, handler, desc));
  };

  serve(
    `${base}`,
    () => ({
      world: "web",
      prefix: base,
      active: host.isActive(),
      companionId: host.companionId,
      companionName: host.companionName,
      activeSessions: host.activeSessionsCount(),
      parts: host.listParts(),
      channels: host.listSocialChannels(),
    }),
    "WebWorld overview and topology status",
  );

  serve(
    `${base}/status`,
    () => ({
      world: "web",
      active: host.isActive(),
      companionId: host.companionId,
      companionName: host.companionName,
      activeSessions: host.activeSessionsCount(),
      channelsCount: host.listSocialChannels().length,
      parts: host.listParts(),
    }),
    "WebWorld health and status summary",
  );

  serve(
    `${base}/parts`,
    () => ({
      world: "web",
      parts: host.listParts(),
    }),
    "WebWorld list of parts/sessions",
  );

  const safeDecode = (raw: string | undefined): string => {
    try {
      return decodeURIComponent(raw || "");
    } catch {
      throw new Error("Malformed URL parameter encoding");
    }
  };

  const parseReferenceMs = (raw: string | null | undefined): number => {
    if (!raw) return Date.now();
    const ms = new Date(raw).getTime();
    if (!Number.isFinite(ms)) {
      throw new Error(`Invalid time parameter: ${raw}`);
    }
    return ms;
  };

  const requirePost = (method: string | undefined): Response | null => {
    if (method && method !== "POST") {
      return new Response(JSON.stringify({ error: "POST required." }), {
        status: 405,
        headers: { "Content-Type": "application/json", Allow: "POST" },
      });
    }
    if (!method) {
      return new Response(JSON.stringify({ error: "POST required." }), {
        status: 405,
        headers: { "Content-Type": "application/json", Allow: "POST" },
      });
    }
    return null;
  };

  serve(
    `${base}/parts/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      const part = host.getPart(id);
      if (!part) throw new Error(`Part not found: ${id}`);
      return part;
    },
    "WebWorld part details",
  );

  serve(
    `${base}/nodes/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      const node = host.getSocialNode(id);
      if (!node) throw new Error(`Node not found: ${id}`);
      return node;
    },
    "WebWorld RFC-0002 social node lookup",
  );

  serve(
    `${base}/channels`,
    () => ({
      channels: host.listSocialChannels(),
    }),
    "WebWorld RFC-0002 list of chatroom channels",
  );

  serve(
    `${base}/channels/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      const channel = host.getSocialChannel(id);
      if (!channel) throw new Error(`Channel not found: ${id}`);
      return channel;
    },
    "WebWorld RFC-0002 channel details",
  );

  serve(
    `${base}/channels/:id/items`,
    (routeCtx) => {
      const rawChannelId = safeDecode(routeCtx.params.id);
      const channel = host.getSocialChannel(rawChannelId);
      if (!channel) throw new Error(`Channel not found: ${rawChannelId}`);

      if (routeCtx.method === "POST") {
        const body = (routeCtx.body || {}) as Record<string, unknown>;
        const content = String(body.content ?? body.message ?? body.text ?? "").trim();
        if (!content) throw new Error("Empty message content");
        const role =
          body.role === "aoi" || body.role === "bot" || body.role === "actor" ? "bot" : "person";
        if (role === "bot") {
          return host.dispatchActionEndpoint(
            "message.post",
            { ...body, channelId: channel.id, message: content },
            routeCtx,
          );
        }
        const senderId = String(body.senderId ?? host.ownerId);
        const senderName = String(body.senderName ?? body.name ?? host.ownerName);
        const input = host.ingest({
          sessionId: host.extractSessionId(channel.id),
          modality: "chat",
          text: content,
          replyTo: typeof body.parentItemId === "string" ? body.parentItemId : undefined,
          sender: { id: senderId, name: senderName, isOwner: true },
        });
        const item = host.getSocialItem(input.id)!;
        return { success: true, channel, item };
      }

      const referenceMs = parseReferenceMs(routeCtx.query?.get("time"));
      const items = host.listSocialItems(channel.id, referenceMs);
      const envelope = createTemporalEnvelope(items, referenceMs, host.timezone);
      return {
        context: envelope.context,
        channel,
        items: envelope.items,
      };
    },
    "WebWorld RFC-0002 channel items read and post",
  );

  serve(
    `${base}/items/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      const referenceMs = parseReferenceMs(routeCtx.query?.get("time"));
      const item = host.getSocialItemWithReplies(id, referenceMs);
      if (!item) throw new Error(`Item not found: ${id}`);
      return item;
    },
    "WebWorld RFC-0002 item lookup with replies",
  );

  serve(
    `${base}/actions`,
    () => ({ actions: host.listActions() }),
    "WebWorld RFC-0002 action schema list",
  );

  serve(
    `${base}/actions/:actionName`,
    (routeCtx) => {
      const actionName = safeDecode(routeCtx.params.actionName);
      if (routeCtx.method === "POST") {
        const body = (routeCtx.body || {}) as Record<string, unknown>;
        return host.dispatchActionEndpoint(actionName, body, routeCtx);
      }
      const doc = host.getAction(actionName);
      if (!doc) throw new Error(`Action not found: ${actionName}`);
      return doc;
    },
    "WebWorld RFC-0002 action introspection and execution",
  );

  serve(
    `${base}/sessions/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      if (routeCtx.method === "DELETE") {
        const removed = host.unregisterPart(id);
        return { success: removed, sessionId: id };
      }
      const part = host.getPart(id);
      if (!part) throw new Error(`Session not found: ${id}`);
      return part;
    },
    "WebWorld session details or deletion",
  );

  serve(
    `${base}/messages/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      const item = host.getHistoryItem(id);
      if (!item) throw new Error(`Message not found: ${id}`);
      return item;
    },
    "WebWorld message lookup",
  );

  serve(
    `${base}/events/:id`,
    (routeCtx) => {
      const id = safeDecode(routeCtx.params.id);
      const item = host.getHistoryItem(id);
      if (!item) throw new Error(`Event not found: ${id}`);
      return item;
    },
    "WebWorld event lookup",
  );

  const handleInputIngest = (routeCtx: { method?: string; body?: unknown }) => {
    const blocked = requirePost(routeCtx.method);
    if (blocked) return blocked;
    const body = (routeCtx.body || {}) as WebInboundEventPayload;
    if (!body.sessionId || !body.modality) {
      throw new Error("Invalid payload: sessionId and modality are required");
    }
    // Never trust caller-supplied `id` over HTTP to prevent cross-session message overwrite.
    const { id: _ignoredId, ...safeBody } = body;
    const input = host.ingest(safeBody);
    return {
      success: true,
      eventId: input.id,
      partId: input.partId,
      batched: true,
    };
  };

  serve(`${base}/input`, handleInputIngest, "WebWorld inbound input ingestion");
  serve(`${base}/events`, handleInputIngest, "WebWorld inbound event ingestion");

  serve(
    `${base}/sessions/:id/messages`,
    (routeCtx) => {
      const blocked = requirePost(routeCtx.method);
      if (blocked) return blocked;
      const sessionId = safeDecode(routeCtx.params.id);
      const body = (routeCtx.body || {}) as {
        text?: string;
        sender?: { id: string; name: string; isOwner?: boolean };
        clientMetadata?: WebClientMetadata;
      };
      const input = host.ingestMessage(
        sessionId,
        body.text || "",
        body.sender,
        body.clientMetadata,
      );
      return { success: true, eventId: input.id, partId: input.partId };
    },
    "WebWorld post chat message to session",
  );

  serve(
    `${base}/sessions/:id/touch`,
    (routeCtx) => {
      const blocked = requirePost(routeCtx.method);
      if (blocked) return blocked;
      const sessionId = safeDecode(routeCtx.params.id);
      const body = (routeCtx.body || {}) as {
        touch?: WebTouchData;
        sender?: { id: string; name: string; isOwner?: boolean };
        clientMetadata?: WebClientMetadata;
      };
      if (!body.touch) throw new Error("Missing touch data payload");
      const input = host.ingestTouch(sessionId, body.touch, body.sender, body.clientMetadata);
      return { success: true, eventId: input.id, partId: input.partId };
    },
    "WebWorld post avatar touch gesture to session",
  );

  serve(
    `${base}/sessions/:id/telemetry`,
    (routeCtx) => {
      const blocked = requirePost(routeCtx.method);
      if (blocked) return blocked;
      const sessionId = safeDecode(routeCtx.params.id);
      const body = (routeCtx.body || {}) as {
        telemetry?: WebTelemetryData;
        sender?: { id: string; name: string; isOwner?: boolean };
        clientMetadata?: WebClientMetadata;
      };
      if (!body.telemetry) throw new Error("Missing telemetry data payload");
      const input = host.ingestTelemetry(
        sessionId,
        body.telemetry,
        body.sender,
        body.clientMetadata,
      );
      return { success: true, eventId: input.id, partId: input.partId };
    },
    "WebWorld post telemetry update to session",
  );

  serve(
    `${base}/sessions/:id/history`,
    (routeCtx) => {
      const sessionId = safeDecode(routeCtx.params.id);
      const buffer = host.getEventBuffer(sessionId);
      return {
        sessionId,
        partId: host.normalizePartId(sessionId),
        count: buffer.length,
        events: buffer,
      };
    },
    "WebWorld session outbound event history",
  );

  const handleSseStream = (sessionId: string, lastEventIdHeader?: string | null) => {
    const stream = host.createSseStream(sessionId, lastEventIdHeader ?? undefined);
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  };

  serve(
    `${base}/stream`,
    (routeCtx) => {
      const sessionId = routeCtx.query.get("session") || "default";
      const lastEventId =
        routeCtx.headers?.get("last-event-id") || routeCtx.query.get("lastEventId");
      return handleSseStream(sessionId, lastEventId);
    },
    "WebWorld SSE stream by query parameter",
  );

  serve(
    `${base}/sessions/:id/stream`,
    (routeCtx) => {
      const sessionId = safeDecode(routeCtx.params.id);
      const lastEventId =
        routeCtx.headers?.get("last-event-id") || routeCtx.query.get("lastEventId");
      return handleSseStream(sessionId, lastEventId);
    },
    "WebWorld SSE stream by session ID",
  );

  return routeHandles;
}
