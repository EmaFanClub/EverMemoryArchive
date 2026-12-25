/**
 * @penguinharness/ema-world-qqbot - Router Endpoints for QQBotWorld
 */

import {
  MINIMAX_VALID_EMOTIONS,
  type Disposable,
  type EmaAttachment,
  type EmaCtx,
  type EmaTtsEmotion,
  type SqliteWorldStore,
  type StoredObserverFace,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import { normalizeFaceSummary } from "./observer.js";
import type { QQBotWorldConfig } from "./world-helpers.js";

export interface QQBotRouteHost {
  readonly config: QQBotWorldConfig;
  readonly store: SqliteWorldStore;
  readonly exposeRouterWebhook: boolean;
  readonly now: () => number;
  readonly isObserverWsConnected: () => boolean;
  getStatus(): Record<string, unknown>;
  getObserverStatus(): Record<string, unknown>;
  verifyObserverToken(headers?: Headers, query?: URLSearchParams, rawBody?: string): boolean;
  ingestObserverPush(
    body: unknown,
    options?: { authenticatedSource?: boolean },
  ): StoredObserverFace[];
  refreshObserverFacesFromWs(options?: { groupId?: string; count?: number }): Promise<number>;
  replyToChannel(
    channelId: string,
    content: string,
    options?: {
      attachment?: EmaAttachment | null;
      voiceText?: string;
      voiceEmotion?: EmaTtsEmotion;
      proactive?: boolean;
      via?: "phone" | "computer";
      replyToMsgId?: string;
    },
  ): Promise<Record<string, unknown>>;
  recallMessage(channelId: string, messageId: string): Promise<void>;
  probeConnection(
    override?: Partial<QQBotWorldConfig>,
  ): Promise<{ ok: boolean; gatewayUrl?: string; error?: string }>;
  reconfigureAndWait(
    next: Partial<QQBotWorldConfig>,
    timeoutMs?: number,
  ): Promise<{ ok: boolean; ready: boolean; error?: string }>;
  handleWebhookRequest(headers: Headers | undefined, rawBody: string | Uint8Array): Promise<Response>;
}

function sanitizeHttpQQBotConfigPatch(raw: unknown): Partial<QQBotWorldConfig> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const patch: Partial<QQBotWorldConfig> = {};
  if (typeof src.appId === "string") patch.appId = src.appId.trim();
  if (typeof src.appSecret === "string") patch.appSecret = src.appSecret;
  if (src.transport === "websocket" || src.transport === "webhook" || src.transport === "passive") {
    patch.transport = src.transport;
  }
  if (typeof src.sandbox === "boolean") patch.sandbox = src.sandbox;
  if (typeof src.defaultPersona === "string") patch.defaultPersona = src.defaultPersona.trim();
  if (typeof src.observerToken === "string") patch.observerToken = src.observerToken.trim();
  if (typeof src.observerWsUrl === "string") patch.observerWsUrl = src.observerWsUrl.trim();
  if (Array.isArray(src.observerGroups)) {
    patch.observerGroups = src.observerGroups
      .filter((g): g is string => typeof g === "string" && g.trim().length > 0)
      .map((g) => g.trim());
  }
  if (src.observerGroupMap && typeof src.observerGroupMap === "object" && !Array.isArray(src.observerGroupMap)) {
    const cleanMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(src.observerGroupMap as Record<string, unknown>)) {
      if (typeof v === "string" && k.trim() && v.trim()) {
        cleanMap[k.trim()] = v.trim();
      }
    }
    patch.observerGroupMap = cleanMap;
  }
  if (typeof src.observerContextMessages === "number" && Number.isFinite(src.observerContextMessages)) {
    patch.observerContextMessages = Math.max(0, Math.min(50, Math.floor(src.observerContextMessages)));
  }
  // Explicitly refuse to accept `appSecretFile` or `dbPath` over HTTP to prevent local file disclosure / DB hijacking.
  return patch;
}

