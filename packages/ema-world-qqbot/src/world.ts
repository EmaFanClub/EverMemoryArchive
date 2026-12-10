/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot EmaWorld Implementation
 *
 * Implements RFC-0001 / RFC-0002 over Tencent's official QQ Bot Open Platform API:
 * - C2C direct messages (`C2C_MESSAGE_CREATE`) & Group `@` mentions (`GROUP_AT_MESSAGE_CREATE`)
 * - Shared `SqliteWorldStore` persistence (`channels`, `messages`, `cursors`, 60m `reply_windows`)
 * - Dual inbound transport: WebSocket Gateway (default, zero public domain) & HTTPS Ed25519 Webhook
 * - Proactive message guard when no unexpired passive reply window exists
 */

import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  EmaWorld,
  MINIMAX_VALID_EMOTIONS,
  sanitizeTextForMiniMaxTts,
  type Disposable,
  type EmaActor,
  type EmaAttachment,
  type EmaCtx,
  type EmaInput,
  type EmaTtsEmotion,
  type EmaTtsSynthesizer,
  type EmaWorldQQBotConfig,
  type Id,
  type SqliteWorldStore,
  type StoredObserverFace,
  resolveQQBotAppSecret,
} from "@prism-shadow/EverMemoryArchive";
import {
  ObserverGroupContextBuffer,
  extractObserverFacesFromPushPayload,
  extractObserverGroupMessageFromPushPayload,
  extractOfficialMarketFaceLabels,
  normalizeFaceSummary,
  QQBOT_OBSERVER_WAITING_NOTE,
  QQBOT_OFFICIAL_FACE_LIMIT_WARNING,
} from "./observer.js";
import { OneBotWsObserver } from "./observer-ws.js";
import {
  createQQBotTokenManager,
  signQQBotWebhookChallenge,
  verifyQQBotWebhookSignature,
  type QQBotTokenManager,
} from "./auth.js";
import {
  QQBotGatewayClient,
  type QQBotEventEnvelope,
} from "./gateway.js";
import {
  assertValidQQPathSegment,
  createQQBotRestClient,
  validateQQBotAttachmentUpload,
  type QQBotRestClient,
  type QQBotSendResult,
  type ValidatedQQBotAttachment,
} from "./rest.js";

export type QQBotWorldConfig = EmaWorldQQBotConfig;

export interface QQBotWorldOptions {
  config: QQBotWorldConfig;
  store: SqliteWorldStore;
  auth?: QQBotTokenManager;
  rest?: QQBotRestClient;
  webSocketFactory?: (url: string) => WebSocket;
  /** Optional WebSocket factory override for the Forward OneBot WS observer (testing). */
  observerWebSocketFactory?: (url: string) => WebSocket;
  /**
   * Optional list of available persona IDs used by `resolveQQBotTargetPersona`
   * to annotate inbound events with `metadata.targetPersona`.
   */
  importedPersonas?: readonly string[];
  /**
   * Whether to also mount `/world/qqbot/webhook` on `ctx.router` when `transport === "webhook"`.
   * Defaults to `false`: hosted `UseEmaPlugin` sits behind Penguin `auth: "user"`, so public
   * Tencent webhook callbacks should terminate at the dedicated standalone listener
   * (`ema qqbot run --transport webhook`) calling `handleWebhookRequest(...)` directly.
   */
  exposeRouterWebhook?: boolean;
  /** Optional hook fired after an official QQ event is persisted & normalized. */
  onInbound?: (input: EmaInput, envelope: QQBotEventEnvelope) => void | Promise<void>;
  /**
   * Called reactively when a SnowLuma / OneBot observer push arrives AFTER an official
   * `<faceType=4>` message was already ingested, delivering the matched sticker attachment
   * via pure Push (zero timeout / zero pull).
   */
  onObserverFaceLateMatch?: (match: {
    messageId: string;
    channelId: string;
    senderId: string;
    senderName: string;
    summary: string;
    attachment: EmaAttachment;
    timestamp: number;
    targetPersona?: string;
  }) => void | Promise<void>;
  /** Optional error callback for async webhook/gateway dispatch failures. */
  onError?: (err: Error) => void;
  /** Optional clock override for deterministic tests. */
  now?: () => number;
  /** Optional server-side TTS synthesizer (or dynamic getter) for native `.silk` voice bubbles. */
  ttsSynthesizer?: EmaTtsSynthesizer | null;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
}

const PASSIVE_WINDOW_TTL_MS = 60 * 60 * 1000;
const PASSIVE_MAX_REPLIES_PER_MSG = 5;

/**
 * Resolves which imported persona should handle an inbound QQ Bot channel event:
 * 1. Explicit per-openid override in `config.personaByOpenId` (matches either raw openid or full channelId).
 * 2. Explicit `config.defaultPersona`.
 * 3. Sole imported persona when `importedPersonas.length === 1`.
 * 4. Fails closed (throws) when multiple personas exist and none is explicitly selected.
 */
export function resolveQQBotTargetPersona(
  config: Pick<QQBotWorldConfig, "defaultPersona" | "personaByOpenId">,
  channelId: string,
  importedPersonas: readonly string[],
): string {
  const openId = parseQQBotChannelId(channelId)?.openId;
  if (config.personaByOpenId) {
    if (config.personaByOpenId[channelId]) {
      return config.personaByOpenId[channelId];
    }
    if (openId && config.personaByOpenId[openId]) {
      return config.personaByOpenId[openId];
    }
  }
  if (config.defaultPersona && config.defaultPersona.trim()) {
    return config.defaultPersona.trim();
  }
  if (importedPersonas.length === 1) {
    return importedPersonas[0];
  }
  if (importedPersonas.length === 0) {
    throw new Error(
      "[EMA QQBot Routing] No imported persona found. Import or create a persona before routing QQ Bot messages.",
    );
  }
  throw new Error(
    `[EMA QQBot Routing] Multiple personas exist (${importedPersonas.join(", ")}) and no default_persona or persona_by_openid mapping is configured for '${channelId}'.`,
  );
}

export function parseQQBotChannelId(
  channelId: string,
): { scope: "c2c" | "group"; openId: string } | null {
  if (channelId.startsWith("qqbot:c2c:")) {
    const openId = channelId.slice("qqbot:c2c:".length).trim();
    return openId ? { scope: "c2c", openId } : null;
  }
  if (channelId.startsWith("qqbot:group:")) {
    const openId = channelId.slice("qqbot:group:".length).trim();
    return openId ? { scope: "group", openId } : null;
  }
  return null;
}

/**
 * Decodes Tencent QQ Bot inline system-face markup such as
 * `<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">` into readable text like `[呆]`.
 *
 * Official QQ Bot gateways do not send image URLs for built-in QQ faces; the human-readable
 * label is Base64-encoded JSON inside the `ext` attribute (`{"text":"[呆]"}`).
 */
export function decodeQQFaceTags(raw: string): string {
  if (!raw || !raw.includes("<faceType=")) return raw;
  return raw.replace(/<faceType=\d+[^>]*>/g, (tag) => {
    const extMatch = /ext=["']([^"']+)["']/.exec(tag);
    if (extMatch?.[1]) {
      try {
        const decoded = Buffer.from(extMatch[1], "base64").toString("utf-8");
        const parsed = JSON.parse(decoded) as { text?: unknown };
        if (typeof parsed?.text === "string" && parsed.text.trim()) {
          const label = parsed.text.trim();
          return label.startsWith("[") && label.endsWith("]") ? label : `[${label}]`;
        }
      } catch {
        // Fall through to faceId fallback
      }
    }
    const idMatch = /faceId=["']([^"']+)["']/.exec(tag);
    if (idMatch?.[1]?.trim()) {
      return `[QQ表情#${idMatch[1].trim()}]`;
    }
    return "[表情]";
  });
}

function normalizeAttachmentUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return trimmed;
}