function jsonError(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function registerQQBotWorldRoutes(ctx: EmaCtx, host: QQBotRouteHost): Disposable[] {
  const handles: Disposable[] = [];

  handles.push(
    ctx.router.serve(
      "/world/qqbot",
      () => host.getStatus(),
      "Official QQ Bot world overview and status",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/status",
      () => host.getStatus(),
      "Official QQ Bot connection & configuration status",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/channels",
      () => {
        const now = host.now();
        const channels = host.store.listChannels().map((ch) => {
          const win = host.store.getActiveReplyWindow(ch.channelId, now);
          return {
            ...ch,
            passiveReplyActive: Boolean(win),
            passiveReplyExpiresAt: win?.expiresAt ?? null,
          };
        });
        return { world: "qqbot", channels };
      },
      "List persisted QQ Bot C2C and Group channels",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/channels/:channelId/items",
      (routeCtx) => {
        const channelId = decodeURIComponent(routeCtx.params.channelId || "");
        const limit = Number(routeCtx.query.get("limit") || 30);
        const items = host.store.readRecent(channelId, Number.isFinite(limit) ? limit : 30);
        return { world: "qqbot", channelId, items };
      },
      "Read recent messages for a QQ Bot channel",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/actions/message.post",
      async (routeCtx) => {
        if (routeCtx.method !== "POST") {
          return jsonError(405, { error: "Method not allowed" });
        }
        const body = (routeCtx.body || {}) as {
          channelId?: string;
          message?: string;
          messages?: unknown;
          content?: string;
          delayMs?: unknown;
          attachment?: EmaAttachment;
          voiceText?: string;
          voiceEmotion?: string;
          emotion?: string;
          via?: "phone" | "computer";
          replyToMsgId?: string;
          proactive?: boolean;
        };
        const channelId = String(body.channelId || "").trim();
        const burstMessages = Array.isArray(body.messages)
          ? body.messages.map((m) => String(m ?? "").trim()).filter((m) => m.length > 0)
          : [];
        const text = String(body.message ?? body.content ?? burstMessages[0] ?? "").trim();
        const voiceText = typeof body.voiceText === "string" ? body.voiceText.trim() : "";
        const rawEmotion =
          typeof body.voiceEmotion === "string"
            ? body.voiceEmotion.trim()
            : typeof body.emotion === "string"
              ? body.emotion.trim()
              : "";
        if (!channelId || (!text && burstMessages.length === 0 && !body.attachment && !voiceText)) {
          return jsonError(400, {
            error: "channelId and message (or messages / attachment / voiceText) are required.",
          });
        }
        if (burstMessages.length > 1 && (body.attachment || voiceText)) {
          return jsonError(400, {
            error: "Cannot combine multiple text messages with attachment or voiceText in one call.",
          });
        }
        if (voiceText && body.attachment) {
          return jsonError(400, {
            error: "Cannot pass both voiceText and attachment in the same message.post call.",
          });
        }
        if (body.attachment !== undefined) {
          const validKinds = new Set(["image", "audio", "video", "file", "sticker"]);
          if (
            !body.attachment ||
            typeof body.attachment !== "object" ||
            Array.isArray(body.attachment) ||
            !validKinds.has(body.attachment.kind)
          ) {
            return jsonError(400, {
              error:
                "attachment must be an object with kind in image | audio | video | file | sticker.",
            });
          }
        }
        let voiceEmotion: EmaTtsEmotion | undefined;
        if (rawEmotion) {
          if (!MINIMAX_VALID_EMOTIONS.has(rawEmotion as EmaTtsEmotion)) {
            return jsonError(400, {
              error: `Invalid voiceEmotion '${rawEmotion}'. Expected one of: auto, happy, calm, sad, surprised, angry.`,
            });
          }
          voiceEmotion = rawEmotion as EmaTtsEmotion;
        }
        const replyToMsgId =
          typeof body.replyToMsgId === "string" ? body.replyToMsgId.trim() || undefined : undefined;
        const proactive = body.proactive === true;
        if (body.via !== undefined && body.via !== "phone" && body.via !== "computer")
          return jsonError(400,{error:"Unknown device."});
        if (burstMessages.length > 1) {
          const delayMs =
            typeof body.delayMs === "number" && Number.isFinite(body.delayMs)
              ? Math.max(0, Math.min(5000, Math.round(body.delayMs)))
              : 600;
          const initialInboundCount = Number(
            (host.getStatus() as { inboundCount?: number }).inboundCount ?? 0,
          );
          const sentMessages: string[] = [];
          const messageIds: string[] = [];
          let lastMode: string | undefined;
          let interruptedByInbound = false;
          for (let i = 0; i < burstMessages.length; i++) {
            if (i > 0) {
              if (delayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
              }
              const currentInboundCount = Number(
                (host.getStatus() as { inboundCount?: number }).inboundCount ?? 0,
              );
              if (currentInboundCount > initialInboundCount) {
                interruptedByInbound = true;
                break;
              }
            }
            const res = (await host.replyToChannel(channelId, burstMessages[i], {
              replyToMsgId,
              ...(body.via ? {via:body.via} : {}),
              proactive,
            })) as { mode?: string; messageId?: string };
            sentMessages.push(burstMessages[i]);
            if (typeof res.mode === "string") lastMode = res.mode;
            if (typeof res.messageId === "string" && res.messageId) messageIds.push(res.messageId);
          }
          return {
            ok: true,
            channelId,
            ...(lastMode ? { mode: lastMode } : {}),
            sentCount: sentMessages.length,
            totalCount: burstMessages.length,
            sentMessages,
            messageIds,
            ...(messageIds.length > 0 ? { messageId: messageIds[messageIds.length - 1] } : {}),
            interruptedByInbound,
            ...(interruptedByInbound
              ? { remainingMessages: burstMessages.slice(sentMessages.length) }
              : {}),
          };
        }
        const result = await host.replyToChannel(channelId, text, {
          attachment: body.attachment,
          voiceText: voiceText || undefined,
          voiceEmotion,
          replyToMsgId,
          ...(body.via ? {via:body.via} : {}),
          proactive,
        });
        return { ok: true, channelId, ...result };
      },
      "Send a text, media (image/audio/video/file), or TTS SILK voice message via official QQ Bot API",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/actions/message.recall",
      async (routeCtx) => {
        if (routeCtx.method !== "POST") {
          return jsonError(405, { error: "Method not allowed" });
        }
        if (
          routeCtx.body !== undefined &&
          (typeof routeCtx.body !== "object" ||
            routeCtx.body === null ||
            Array.isArray(routeCtx.body))
        ) {
          return jsonError(400, { error: "JSON object body required." });
        }
        const body = (routeCtx.body || {}) as {
          channelId?: unknown;
          messageId?: unknown;
        };
        if (typeof body.channelId !== "string" || typeof body.messageId !== "string") {
          return jsonError(400, { error: "channelId and messageId must be non-empty strings." });
        }
        const channelId = body.channelId.trim();
        const messageId = body.messageId.trim();
        if (!channelId || !messageId) {
          return jsonError(400, { error: "channelId and messageId are required." });
        }
        await host.recallMessage(channelId, messageId);
        return { ok: true, channelId, messageId, recalled: true };
      },
      "Recall a previously sent C2C or Group QQ Bot message",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/actions/probe",
      async (routeCtx) => {
        if (routeCtx.method !== "POST") {
          return jsonError(405, { error: "Method not allowed" });
        }
        const body = sanitizeHttpQQBotConfigPatch(routeCtx.body);
        return await host.probeConnection(body);
      },
      "Live-verify QQ Bot OAuth2 token exchange and official /gateway reachability",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/actions/reconfigure",
      async (routeCtx) => {
        if (routeCtx.method !== "POST") {
          return jsonError(405, { error: "Method not allowed" });
        }
        const rawBody = (routeCtx.body || {}) as { waitReadyMs?: unknown };
        const patch = sanitizeHttpQQBotConfigPatch(routeCtx.body);
        const waitReadyMs =
          typeof rawBody.waitReadyMs === "number" && rawBody.waitReadyMs >= 0
            ? Math.min(rawBody.waitReadyMs, 15_000)
            : 6_000;
        const result = await host.reconfigureAndWait(patch, waitReadyMs);
        return {
          ok: result.ok,
          error: result.error,
          status: host.getStatus(),
        };
      },
      "Hot-reconfigure QQ Bot credentials/transport and wait briefly for WebSocket READY",
    ),
  );
  if (host.exposeRouterWebhook) {
    handles.push(
      ctx.router.serve(
        "/world/qqbot/webhook",
        async (routeCtx) => {
          // Transport can be switched live; never accept both transports.
          if (host.config.transport !== "webhook") return new Response(null, { status: 404 });
          if (routeCtx.method !== "POST") {
            return jsonError(405, { error: "Method not allowed" });
          }
          if (!routeCtx.rawBodyBytes) {
            return jsonError(500, { error: "Router adapter did not supply raw request body bytes." });
          }
          if (routeCtx.rawBodyBytes.byteLength > 1024 * 1024) return new Response(null, {status: 413});
          return host.handleWebhookRequest(routeCtx.headers, routeCtx.rawBodyBytes);
        },
        "Official QQ Bot HTTPS Webhook endpoint (Ed25519 verified)",
      ),
    );
  }
  handles.push(
    ctx.router.serve(
      "/world/qqbot/observer/push",
      async (routeCtx) => {
        if (routeCtx.method !== "POST") {
          return jsonError(405, { error: "Method not allowed" });
        }
        if (!host.verifyObserverToken(routeCtx.headers, routeCtx.query, routeCtx.rawBody)) {
          return jsonError(401, { error: "Unauthorized observer push token" });
        }
        const faces = host.ingestObserverPush(routeCtx.body, { authenticatedSource: true });
        return {
          ok: true,
          accepted: faces.length,
          faces,
          observer: host.getObserverStatus(),
        };
      },
      "Push-only SnowLuma / OneBot 11 observer event intake for QQ marketface enrichment",
    ),
  );
  handles.push(
    ctx.router.serve(
      "/world/qqbot/observer/faces",
      async (routeCtx) => {
        const afterMessageId =
          routeCtx.query.get("afterMessageId")?.trim() ||
          routeCtx.query.get("after_message_id")?.trim() ||
          undefined;
        const afterTsRaw =
          routeCtx.query.get("afterTimestamp") || routeCtx.query.get("after_timestamp");
        const afterTimestamp =
          afterTsRaw && Number.isFinite(Number(afterTsRaw)) ? Number(afterTsRaw) : undefined;
        const channelId =
          routeCtx.query.get("channel")?.trim() ||
          routeCtx.query.get("channelId")?.trim() ||
          undefined;
        const groupId =
          routeCtx.query.get("groupId")?.trim() ||
          routeCtx.query.get("group_id")?.trim() ||
          undefined;
        const summaryRaw = routeCtx.query.get("summary")?.trim();
        const summary = summaryRaw ? normalizeFaceSummary(summaryRaw) : undefined;
        const limitRaw = Number(routeCtx.query.get("limit") || 30);
        const refresh =
          routeCtx.query.get("refresh") === "1" || routeCtx.query.get("refresh") === "true";

        if (refresh && host.isObserverWsConnected()) {
          await host.refreshObserverFacesFromWs({ groupId }).catch(() => {});
        }

        let result = host.store.queryObserverFacesAfter({
          afterMessageId,
          afterTimestamp,
          channelId,
          summary,
          limit: Number.isFinite(limitRaw) ? limitRaw : 30,
        });
        if (afterMessageId && !result.foundAnchor) {
          return jsonError(404, {
            error: `Message ID '${afterMessageId}' not found in qqbot world store.`,
            afterMessageId,
            observer: host.getObserverStatus(),
          });
        }
        if (!refresh && result.faces.length === 0 && host.isObserverWsConnected()) {
          const added = await host.refreshObserverFacesFromWs({ groupId }).catch(() => 0);
          if (added > 0) {
            result = host.store.queryObserverFacesAfter({
              afterMessageId,
              afterTimestamp,
              channelId,
              summary,
              limit: Number.isFinite(limitRaw) ? limitRaw : 30,
            });
          }
        }
        return {
          world: "qqbot",
          anchorMessageId: result.anchorMessageId ?? null,
          anchorTimestamp: result.anchorTimestamp,
          faces: result.faces,
          observer: host.getObserverStatus(),
        };
      },
      "Query pushed/WS-fetched QQ marketface/sticker events after a given message ID or timestamp",
    ),
  );

  return handles;
}