function normalizeAttachments(raw: unknown): EmaAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: EmaAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const mime = typeof obj.content_type === "string" ? obj.content_type : undefined;
    let kind: EmaAttachment["kind"] = "file";
    if (mime?.startsWith("image/")) kind = "image";
    else if (mime?.startsWith("audio/") || mime?.includes("silk")) kind = "audio";
    else if (mime?.startsWith("video/")) kind = "video";
    const width = typeof obj.width === "number" && obj.width > 0 ? obj.width : undefined;
    const height = typeof obj.height === "number" && obj.height > 0 ? obj.height : undefined;
    out.push({
      kind,
      url: normalizeAttachmentUrl(obj.url),
      mimeType: mime,
      fileName: typeof obj.filename === "string" ? obj.filename : undefined,
      size: typeof obj.size === "number" ? obj.size : undefined,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export class QQBotWorld extends EmaWorld {
  config: QQBotWorldConfig;
  readonly store: SqliteWorldStore;
  private auth: QQBotTokenManager | null;
  private rest: QQBotRestClient | null;
  private readonly webSocketFactory?: (url: string) => WebSocket;
  private readonly importedPersonas: readonly string[];
  private readonly exposeRouterWebhook: boolean;
  private readonly onInbound?: (input: EmaInput, envelope: QQBotEventEnvelope) => void | Promise<void>;
  private readonly onObserverFaceLateMatch?: QQBotWorldOptions["onObserverFaceLateMatch"];
  private readonly onError?: (err: Error) => void;
  private readonly now: () => number;
  private readonly ttsSynthesizer?: EmaTtsSynthesizer | null;
  private readonly getTtsSynthesizerFn?: () => EmaTtsSynthesizer | null;
  readonly wsObserver: OneBotWsObserver;

  private gateway: QQBotGatewayClient | null = null;
  private ctx: EmaCtx | null = null;
  private lastError: string | null = null;
  private lastDispatchError: string | null = null;
  private readonly proactiveGroupPermissions = new Map<
    string,
    {
      channelId: string;
      status: "allowed" | "denied";
      code: string;
      detectedAt: number;
      guidance: string;
      passiveHintSent: boolean;
    }
  >();
  private readonly liveFlowByChannel = new Map<
    string,
    {
      channelId: string;
      groupOpenId: string;
      lastAtMs: number;
      lastBotReplyMs: number;
      lastOfficialText: string;
      lastBotReplyText: string;
      targetPersona?: string;
      closingCueSeen: boolean;
    }
  >();
  private readonly seenObserverFlowIds = new Set<string>();
  private observerLiveFlowForwardedCount = 0;
  private inboundCount = 0;
  private replyCount = 0;
  private lastInboundSummary: string | null = null;
  private lastInboundAt: number | null = null;
  private lastUnhandledEventType: string | null = null;
  private readyWaiters: Array<(result: { ready: boolean; error?: string }) => void> = [];
  private observerPushCount = 0;
  private warnedNoObserverAtStartup = false;
  private warnedNoObserverOnFace = false;
  private readonly observerContext = new ObserverGroupContextBuffer();

  constructor(options: QQBotWorldOptions) {
    super();
    this.config = options.config;
    this.store = options.store;
    this.webSocketFactory = options.webSocketFactory;
    this.importedPersonas = options.importedPersonas ?? [];
    this.exposeRouterWebhook = options.exposeRouterWebhook === true;
    this.onInbound = options.onInbound;
    this.onObserverFaceLateMatch = options.onObserverFaceLateMatch;
    this.onError = options.onError;
    this.now = options.now ?? (() => Date.now());
    this.ttsSynthesizer = options.ttsSynthesizer ?? null;
    this.getTtsSynthesizerFn = options.getTtsSynthesizer;

    const secret = this.tryResolveSecret();
    this.auth =
      options.auth ??
      (this.config.appId && secret
        ? createQQBotTokenManager({ appId: this.config.appId, appSecret: secret })
        : null);
    this.rest =
      options.rest ??
      (this.auth ? createQQBotRestClient({ auth: this.auth, sandbox: this.config.sandbox }) : null);
    this.wsObserver = new OneBotWsObserver({
      wsUrl: this.config.observerWsUrl,
      accessToken: this.config.observerToken,
      knownGroups: this.config.observerGroups,
      onEvent: (ev) => {
        this.ingestObserverPush(ev);
      },
      onError: (err) => this.onError?.(err),
      webSocketFactory: options.observerWebSocketFactory,
    });
  }

  private tryResolveSecret(): string {
    try {
      return resolveQQBotAppSecret(this.config);
    } catch {
      return "";
    }
  }

  private resolveTtsSynthesizer(): EmaTtsSynthesizer | null {
    return this.getTtsSynthesizerFn ? this.getTtsSynthesizerFn() : (this.ttsSynthesizer ?? null);
  }

  get isConfigured(): boolean {
    return Boolean(this.config.appId && (this.auth || this.rest));
  }

  get gatewayState(): string {
    return this.gateway ? this.gateway.state : "idle";
  }

  start(ctx: EmaCtx): Disposable {
    this.ctx = ctx;
    const handles: Disposable[] = [];

    handles.push(
      ctx.router.serve(
        "/world/qqbot",
        () => this.getStatus(),
        "Official QQ Bot world overview and status",
      ),
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/status",
        () => this.getStatus(),
        "Official QQ Bot connection & configuration status",
      ),
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/channels",
        () => {
          const now = this.now();
          const channels = this.store.listChannels().map((ch) => {
            const win = this.store.getActiveReplyWindow(ch.channelId, now);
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
          const items = this.store.readRecent(channelId, Number.isFinite(limit) ? limit : 30);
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
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const body = (routeCtx.body || {}) as {
            channelId?: string;
            message?: string;
            content?: string;
            attachment?: EmaAttachment;
            voiceText?: string;
            voiceEmotion?: string;
            emotion?: string;
            replyToMsgId?: string;
            proactive?: boolean;
          };
          const channelId = String(body.channelId || "").trim();
          const text = String(body.message ?? body.content ?? "").trim();
          const voiceText = typeof body.voiceText === "string" ? body.voiceText.trim() : "";
          const rawEmotion =
            typeof body.voiceEmotion === "string"
              ? body.voiceEmotion.trim()
              : typeof body.emotion === "string"
                ? body.emotion.trim()
                : "";
          if (!channelId || (!text && !body.attachment && !voiceText)) {
            return new Response(
              JSON.stringify({
                error: "channelId and message (or attachment / voiceText) are required.",
              }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          if (voiceText && body.attachment) {
            return new Response(
              JSON.stringify({
                error: "Cannot pass both voiceText and attachment in the same message.post call.",
              }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          if (body.attachment !== undefined) {
            const validKinds = new Set(["image", "audio", "video", "file", "sticker"]);
            if (
              !body.attachment ||
              typeof body.attachment !== "object" ||
              Array.isArray(body.attachment) ||
              !validKinds.has(body.attachment.kind)
            ) {
              return new Response(
                JSON.stringify({
                  error:
                    "attachment must be an object with kind in image | audio | video | file | sticker.",
                }),
                { status: 400, headers: { "content-type": "application/json" } },
              );
            }
          }
          let voiceEmotion: EmaTtsEmotion | undefined;
          if (rawEmotion) {
            if (!MINIMAX_VALID_EMOTIONS.has(rawEmotion as EmaTtsEmotion)) {
              return new Response(
                JSON.stringify({
                  error: `Invalid voiceEmotion '${rawEmotion}'. Expected one of: auto, happy, calm, sad, surprised, angry.`,
                }),
                { status: 400, headers: { "content-type": "application/json" } },
              );
            }
            voiceEmotion = rawEmotion as EmaTtsEmotion;
          }
          const result = await this.replyToChannel(channelId, text, {
            attachment: body.attachment,
            voiceText: voiceText || undefined,
            voiceEmotion,
            replyToMsgId: typeof body.replyToMsgId === "string" ? body.replyToMsgId.trim() || undefined : undefined,
            proactive: body.proactive === true,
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
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          if (
            routeCtx.body !== undefined &&
            (typeof routeCtx.body !== "object" || routeCtx.body === null || Array.isArray(routeCtx.body))
          ) {
            return new Response(
              JSON.stringify({ error: "JSON object body required." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          const body = (routeCtx.body || {}) as {
            channelId?: unknown;
            messageId?: unknown;
          };
          if (typeof body.channelId !== "string" || typeof body.messageId !== "string") {
            return new Response(
              JSON.stringify({ error: "channelId and messageId must be non-empty strings." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          const channelId = body.channelId.trim();
          const messageId = body.messageId.trim();
          if (!channelId || !messageId) {
            return new Response(
              JSON.stringify({ error: "channelId and messageId are required." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          await this.recallMessage(channelId, messageId);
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
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const body = (routeCtx.body || {}) as Partial<QQBotWorldConfig>;
          return await this.probeConnection(body);
        },
        "Live-verify QQ Bot OAuth2 token exchange and official /gateway reachability",
      ),
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/actions/reconfigure",
        async (routeCtx) => {
          if (routeCtx.method !== "POST") {
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const body = (routeCtx.body || {}) as Partial<QQBotWorldConfig> & {
            waitReadyMs?: number;
          };
          const waitReadyMs =
            typeof body.waitReadyMs === "number" && body.waitReadyMs >= 0
              ? Math.min(body.waitReadyMs, 15_000)
              : 6_000;
          const result = await this.reconfigureAndWait(body, waitReadyMs);
          return {
            ok: result.ok,
            error: result.error,
            status: this.getStatus(),
          };
        },
        "Hot-reconfigure QQ Bot credentials/transport and wait briefly for WebSocket READY",
      ),
    );
    if (this.config.transport === "webhook" && this.exposeRouterWebhook) {
      handles.push(
        ctx.router.serve(
          "/world/qqbot/webhook",
          async (routeCtx) => {
            if (routeCtx.method !== "POST") {
              return new Response(JSON.stringify({ error: "Method not allowed" }), {
                status: 405,
                headers: { "content-type": "application/json" },
              });
            }
            if (!routeCtx.rawBodyBytes) {
              return new Response(
                JSON.stringify({ error: "Router adapter did not supply raw request body bytes." }),
                { status: 500, headers: { "content-type": "application/json" } },
              );
            }
            return await this.handleWebhookRequest(routeCtx.headers, routeCtx.rawBodyBytes);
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
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          if (!this.verifyObserverToken(routeCtx.headers, routeCtx.query, routeCtx.rawBody)) {
            return new Response(JSON.stringify({ error: "Unauthorized observer push token" }), {
              status: 401,
              headers: { "content-type": "application/json" },
            });
          }
          const faces = this.ingestObserverPush(routeCtx.body);
          return {
            ok: true,
            accepted: faces.length,
            faces,
            observer: this.getObserverStatus(),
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
          const refresh = routeCtx.query.get("refresh") === "1" || routeCtx.query.get("refresh") === "true";

          if (refresh && this.wsObserver.isConnected) {
            await this.refreshObserverFacesFromWs({ groupId }).catch(() => {});
          }

          let result = this.store.queryObserverFacesAfter({
            afterMessageId,
            afterTimestamp,
            channelId,
            summary,
            limit: Number.isFinite(limitRaw) ? limitRaw : 30,
          });
          if (afterMessageId && !result.foundAnchor) {
            return new Response(
              JSON.stringify({
                error: `Message ID '${afterMessageId}' not found in qqbot world store.`,
                afterMessageId,
                observer: this.getObserverStatus(),
              }),
              { status: 404, headers: { "content-type": "application/json" } },
            );
          }
          // If no faces matched locally yet and Universal WS is live, actively query history once over WS.
          if (!refresh && result.faces.length === 0 && this.wsObserver.isConnected) {
            const added = await this.refreshObserverFacesFromWs({ groupId }).catch(() => 0);
            if (added > 0) {
              result = this.store.queryObserverFacesAfter({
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
            observer: this.getObserverStatus(),
          };
        },
        "Query pushed/WS-fetched QQ marketface/sticker events after a given message ID or timestamp",
      ),
    );

    this.wsObserver.start();

    if (!this.getObserverStatus().configured && !this.getObserverStatus().active && !this.warnedNoObserverAtStartup) {
      this.warnedNoObserverAtStartup = true;
      console.warn(`[EMA QQBot Warning] ${QQBOT_OFFICIAL_FACE_LIMIT_WARNING}`);
    }

    if (this.config.transport === "websocket" && this.auth && this.rest) {
      this.startGateway();
    }

    return {
      dispose: () => {
        this.wsObserver.dispose();
        if (this.gateway) {
          this.gateway.close();
          this.gateway = null;
        }
        for (const h of handles) {
          h.dispose();
        }
        this.ctx = null;
      },
    };
  }

  interact(ctx: EmaCtx, _actor: EmaActor, id: Id, ...args: unknown[]): Disposable {
    const content = typeof args[0] === "string" ? args[0] : "";
    if (content) {
      void this.replyToChannel(id, content).catch(() => {});
    }
    this.ctx = ctx;
    return { dispose: () => {} };
  }

  /**
   * Accepts an inbound Reverse OneBot 11 Universal WebSocket upgrade from SnowLuma / NapCat
   * (`wsClients` pointing at `/world/qqbot/observer/ws`).
   */
  handleObserverWsUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    return this.wsObserver.handleHttpUpgrade(req, socket, head);
  }

  /**
   * Actively queries `get_group_msg_history` over the live OneBot 11 Universal WebSocket
   * to pull recent group messages (with real `mface` / `image` CDN URLs) into `observer_faces`.
   */
  async refreshObserverFacesFromWs(options: {
    groupId?: string;
    count?: number;
  } = {}): Promise<number> {
    if (!this.wsObserver.isConnected) return 0;
    const wsStatus = this.wsObserver.getStatus();
    const targetGroups = new Set<string>();
    if (options.groupId?.trim()) {
      targetGroups.add(options.groupId.trim());
    } else {
      for (const g of wsStatus.observedGroups) targetGroups.add(g);
      for (const g of this.config.observerGroups ?? []) {
        if (g.trim()) targetGroups.add(g.trim());
      }
      // Also include any groupIds previously seen in observer_faces
      const recent = this.store.queryObserverFacesAfter({ afterTimestamp: 0, limit: 50 });
      for (const f of recent.faces) {
        if (f.groupId) targetGroups.add(f.groupId);
      }
    }
    if (targetGroups.size === 0) return 0;

    let added = 0;
    const nowMs = this.now();
    for (const gid of targetGroups) {
      let messages: Array<Record<string, unknown>>;
      try {
        messages = await this.wsObserver.fetchGroupHistory(gid, { count: options.count ?? 15 });
      } catch {
        continue;
      }
      for (const msg of messages) {
        const normalizedPayload: Record<string, unknown> = {
          ...msg,
          post_type: typeof msg.post_type === "string" ? msg.post_type : "message",
          message_type: typeof msg.message_type === "string" ? msg.message_type : "group",
          group_id: msg.group_id ?? gid,
        };
        this.maybeRecordObserverGroupContext(normalizedPayload, nowMs, true);
        const extracted = extractObserverFacesFromPushPayload(normalizedPayload, nowMs);
        for (const face of extracted) {
          // Deduplicate against already stored rows for the same sourceMsgId + url
          const existing = this.store.findRecentObserverFace({
            summary: face.summary,
            aroundTimestamp: face.eventTime,
            windowMs: 5_000,
          });
          if (existing && existing.url === face.url && existing.sourceMsgId === face.sourceMsgId) {
            continue;
          }
          this.store.recordObserverFace(face, { nowMs });
          added += 1;
        }
      }
    }
    return added;
  }

  /**
   * Called right before an `InputBatcher` batch is dispatched to Gemini:
   *  1. If any message has unenriched `<faceType=4>` labels, enriches them via local observer/WS.
   *  2. If observer group context is explicitly opted in (`observerContextMessages > 0` + explicit
   *     `observerGroupMap`), attaches ephemeral recent chatter from the expiring ring buffer onto
   *     the in-memory dispatch copy ONLY (never persisted to SQLite `messages` or history APIs!).
   */
  async ensureBatchFacesEnriched(batch: ReadonlyArray<EmaInput>): Promise<EmaInput[]> {
    const nowMs = this.now();
    const contextLimit = this.getEffectiveObserverContextLimit();
    let anyNeedsFaceEnrich = false;
    for (const item of batch) {
      const labels = Array.isArray(item.metadata?.rawMarketFaceLabels)
        ? (item.metadata.rawMarketFaceLabels as unknown[]).map(String)
        : [];
      if (labels.length > 0 && (!item.attachments || item.attachments.length === 0)) {
        anyNeedsFaceEnrich = true;
        break;
      }
    }

    let wsRefreshed = false;
    const enriched: EmaInput[] = [];
    for (let idx = 0; idx < batch.length; idx++) {
      const item = batch[idx];
      let nextItem = item;
      if (anyNeedsFaceEnrich) {
        const labels = Array.isArray(item.metadata?.rawMarketFaceLabels)
          ? (item.metadata.rawMarketFaceLabels as unknown[]).map(String)
          : [];
        if (labels.length > 0 && (!item.attachments || item.attachments.length === 0)) {
          const nextAttachments: EmaAttachment[] = [];
          const seenUrls = new Set<string>();
          for (const label of labels) {
            let matched = this.store.findRecentObserverFace({
              summary: label,
              aroundTimestamp: item.timestamp,
              windowMs: 25_000,
              channelId: item.partId,
            });
            if (!matched && !wsRefreshed && this.wsObserver.isConnected) {
              wsRefreshed = true;
              await this.refreshObserverFacesFromWs().catch(() => {});
              matched = this.store.findRecentObserverFace({
                summary: label,
                aroundTimestamp: item.timestamp,
                windowMs: 25_000,
                channelId: item.partId,
              });
            }
            if (matched && !seenUrls.has(matched.url)) {
              seenUrls.add(matched.url);
              this.store.markObserverFaceMatched(matched.seq, item.id);
              const att: EmaAttachment = {
                kind: "sticker",
                url: matched.url,
                mimeType: matched.url.endsWith(".gif") ? "image/gif" : "image/png",
                fileName: `${label}.png`,
                platformRef: matched.packageId
                  ? `mface:${matched.packageId}:${matched.emojiId ?? ""}`
                  : "observer_mface",
              };
              nextAttachments.push(att);
              this.store.appendMessageAttachments(item.id, [att]);
            }
          }
          if (nextAttachments.length > 0) {
            nextItem = { ...nextItem, attachments: nextAttachments };
          }
        }
      }

      // Attach ephemeral observer group context onto the primary dispatch item ONLY (zero SQLite persistence)
      if (idx === 0 && contextLimit > 0) {
        const parsedCh = parseQQBotChannelId(nextItem.partId);
        if (parsedCh?.scope === "group") {
          const obsGroupId = this.resolveObserverGroupIdForOfficialGroup(
            nextItem.partId,
            parsedCh.openId,
          );
          if (obsGroupId) {
            const recent = this.observerContext.getRecent({
              groupId: obsGroupId,
              limit: contextLimit,
              beforeMs: nextItem.timestamp + 2_000,
              nowMs,
              excludeText: nextItem.content,
            });
            if (recent.length > 0) {
              nextItem = {
                ...nextItem,
                metadata: {
                  ...(nextItem.metadata ?? {}),
                  recentGroupContext: recent.map((m) => ({
                    sender: m.senderName,
                    text: m.text,
                    eventTime: m.eventTime,
                  })),
                },
              };
            }
          }
        }
      }

      enriched.push(nextItem);
    }
    return enriched;
  }

  getObserverStatus(): {
    configured: boolean;
    active: boolean;
    pushEndpoint: string;
    wsEndpoint: string;
    queryEndpoint: string;
    pushCount: number;
    cachedFacesCount: number;
    contextEnabled: boolean;
    contextBufferedMessagesCount: number;
    liveFlowForwardedCount: number;
    lastPushAt: number | null;
    ws: ReturnType<OneBotWsObserver["getStatus"]>;
    warning: string | null;
  } {
    const stats = this.store.getObserverStats();
    const ctxEnabled = this.getEffectiveObserverContextLimit() > 0;
    const ctxStats = ctxEnabled ? this.observerContext.getStats(this.now()) : { messageCount: 0 };
    const ws = this.wsObserver.getStatus();
    const configured = Boolean(this.config.observerToken?.trim() || this.config.observerWsUrl?.trim());
    const active = ws.connected || this.observerPushCount > 0 || stats.lastPushAt !== null;
    const warning = active
      ? null
      : configured
        ? QQBOT_OBSERVER_WAITING_NOTE
        : QQBOT_OFFICIAL_FACE_LIMIT_WARNING;
    return {
      configured,
      active,
      pushEndpoint: "/world/qqbot/observer/push",
      wsEndpoint: "/world/qqbot/observer/ws",
      queryEndpoint: "/world/qqbot/observer/faces",
      pushCount: this.observerPushCount,
      cachedFacesCount: stats.cachedFacesCount,
      contextEnabled: ctxEnabled,
      contextBufferedMessagesCount: ctxStats.messageCount,
      liveFlowForwardedCount: this.observerLiveFlowForwardedCount,
      lastPushAt: stats.lastPushAt,
      ws,
      warning,
    };
  }

  /**
   * Observer group chatter capture is strictly opt-in: requires `observerContextMessages > 0`,
   * an explicit `observerGroupMap` allowlist, and an authenticated observer source (`observerToken`
   * or authenticated WS). Setting `observerContextMessages = 0` disables and clears the buffer.
   */
  private getEffectiveObserverContextLimit(): number {
    const raw = this.config.observerContextMessages ?? 0;
    if (!Number.isInteger(raw) || raw <= 0) {
      this.observerContext.clear();
      return 0;
    }
    const allowed = this.getAllowedObserverGroupIds();
    if (allowed.size === 0) {
      this.observerContext.clear();
      return 0;
    }
    return Math.min(raw, 15);
  }

  private getAllowedObserverGroupIds(): Set<string> {
    const allowed = new Set<string>();
    const map = this.config.observerGroupMap;
    if (map && typeof map === "object") {
      for (const target of Object.values(map)) {
        const clean = typeof target === "string" ? target.trim() : "";
        if (clean) allowed.add(clean);
      }
    }
    return allowed;
  }

  private maybeRecordObserverGroupContext(
    body: unknown,
    nowMs: number,
    authenticatedSource: boolean,
  ): void {
    const limit = this.getEffectiveObserverContextLimit();
    if (limit <= 0) return;
    if (!authenticatedSource) return;
    const allowedGroups = this.getAllowedObserverGroupIds();
    if (allowedGroups.size === 0) return;
    const ctxMsg = extractObserverGroupMessageFromPushPayload(body, nowMs);
    if (!ctxMsg || !allowedGroups.has(ctxMsg.groupId)) return;
    this.observerContext.record(ctxMsg, nowMs);
    this.maybeForwardObserverLiveFlow(ctxMsg, body, nowMs);
  }

  private resolveOfficialChannelForObserverGroup(
    observerGroupId: string,
  ): { channelId: string; groupOpenId: string } | null {
    const map = this.config.observerGroupMap;
    if (!map || typeof map !== "object") return null;
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === "string" && v.trim() === observerGroupId) {
        const cleanKey = k.trim();
        if (cleanKey.startsWith("qqbot:group:")) {
          return { channelId: cleanKey, groupOpenId: cleanKey.slice("qqbot:group:".length) };
        }
        return { channelId: `qqbot:group:${cleanKey}`, groupOpenId: cleanKey };
      }
    }
    return null;
  }

  /**
   * QQ Group `@`-free Live-Flow Follow-Up:
   * When a user recently `@`-mentioned the companion in a mapped group (within 8 minutes) and an
   * active passive reply window still has quota, forwards subsequent non-`@` observer messages into
   * `inputBatcher` tagged with `observerFollowUp: true` so the companion can sustain a natural
   * back-and-forth conversation without forcing the user to `@` on every single bubble.
   */
  private maybeForwardObserverLiveFlow(
    ctxMsg: {
      groupId: string;
      userId: string;
      senderName: string;
      text: string;
      messageId: string;
      eventTime: number;
    },
    rawBody: unknown,
    nowMs: number,
  ): void {
    const LIVE_FLOW_WINDOW_MS = 8 * 60_000;
    const mapped = this.resolveOfficialChannelForObserverGroup(ctxMsg.groupId);
    if (!mapped) return;
    const flow = this.liveFlowByChannel.get(mapped.channelId);
    if (!flow || flow.closingCueSeen) return;

    const anchorMs = Math.max(flow.lastAtMs, flow.lastBotReplyMs || 0);
    if (nowMs - anchorMs > LIVE_FLOW_WINDOW_MS) return;

    const raw = (rawBody && typeof rawBody === "object" ? rawBody : {}) as Record<string, any>;
    // Ignore bot's own self-echo
    if (raw.user_id !== undefined && raw.self_id !== undefined && String(raw.user_id) === String(raw.self_id)) {
      return;
    }

    const content = (ctxMsg.text || "").trim();
    if (!content) return;

    // Ignore explicit `@` mentions (already delivered via official QQ Gateway `GROUP_AT_MESSAGE_CREATE`)
    const hasExplicitAtSegment =
      Array.isArray(raw.message) &&
      raw.message.some((seg: any) => seg && typeof seg === "object" && seg.type === "at");
    const rawMsgStr = typeof raw.raw_message === "string" ? raw.raw_message : "";
    if (hasExplicitAtSegment || /\[CQ:at,/i.test(rawMsgStr)) {
      return;
    }

    // Ignore echo of our own outbound reply (within 20s)
    if (
      flow.lastBotReplyText &&
      nowMs - flow.lastBotReplyMs <= 20_000 &&
      content === flow.lastBotReplyText
    ) {
      return;
    }

    // Ignore duplicate of official gateway inbound message (within 8s)
    if (
      flow.lastOfficialText &&
      nowMs - flow.lastAtMs <= 8_000 &&
      content === flow.lastOfficialText
    ) {
      return;
    }

    // Require an active unexpired passive reply window so the companion can reply cleanly without burning proactive quota
    const activeWindow = this.store.getActiveReplyWindow(mapped.channelId, nowMs);
    if (!activeWindow) return;

    const dedupeKey = ctxMsg.messageId
      ? `msg:${ctxMsg.groupId}:${ctxMsg.messageId}`
      : `txt:${ctxMsg.groupId}:${ctxMsg.userId}:${Math.floor(nowMs / 2000)}:${content.slice(0, 40)}`;
    if (this.seenObserverFlowIds.has(dedupeKey)) return;
    this.seenObserverFlowIds.add(dedupeKey);
    if (this.seenObserverFlowIds.size > 300) {
      const oldest = this.seenObserverFlowIds.values().next().value;
      if (oldest) this.seenObserverFlowIds.delete(oldest);
    }

    // If user signals goodbye/busy, forward this final message so she can say goodbye, then close the flow window.
    if (/(晚安|去睡了|睡啦|先去忙|去忙了|忙去了|回头聊|下次聊|拜拜|先撤了|先下了)/i.test(content)) {
      flow.closingCueSeen = true;
    } else {
      flow.lastAtMs = nowMs;
    }

    const obsInput: EmaInput = {
      id: `obs_flow_${ctxMsg.messageId || nowMs}_${crypto.randomBytes(2).toString("hex")}`,
      world: "qqbot",
      partId: mapped.channelId,
      sender: {
        id: `obs:${ctxMsg.userId || "member"}`,
        name: ctxMsg.senderName || "群友",
      },
      content,
      timestamp: nowMs,
      metadata: {
        eventType: "OBSERVER_LIVE_FLOW",
        observerFollowUp: true,
        observerGroupId: ctxMsg.groupId,
        groupOpenId: mapped.groupOpenId,
        ...(flow.targetPersona ? { targetPersona: flow.targetPersona } : {}),
      },
    };

    this.observerLiveFlowForwardedCount += 1;
    this.inboundCount += 1;
    this.lastInboundAt = nowMs;
    this.lastInboundSummary = `[热聊] ${obsInput.sender.name}: ${obsInput.content.slice(0, 44)}`;
    this.ctx?.inputBatcher.push(obsInput);
    if (this.onInbound) {
      const hook = this.onInbound;
      setImmediate(() => {
        void Promise.resolve()
          .then(async () => {
            await hook(obsInput, {
              eventType: "OBSERVER_LIVE_FLOW",
              data: { group_openid: mapped.groupOpenId, content, observer: true },
            });
            this.lastDispatchError = null;
          })
          .catch((err) => {
            this.lastDispatchError = formatFriendlyQQBotError(err);
            this.onError?.(err instanceof Error ? err : new Error(String(err)));
          });
      });
    }
  }

  /**
   * Strictly maps an official QQ Bot `group_openid` (or `qqbot:group:<openid>`) to a OneBot
   * numeric `group_id` via the explicit `observerGroupMap` allowlist ONLY.
   * Always fails closed (`null`) if no explicit mapping exists — never guesses group equivalence.
   */
  private resolveObserverGroupIdForOfficialGroup(
    channelId: string,
    groupOpenId: string,
  ): string | null {
    const map = this.config.observerGroupMap;
    if (!map) return null;
    if (Object.hasOwn(map, channelId) && map[channelId].trim()) {
      return map[channelId].trim();
    }
    if (groupOpenId && Object.hasOwn(map, groupOpenId) && map[groupOpenId].trim()) {
      return map[groupOpenId].trim();
    }
    return null;
  }

  private verifyObserverToken(
    headers?: Headers,
    query?: URLSearchParams,
    rawBody?: string,
  ): boolean {
    const expected = this.config.observerToken?.trim();
    if (!expected) return true;

    // 1. Standard OneBot 11 / SnowLuma HTTP POST HMAC-SHA1 signature (`X-Signature: sha1=<hex>`)
    const sigHeader = headers?.get("x-signature")?.trim() || "";
    if (sigHeader.toLowerCase().startsWith("sha1=") && typeof rawBody === "string") {
      const providedHex = sigHeader.slice(5).trim().toLowerCase();
      const expectedHex = crypto
        .createHmac("sha1", expected)
        .update(rawBody, "utf8")
        .digest("hex");
      const a = Buffer.from(providedHex, "utf8");
      const b = Buffer.from(expectedHex, "utf8");
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return true;
      }
      return false;
    }

    // 2. Direct Bearer / X-Observer-Token / access_token query auth
    const authHeader = headers?.get("authorization") || "";
    const bearer = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const provided =
      bearer ||
      headers?.get("x-observer-token")?.trim() ||
      query?.get("access_token")?.trim() ||
      query?.get("token")?.trim() ||
      "";
    if (!provided) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /**
   * Ingests a pushed SnowLuma / OneBot 11 / custom observer face payload (zero pull, zero timeout),
   * persists extracted faces into `observer_faces`, and immediately enriches any recently arrived
   * official `<faceType=4>` message whose SnowLuma push landed slightly later.
   */
  ingestObserverPush(body: unknown): StoredObserverFace[] {
    const nowMs = this.now();
    this.observerPushCount += 1;
    // Require configured observerToken or active WS observer before capturing any group chatter text.
    const authenticatedSource = Boolean(this.config.observerToken?.trim() || this.wsObserver.isConnected);
    this.maybeRecordObserverGroupContext(body, nowMs, authenticatedSource);
    const extracted = extractObserverFacesFromPushPayload(body, nowMs);
    const saved: StoredObserverFace[] = [];
    for (const face of extracted) {
      const record = this.store.recordObserverFace(face, { nowMs });
      saved.push(record);

      // Pure Push late-enrichment: if the official QQ Bot message arrived first (0ms wait),
      // immediately patch its stored & queued attachments now that the real CDN URL has arrived.
      const pendingMsg = this.store.findRecentUnmatchedFaceMessage({
        summary: record.summary,
        aroundTimestamp: record.eventTime,
        windowMs: 20_000,
        url: record.url,
      });
      if (pendingMsg) {
        const attachment: EmaAttachment = {
          kind: "sticker",
          url: record.url,
          mimeType: record.url.endsWith(".gif") ? "image/gif" : "image/png",
          fileName: `${record.summary}.png`,
          platformRef: record.packageId
            ? `mface:${record.packageId}:${record.emojiId ?? ""}`
            : "observer_mface",
        };
        this.store.appendMessageAttachments(pendingMsg.itemId, [attachment]);
        this.store.markObserverFaceMatched(record.seq, pendingMsg.itemId);
        record.matchedMsgId = pendingMsg.itemId;
        if (this.onObserverFaceLateMatch) {
          Promise.resolve(
            this.onObserverFaceLateMatch({
              messageId: pendingMsg.itemId,
              channelId: pendingMsg.channelId,
              senderId: pendingMsg.senderId,
              senderName: pendingMsg.senderName,
              summary: record.summary,
              attachment,
              timestamp: record.eventTime,
              targetPersona: pendingMsg.targetPersona,
            }),
          ).catch((err) => {
            console.error("[EMA QQBot] Error in onObserverFaceLateMatch:", err);
          });
        }
      }
    }
    return saved;
  }

  getStatus(): Record<string, unknown> {
    const nowMs = this.now();
    const observer = this.getObserverStatus();
    const gatewayHealth = this.gateway ? this.gateway.getHealth(nowMs) : null;
    const alerts: Array<{
      source: "gateway" | "observer" | "permission";
      severity: "warning" | "critical";
      message: string;
      code?: string;
      channelId?: string;
    }> = [];
    if (gatewayHealth?.alert && gatewayHealth.severity !== "ok") {
      alerts.push({
        source: "gateway",
        severity: gatewayHealth.severity,
        message: gatewayHealth.alert,
      });
    }
    if (observer.ws.health !== "ok") {
      alerts.push({
        source: "observer",
        severity: observer.ws.health,
        message: `OneBot WS 观察者已断连 ${Math.round(observer.ws.disconnectedDurationMs / 1000)}s（重连失败 ${observer.ws.consecutiveFailures} 次）。`,
      });
    }
    for (const perm of this.proactiveGroupPermissions.values()) {
      if (perm.status === "denied") {
        alerts.push({
          source: "permission",
          severity: "warning",
          code: perm.code,
          channelId: perm.channelId,
          message: `群主动发言权限未开启（${perm.code}）：${perm.guidance}`,
        });
      }
    }
    const warnings = [
      ...(observer.warning ? [observer.warning] : []),
      ...alerts.map((a) => a.message),
    ];
    return {
      world: "qqbot",
      configured: this.isConfigured,
      appId: this.config.appId || "",
      transport: this.config.transport,
      sandbox: this.config.sandbox,
      gatewayState: this.gatewayState,
      gatewayHealth,
      dispatchMode: this.onInbound ? "active-hook" : "storage-and-routes",
      defaultPersona: this.config.defaultPersona || null,
      channelsCount: this.store.listChannels().length,
      inboundCount: this.inboundCount,
      replyCount: this.replyCount,
      lastInboundSummary: this.lastInboundSummary,
      lastInboundAt: this.lastInboundAt,
      lastUnhandledEventType: this.lastUnhandledEventType,
      lastError: this.lastError,
      lastDispatchError: this.lastDispatchError,
      voiceCapable: Boolean(this.resolveTtsSynthesizer()?.isConfigured),
      proactiveGroupPermissions: [...this.proactiveGroupPermissions.values()].map((p) => ({
        channelId: p.channelId,
        status: p.status,
        code: p.code,
        detectedAt: p.detectedAt,
        guidance: p.guidance,
      })),
      observer,
      alerts,
      warnings,
    };
  }

  private settleReadyWaiters(result: { ready: boolean; error?: string }): void {
    const waiters = this.readyWaiters.splice(0, this.readyWaiters.length);
    for (const resolve of waiters) {
      resolve(result);
    }
  }

  private startGateway(): void {
    if (!this.auth || !this.rest) return;
    if (this.gateway) {
      this.gateway.close();
      this.gateway = null;
    }
    this.gateway = new QQBotGatewayClient({
      auth: this.auth,
      rest: this.rest,
      webSocketFactory: this.webSocketFactory,
      now: this.now,
      onStateChange: (state) => {
        if (state === "ready") {
          this.lastError = null;
          this.settleReadyWaiters({ ready: true });
        } else if (state === "closed") {
          this.settleReadyWaiters({ ready: false, error: this.lastError || "WebSocket 连接已关闭" });
        }
      },
      onError: (err) => {
        this.lastError = formatFriendlyQQBotError(err);
        this.onError?.(err);
        // Surface terminal close errors immediately to any awaiting reconfigure() call.
        if (this.gateway?.state === "closed") {
          this.settleReadyWaiters({ ready: false, error: this.lastError });
        }
      },
      onEvent: async (env) => {
        await this.handleInboundEvent(env);
      },
    });
    void this.gateway.connect();
  }

  /**
   * Live-probes Tencent OAuth2 token exchange and official `/gateway` reachability
   * without mutating the running gateway or exposing `appSecret`.
   */
  async probeConnection(
    override: Partial<QQBotWorldConfig> = {},
  ): Promise<{ ok: boolean; gatewayUrl?: string; error?: string }> {
    const candidate: QQBotWorldConfig = {
      ...this.config,
      ...override,
      appId: typeof override.appId === "string" ? override.appId.trim() : this.config.appId,
      sandbox: override.sandbox !== undefined ? Boolean(override.sandbox) : this.config.sandbox,
    };
    let secret = "";
    try {
      secret = resolveQQBotAppSecret(candidate);
    } catch (err) {
      return { ok: false, error: formatFriendlyQQBotError(err) };
    }
    if (!candidate.appId || !secret) {
      return { ok: false, error: "请填写完整的 AppID 和 AppSecret。" };
    }
    try {
      const auth =
        !override.appId && !override.appSecret && !override.appSecretFile && this.auth
          ? this.auth
          : createQQBotTokenManager({ appId: candidate.appId, appSecret: secret });
      const rest =
        !override.appId &&
        !override.appSecret &&
        !override.appSecretFile &&
        override.sandbox === undefined &&
        this.rest
          ? this.rest
          : createQQBotRestClient({ auth, sandbox: candidate.sandbox });
      await auth.getAccessToken();
      const gatewayUrl = await rest.getGatewayUrl();
      return { ok: true, gatewayUrl };
    } catch (err) {
      return { ok: false, error: formatFriendlyQQBotError(err) };
    }
  }

  /**
   * Hot-reconfigures credentials, transport, and persona routing at runtime and
   * reconnects the WebSocket Gateway immediately with zero host restart.
   */
  reconfigure(next: Partial<QQBotWorldConfig>): void {
    const prevSecret = this.tryResolveSecret();
    const nextConfig: QQBotWorldConfig = {
      ...this.config,
      ...next,
      appId: typeof next.appId === "string" ? next.appId.trim() : this.config.appId,
      transport: next.transport ?? this.config.transport,
      sandbox: next.sandbox !== undefined ? Boolean(next.sandbox) : this.config.sandbox,
      defaultPersona:
        next.defaultPersona !== undefined ? next.defaultPersona : this.config.defaultPersona,
    };
    let nextSecret = "";
    try {
      nextSecret = resolveQQBotAppSecret(nextConfig);
    } catch {
      nextSecret = "";
    }

    const transportChanged =
      nextConfig.appId !== this.config.appId ||
      nextSecret !== prevSecret ||
      nextConfig.transport !== this.config.transport ||
      nextConfig.sandbox !== this.config.sandbox;

    this.config = nextConfig;
    this.lastDispatchError = null;

    // Fast path: rebinding defaultPersona/aliases while the same gateway is already live.
    if (!transportChanged && this.gateway && this.gateway.state === "ready") {
      return;
    }

    this.settleReadyWaiters({ ready: false, error: "reconfigured" });
    if (this.gateway) {
      this.gateway.close();
      this.gateway = null;
    }
    this.lastError = null;

    this.auth =
      this.config.appId && nextSecret
        ? createQQBotTokenManager({ appId: this.config.appId, appSecret: nextSecret })
        : null;
    this.rest = this.auth
      ? createQQBotRestClient({ auth: this.auth, sandbox: this.config.sandbox })
      : null;

    if (this.ctx && this.config.transport === "websocket" && this.auth && this.rest) {
      this.startGateway();
    }
  }

  /**
   * Reconfigures and (in WebSocket mode) waits up to `timeoutMs` for Tencent's `READY` event
   * or an immediate terminal close error so Studio UI displays real online status right away.
   */
  async reconfigureAndWait(
    next: Partial<QQBotWorldConfig>,
    timeoutMs = 6_000,
  ): Promise<{ ok: boolean; ready: boolean; error?: string }> {
    this.reconfigure(next);
    if (this.config.transport !== "websocket" || !this.gateway) {
      return { ok: true, ready: false };
    }
    if (this.gateway.state === "ready") {
      return { ok: true, ready: true };
    }
    if (timeoutMs <= 0) {
      return { ok: true, ready: false };
    }

    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.readyWaiters.indexOf(onSettled);
        if (idx >= 0) this.readyWaiters.splice(idx, 1);
        resolve({
          ok: !this.lastError,
          ready: this.gateway?.state === "ready",
          error: this.lastError ?? undefined,
        });
      }, timeoutMs);

      const onSettled = (res: { ready: boolean; error?: string }) => {
        clearTimeout(timer);
        resolve({
          ok: res.ready,
          ready: res.ready,
          error: res.error,
        });
      };
      this.readyWaiters.push(onSettled);
    });
  }

  /**
   * Handles an inbound official QQ Bot HTTP Webhook payload:
   * - `op: 13`: strictly validates `event_ts` (digits) + `plain_token` (`[A-Za-z0-9._-]`) so the
   *   signed domain is mathematically disjoint from `op: 0` JSON objects, and returns `{ plain_token, signature }`.
   * - `op: 0`: verifies `X-Signature-Ed25519` + `X-Signature-Timestamp` against exact wire bytes
   *   fail-closed (`401` on failure), persists durably in SQLite, returns `{ op: 12, d: 0 }` immediately,
   *   and runs async `onInbound` hook outside the webhook ACK path.
   */
  async handleWebhookRequest(
    headers: Headers | undefined,
    rawBody: string | Uint8Array,
  ): Promise<Response> {
    const secret = this.tryResolveSecret();
    if (!secret) {
      return new Response(JSON.stringify({ error: "QQ Bot appSecret is not configured." }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }

    const rawBytes = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
    const bodyText =
      typeof rawBody === "string"
        ? rawBody
        : Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength).toString("utf8");

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON webhook payload." }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return new Response(JSON.stringify({ error: "Webhook payload must be a JSON object." }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    const payload = parsed as {
      op?: number;
      d?: Record<string, unknown>;
      t?: string;
      s?: number;
      id?: string;
    };

    if (payload.op === 13) {
      const plainToken = typeof payload.d?.plain_token === "string" ? payload.d.plain_token : "";
      const eventTs = typeof payload.d?.event_ts === "string" ? payload.d.event_ts : "";
      if (!/^\d{1,20}$/.test(eventTs) || !/^[A-Za-z0-9._-]{1,256}$/.test(plainToken)) {
        return new Response(JSON.stringify({ error: "Invalid plain_token or event_ts." }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      const signed = signQQBotWebhookChallenge(secret, eventTs, plainToken);
      return new Response(JSON.stringify(signed), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    const sig = headers?.get("x-signature-ed25519") ?? headers?.get("X-Signature-Ed25519");
    const ts = headers?.get("x-signature-timestamp") ?? headers?.get("X-Signature-Timestamp");
    if (!verifyQQBotWebhookSignature(secret, ts, rawBytes, sig)) {
      return new Response(JSON.stringify({ error: "Invalid Ed25519 webhook signature." }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }

    if (payload.op === 0 && typeof payload.t === "string" && payload.d) {
      await this.handleInboundEvent({
        eventType: payload.t,
        eventId: typeof payload.id === "string" ? payload.id : undefined,
        seq: typeof payload.s === "number" ? payload.s : null,
        data: payload.d,
      });
    }

    return new Response(JSON.stringify({ op: 12, d: 0 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  /**
   * Normalizes an official `C2C_MESSAGE_CREATE`, `GROUP_AT_MESSAGE_CREATE`, or
   * `GROUP_MESSAGE_CREATE` (full group messages when enabled in QQ Open Platform) event
   * into `EmaInput`, atomically persists channel/message/cursor/reply-window in
   * `SqliteWorldStore`, and pushes newly accepted messages into `ctx.inputBatcher`.
   */
  async handleInboundEvent(envelope: QQBotEventEnvelope): Promise<EmaInput | null> {
    const { eventType, data } = envelope;
    if (eventType === "GROUP_MSG_REJECT" || eventType === "GROUP_MSG_RECEIVE") {
      const gId = typeof data.group_openid === "string" ? data.group_openid.trim() : "";
      if (gId) {
        const chId = `qqbot:group:${gId}`;
        if (eventType === "GROUP_MSG_REJECT") {
          const prev = this.proactiveGroupPermissions.get(chId);
          this.proactiveGroupPermissions.set(chId, {
            channelId: chId,
            status: "denied",
            code: "GROUP_MSG_REJECT",
            detectedAt: this.now(),
            guidance: "群主已关闭主动发言推送，请在手机 QQ 群成员列表中点开机器人资料卡 -> 右上角设置 -> 开启「机器人主动在群聊内发言」开关",
            passiveHintSent: prev?.passiveHintSent ?? false,
          });
        } else {
          this.proactiveGroupPermissions.set(chId, {
            channelId: chId,
            status: "allowed",
            code: "GROUP_MSG_RECEIVE",
            detectedAt: this.now(),
            guidance: "群主已开启机器人主动发言权限",
            passiveHintSent: false,
          });
        }
      }
      return null;
    }

    if (eventType === "FRIEND_ADD") {
      const author =
        data.author && typeof data.author === "object"
          ? (data.author as Record<string, unknown>)
          : {};
      const openId =
        [data.openid, data.user_openid, author.user_openid]
          .map((v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : ""))
          .find((v) => v.length > 0) ?? "";
      if (openId) {
        const channelId = `qqbot:c2c:${openId}`;
        const nowMs = this.now();
        this.store.upsertChannel({
          channelId,
          kind: "c2c",
          title: this.config.aliases?.[openId] || openId,
          updatedAt: nowMs,
        });
      }
      return null;
    }

    const isGroup =
      eventType === "GROUP_AT_MESSAGE_CREATE" || eventType === "GROUP_MESSAGE_CREATE";
    if (eventType !== "C2C_MESSAGE_CREATE" && !isGroup) {
      if (eventType && eventType !== "READY" && eventType !== "RESUMED") {
        this.lastUnhandledEventType = eventType;
      }
      return null;
    }

    const msgId = typeof data.id === "string" ? data.id : "";
    const rawContent = typeof data.content === "string" ? data.content.trim() : "";
    const content = decodeQQFaceTags(rawContent);
    const author = (data.author && typeof data.author === "object"
      ? data.author
      : {}) as Record<string, unknown>;

    const userOpenId = String(
      author.member_openid ?? author.user_openid ?? author.id ?? "",
    ).trim();
    const groupOpenId = isGroup ? String(data.group_openid ?? data.group_id ?? "").trim() : "";

    if (!msgId || !userOpenId || (isGroup && !groupOpenId)) {
      return null;
    }

    const channelId = isGroup ? `qqbot:group:${groupOpenId}` : `qqbot:c2c:${userOpenId}`;
    const senderName = this.config.aliases?.[userOpenId] || userOpenId;
    const channelTitle = isGroup
      ? this.config.aliases?.[groupOpenId] || `QQ Group ${groupOpenId.slice(0, 8)}`
      : senderName;
    const nowMs = this.now();
    const timestamp =
      typeof data.timestamp === "string" && !Number.isNaN(Date.parse(data.timestamp))
        ? Date.parse(data.timestamp)
        : nowMs;

    let targetPersona: string | undefined;
    if (
      this.config.defaultPersona ||
      this.config.personaByOpenId ||
      this.importedPersonas.length > 0
    ) {
      try {
        targetPersona = resolveQQBotTargetPersona(this.config, channelId, this.importedPersonas);
      } catch {
        targetPersona = undefined;
      }
    }

    const baseAttachments = normalizeAttachments(data.attachments) ?? [];
    const marketFaceLabels = extractOfficialMarketFaceLabels(rawContent);
    let faceEnrichmentWarning: string | undefined;

    if (marketFaceLabels.length > 0) {
      const obsStatus = this.getObserverStatus();
      const matchedUrls = new Set<string>(
        baseAttachments.map((a) => a.url).filter((u): u is string => Boolean(u)),
      );

      for (const label of marketFaceLabels) {
        // Pure 0ms synchronous check: if SnowLuma already pushed the real URL, attach immediately.
        // If SnowLuma pushes slightly later, `ingestObserverPush` delivers it reactively via Push
        // (patching the pending InputBatcher row in-place or pushing a late attachment event) with ZERO timeout!
        const matched = this.store.findRecentObserverFace({
          summary: label,
          aroundTimestamp: timestamp,
          windowMs: 20_000,
          channelId,
        });
        if (matched && !matchedUrls.has(matched.url)) {
          matchedUrls.add(matched.url);
          this.store.markObserverFaceMatched(matched.seq, msgId);
          baseAttachments.push({
            kind: "sticker",
            url: matched.url,
            mimeType: matched.url.endsWith(".gif") ? "image/gif" : "image/png",
            fileName: `${label}.png`,
            platformRef: matched.packageId
              ? `mface:${matched.packageId}:${matched.emojiId ?? ""}`
              : "observer_mface",
          });
        } else if (!matched && !obsStatus.active && !obsStatus.configured) {
          faceEnrichmentWarning = QQBOT_OFFICIAL_FACE_LIMIT_WARNING;
          if (!this.warnedNoObserverOnFace) {
            this.warnedNoObserverOnFace = true;
            console.warn(
              `[EMA QQBot Warning] 收到官方协议脱敏表情 ${label}，但未检测到 SnowLuma/OneBot Push 监听器：${QQBOT_OFFICIAL_FACE_LIMIT_WARNING}`,
            );
          }
        }
      }
    }

    let permissionHint: string | undefined;
    if (isGroup) {
      const perm = this.proactiveGroupPermissions.get(channelId);
      if (perm && perm.status === "denied" && !perm.passiveHintSent) {
        perm.passiveHintSent = true;
        permissionHint = `（系统一次性提醒：之前在本群主动冒泡时因腾讯权限限制 ${perm.code} 被拦下，你可以在本轮回复里顺口自然提一句，请群主在手机 QQ 点开你的机器人资料卡 -> 右上角设置 -> 打开「机器人主动在群聊内发言」开关，之后不必重复提醒。）`;
      }
    }

    const input: EmaInput = {
      id: msgId,
      world: "qqbot",
      partId: channelId,
      sender: {
        id: userOpenId,
        name: senderName,
      },
      content,
      timestamp,
      attachments: baseAttachments.length > 0 ? baseAttachments : undefined,
      metadata: {
        eventType,
        groupOpenId: isGroup ? groupOpenId : undefined,
        userOpenId,
        ...(marketFaceLabels.length > 0 ? { rawMarketFaceLabels: marketFaceLabels } : {}),
        ...(targetPersona ? { targetPersona } : {}),
        ...(faceEnrichmentWarning ? { faceEnrichmentWarning } : {}),
        ...(permissionHint ? { permissionHint } : {}),
      },
    };

    const { inserted } = this.store.ingestInboundMessage(
      {
        channelId,
        kind: isGroup ? "group" : "c2c",
        title: channelTitle,
        updatedAt: timestamp,
      },
      input,
      {
        ttlMs: PASSIVE_WINDOW_TTL_MS,
        maxReplies: PASSIVE_MAX_REPLIES_PER_MSG,
        nowMs,
      },
    );

    if (inserted) {
      this.inboundCount += 1;
      this.lastInboundAt = nowMs;
      this.lastInboundSummary = `${input.sender.name}: ${input.content.slice(0, 48)}`;
      if (isGroup && groupOpenId) {
        const prevFlow = this.liveFlowByChannel.get(channelId);
        this.liveFlowByChannel.set(channelId, {
          channelId,
          groupOpenId,
          lastAtMs: nowMs,
          lastBotReplyMs: prevFlow?.lastBotReplyMs ?? 0,
          lastOfficialText: content.trim(),
          lastBotReplyText: prevFlow?.lastBotReplyText ?? "",
          targetPersona,
          closingCueSeen: false,
        });
      }
      this.ctx?.inputBatcher.push(input);
      if (this.onInbound) {
        // Durable SQLite persistence is the transport completion boundary for both WebSocket
        // and Webhook; schedule onInbound asynchronously so slow hooks or synchronous throws
        // never stall WebSocket ingestion or fail an already-committed Webhook ACK.
        const hook = this.onInbound;
        setImmediate(() => {
          void Promise.resolve()
            .then(async () => {
              await hook(input, envelope);
              this.lastDispatchError = null;
            })
            .catch((err) => {
              this.lastDispatchError = formatFriendlyQQBotError(err);
              this.onError?.(err instanceof Error ? err : new Error(String(err)));
            });
        });
      }
    }
    return input;
  }

  async recallMessage(channelId: string, messageId: string): Promise<void> {
    if (!this.rest) {
      throw new Error("[EMA QQBot] Cannot recall message: appId/appSecret is not configured.");
    }
    const parsed = parseQQBotChannelId(channelId);
    if (!parsed) {
      throw new Error(
        `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`,
      );
    }
    const safeOpenId = assertValidQQPathSegment(parsed.openId, "channel openId");
    const safeMsgId = assertValidQQPathSegment(messageId, "messageId");

    // Ownership & channel-binding gate: only allow recalling an outbound message that THIS bot
    // actually sent in THIS exact channel (with a real persisted platform ID) and hasn't recalled yet.
    const existing = this.store.getChannelMessageById(channelId, safeMsgId);
    const expectedBotSender = `bot:${this.config.appId || "qqbot"}`;
    if (
      !existing ||
      existing.metadata?.direction !== "outbound" ||
      existing.sender.id !== expectedBotSender
    ) {
      throw new Error(
        "[EMA QQBot] Refusing recall: messageId is not an outbound message sent by this bot in the target channel.",
      );
    }
    if (existing.metadata?.recalled === true) {
      throw new Error("[EMA QQBot] Message has already been recalled.");
    }

    if (parsed.scope === "group") {
      await this.rest.recallGroupMessage(safeOpenId, safeMsgId);
    } else {
      await this.rest.recallC2CMessage(safeOpenId, safeMsgId);
    }
    this.store.markMessageRecalled(channelId, safeMsgId, this.now());
  }

  /**
   * Sends a message to a `qqbot:c2c:<openid>` or `qqbot:group:<group_openid>` channel.
   *
   * Strict ordering (sol-reviewed):
   * 1. Pure local validation (channel, attachment Base64/URL XOR & <= 5 MiB, TTS config & fail-closed
   *    private-block sanitization, audio-no-text, audio passive-only gate).
   * 2. Atomic SQLite reservation (`consumeReplyWindow` or `reserveDailyQuota`) BEFORE paying for TTS
   *    or uploading media — prevents concurrent races on the last passive slot from double-calling TTS.
   * 3. TTS synthesis (if `voiceText`) -> QQ REST upload & send -> verify positive platform `result.id`.
   * 4. Persist strictly projected outbound record (no Base64, no unverified client paths/hashes) in an
   *    isolated try/catch so a logging failure never masks a platform-sent message.
   */
  async replyToChannel(
    channelId: string,
    content: string,
    options: {
      attachment?: EmaAttachment | null;
      voiceText?: string;
      voiceEmotion?: EmaTtsEmotion;
      proactive?: boolean;
      replyToMsgId?: string;
    } = {},
  ): Promise<{
    mode: "passive" | "proactive";
    result: QQBotSendResult;
    logPersisted: boolean;
    voice?: { durationMs: number; bytes: number; sanitizedText: string; provider: string };
  }> {
    if (!this.rest) {
      throw new Error("[EMA QQBot] Cannot send message: appId/appSecret is not configured.");
    }
    const parsed = parseQQBotChannelId(channelId);
    if (!parsed) {
      throw new Error(
        `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`,
      );
    }
    const safeOpenId = assertValidQQPathSegment(parsed.openId, "channel openId");

    const trimmedContent = content.trim();
    const trimmedVoiceText = typeof options.voiceText === "string" ? options.voiceText.trim() : "";
    if (!trimmedContent && !options.attachment && !trimmedVoiceText) {
      throw new Error("[EMA QQBot] Message content, attachment, or voiceText is required.");
    }
    if (trimmedVoiceText && options.attachment) {
      throw new Error("[EMA QQBot] Cannot combine voiceText and attachment in the same send.");
    }

    // 1. Pure local validation BEFORE touching reply windows, proactive quotas, or paid TTS.
    let validatedAttachment: ValidatedQQBotAttachment | null = null;
    if (options.attachment) {
      validatedAttachment = validateQQBotAttachmentUpload(options.attachment);
    }

    const isAudioSend = Boolean(trimmedVoiceText) || validatedAttachment?.kind === "audio";
    if (isAudioSend && trimmedContent.length > 0) {
      throw new Error(
        "[EMA QQBot] QQ audio/voice bubbles do not carry simultaneous text content; send text separately.",
      );
    }

    let tts: EmaTtsSynthesizer | null = null;
    if (trimmedVoiceText) {
      tts = this.resolveTtsSynthesizer();
      if (!tts || !tts.isConfigured) {
        throw new Error(
          "[EMA QQBot] Voice message requested, but no TTS synthesizer is configured in [senses.tts].",
        );
      }
      if (options.voiceEmotion && !MINIMAX_VALID_EMOTIONS.has(options.voiceEmotion)) {
        throw new Error("[EMA QQBot] Invalid voiceEmotion.");
      }
      // Fail closed locally on unclosed <OS> blocks or empty sanitized text BEFORE claiming any slot!
      const pub = tts.getPublicStatus();
      const previewSanitized = sanitizeTextForMiniMaxTts(trimmedVoiceText, {
        allowOfficialTags: pub.allowOfficialTags,
        maxChars: pub.maxChars,
      });
      if (!previewSanitized) {
        throw new Error("[EMA QQBot] voiceText is empty after sanitization.");
      }
    }

    // 2. Atomic SQLite eligibility reservation BEFORE invoking paid TTS or network upload.
    const reserveNow = this.now();
    const replyWindow = this.store.consumeReplyWindow(channelId, reserveNow, options.replyToMsgId);
    if (!replyWindow) {
      if (isAudioSend) {
        throw new Error(
          `[EMA QQBot] Audio/voice messages require an active 60-minute passive reply window for '${channelId}'; proactive audio push is disabled until scope contract is verified.`,
        );
      }
      if (options.proactive !== true) {
        throw new Error(
          `[EMA QQBot] No active 60-minute passive reply window for '${channelId}'. Pass proactive=true to send an active message.`,
        );
      }
      const limit = this.config.proactiveDailyLimit ?? 4;
      const today = new Date(reserveNow).toISOString().slice(0, 10);
      const scope = `qqbot:${this.config.appId || "default"}`;
      if (!this.store.reserveDailyQuota(scope, today, limit)) {
        throw new Error(
          `[EMA QQBot] Proactive daily quota (${limit}) reached for ${today}. Refusing outbound active send.`,
        );
      }
    }

    // 3. Perform paid TTS synthesis (only after winning atomic slot!) and send via QQ REST.
    let outboundAttachment: EmaAttachment | null = options.attachment ?? null;
    let voiceMeta:
      | { durationMs: number; bytes: number; sanitizedText: string; provider: string }
      | undefined;

    if (trimmedVoiceText && tts) {
      const synthesized = await tts.synthesize({
        text: trimmedVoiceText,
        emotion: options.voiceEmotion,
        outputFormat: "silk",
      });
      outboundAttachment = {
        kind: "audio",
        mimeType: synthesized.mimeType,
        fileName: synthesized.fileName,
        size: synthesized.bytes.byteLength,
        fileDataBase64: Buffer.from(synthesized.bytes).toString("base64"),
      };
      validatedAttachment = validateQQBotAttachmentUpload(outboundAttachment);
      voiceMeta = {
        durationMs: synthesized.durationMs,
        bytes: synthesized.bytes.byteLength,
        sanitizedText: synthesized.sanitizedText,
        provider: synthesized.provider,
      };
    }

    const wireContent = isAudioSend ? "" : trimmedContent;
    let result: QQBotSendResult;
    try {
      result =
        parsed.scope === "group"
          ? await this.rest.sendGroupMessage(safeOpenId, wireContent, replyWindow, outboundAttachment)
          : await this.rest.sendC2CMessage(safeOpenId, wireContent, replyWindow, outboundAttachment);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (
        parsed.scope === "group" &&
        !replyWindow &&
        (errMsg.includes("40034105") || errMsg.includes("机器人主动在群聊内发言"))
      ) {
        const prev = this.proactiveGroupPermissions.get(channelId);
        this.proactiveGroupPermissions.set(channelId, {
          channelId,
          status: "denied",
          code: "40034105",
          detectedAt: this.now(),
          guidance:
            "请在手机 QQ 群成员列表中点开机器人资料卡 -> 右上角设置 -> 开启「机器人主动在群聊内发言」开关",
          passiveHintSent: prev?.passiveHintSent ?? false,
        });
      }
      throw err;
    }

    if (parsed.scope === "group" && !replyWindow) {
      this.proactiveGroupPermissions.set(channelId, {
        channelId,
        status: "allowed",
        code: "OK",
        detectedAt: this.now(),
        guidance: "群主动发言权限正常",
        passiveHintSent: false,
      });
    }

    if (!result.id || !result.id.trim()) {
      throw new Error("[EMA QQBot] Platform send did not return a positive message id.");
    }

    // 4. Clean projection for SQLite persistence (strictly verified fields only, never raw Base64
    // or client-claimed localPath/sha256). Isolated try/catch so a DB error cannot falsely turn
    // an already-delivered QQ message into a retryable send failure.
    const persistedAttachment: EmaAttachment | undefined = validatedAttachment
      ? {
          kind: validatedAttachment.kind,
          ...(validatedAttachment.source === "url" && validatedAttachment.url
            ? { url: validatedAttachment.url }
            : {}),
          ...(validatedAttachment.mimeType ? { mimeType: validatedAttachment.mimeType } : {}),
          ...(validatedAttachment.fileName ? { fileName: validatedAttachment.fileName } : {}),
          ...(validatedAttachment.verifiedByteLength !== undefined
            ? { size: validatedAttachment.verifiedByteLength }
            : {}),
        }
      : undefined;

    const sendNow = this.now();
    let logPersisted = true;
    try {
      this.store.appendMessage(channelId, {
        id: result.id,
        world: "qqbot",
        partId: channelId,
        sender: { id: `bot:${this.config.appId || "qqbot"}`, name: "EMA Bot" },
        content: voiceMeta ? `[语音] ${voiceMeta.sanitizedText}` : wireContent,
        timestamp: sendNow,
        replyTo: replyWindow?.msgId,
        attachments: persistedAttachment ? [persistedAttachment] : undefined,
        metadata: {
          direction: "outbound",
          mode: replyWindow ? "passive" : "proactive",
          msgSeq: replyWindow?.msgSeq,
          ...(voiceMeta
            ? {
                voiceDurationMs: voiceMeta.durationMs,
                voiceProvider: voiceMeta.provider,
              }
            : {}),
        },
      });
    } catch (err) {
      logPersisted = false;
      this.onError?.(
        err instanceof Error
          ? err
          : new Error("[EMA QQBot] Failed to persist outbound message log after platform ACK."),
      );
    }

    this.replyCount += 1;
    if (channelId.startsWith("qqbot:group:")) {
      const flow = this.liveFlowByChannel.get(channelId);
      const sentText = (voiceMeta ? voiceMeta.sanitizedText : wireContent).trim();
      if (flow) {
        flow.lastBotReplyMs = sendNow;
        flow.lastBotReplyText = sentText;
      } else {
        this.liveFlowByChannel.set(channelId, {
          channelId,
          groupOpenId: channelId.slice("qqbot:group:".length),
          lastAtMs: sendNow,
          lastBotReplyMs: sendNow,
          lastOfficialText: "",
          lastBotReplyText: sentText,
          targetPersona: this.config.defaultPersona,
          closingCueSeen: false,
        });
      }
    }
    return {
      mode: replyWindow ? "passive" : "proactive",
      result,
      logPersisted,
      ...(voiceMeta ? { voice: voiceMeta } : {}),
    };
  }
}

export function createQQBotWorld(options: QQBotWorldOptions): QQBotWorld {
  return new QQBotWorld(options);
}

function formatFriendlyQQBotError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/\b4014\b/.test(raw)) {
    return "QQ 开放平台拒绝事件订阅（4014）：请到 q.qq.com -> 回调/事件配置开启群聊 @ 与单聊事件权限，或检查沙箱测试群配置。";
  }
  if (/\b4004\b/.test(raw)) {
    return "QQ 网关鉴权失败（4004）：请核对 AppID 与 AppSecret。";
  }
  if (/\b4914\b|\b4915\b/.test(raw)) {
    return "该 QQ 机器人已下架或被封禁（4914/4915），无法建立连接。";
  }
  if (/\b1006\b/.test(raw)) {
    return "与腾讯 WebSocket 网关连接中断（1006），正在自动重连…";
  }
  if (/11298|whitelist|白名单|ip.*not.*allow/i.test(raw)) {
    const ipMatch = raw.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    const ipHint = ipMatch ? `（当前出口 IP: ${ipMatch[0]}）` : "";
    return `当前服务器 IP 未在 QQ 开放平台白名单中${ipHint}，请到 q.qq.com -> 开发设置 -> IP 白名单添加后重试。`;
  }
  const tokenPayloadMatch = raw.match(/Invalid token payload from QQ Open Platform:\s*(.+)$/i);
  if (tokenPayloadMatch) {
    return `QQ 开放平台校验失败：${tokenPayloadMatch[1].trim()}，请核对 AppID 与 AppSecret 后重试。`;
  }
  if (/HTTP 401|HTTP 403|invalid.*secret|invalid.*app|1129\d|appId.*invalid/i.test(raw)) {
    return "AppID 或 AppSecret 校验失败，请核对后重试。";
  }
  if (/abort|timeout|fetch failed|ENOTFOUND|ECONNREFUSED/i.test(raw)) {
    return `无法连接腾讯 QQ 开放平台接口，请检查服务器网络后重试。`;
  }
  return raw.replace(/^\[EMA QQBot [^\]]+\]\s*/i, "");
}
