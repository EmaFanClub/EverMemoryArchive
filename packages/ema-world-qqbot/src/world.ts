/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot EmaWorld Implementation
 *
 * Implements RFC-0001 / RFC-0002 over Tencent's official QQ Bot Open Platform API:
 * - C2C direct messages (`C2C_MESSAGE_CREATE`) & Group `@` mentions (`GROUP_AT_MESSAGE_CREATE`)
 * - Shared `SqliteWorldStore` persistence (`channels`, `messages`, `cursors`, 60m `reply_windows`)
 * - Dual inbound transport: WebSocket Gateway (default, zero public domain) & HTTPS Ed25519 Webhook
 * - Proactive message guard when no unexpired passive reply window exists
 */

import {
  EmaWorld,
  type Disposable,
  type EmaActor,
  type EmaAttachment,
  type EmaCtx,
  type EmaInput,
  type EmaWorldQQBotConfig,
  type Id,
  type SqliteWorldStore,
  resolveQQBotAppSecret,
} from "@prism-shadow/EverMemoryArchive";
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
  createQQBotRestClient,
  type QQBotRestClient,
  type QQBotSendResult,
} from "./rest.js";

export type QQBotWorldConfig = EmaWorldQQBotConfig;

export interface QQBotWorldOptions {
  config: QQBotWorldConfig;
  store: SqliteWorldStore;
  auth?: QQBotTokenManager;
  rest?: QQBotRestClient;
  webSocketFactory?: (url: string) => WebSocket;
  /** Optional hook fired after an official QQ event is persisted & normalized. */
  onInbound?: (input: EmaInput, envelope: QQBotEventEnvelope) => void | Promise<void>;
  /** Optional clock override for deterministic tests. */
  now?: () => number;
}

const PASSIVE_WINDOW_TTL_MS = 60 * 60 * 1000;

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
    out.push({
      kind,
      url: typeof obj.url === "string" ? obj.url : undefined,
      mimeType: mime,
      fileName: typeof obj.filename === "string" ? obj.filename : undefined,
      size: typeof obj.size === "number" ? obj.size : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

export class QQBotWorld extends EmaWorld {
  readonly config: QQBotWorldConfig;
  readonly store: SqliteWorldStore;
  private readonly auth: QQBotTokenManager | null;
  private readonly rest: QQBotRestClient | null;
  private readonly webSocketFactory?: (url: string) => WebSocket;
  private readonly onInbound?: (input: EmaInput, envelope: QQBotEventEnvelope) => void | Promise<void>;
  private readonly now: () => number;

  private gateway: QQBotGatewayClient | null = null;
  private ctx: EmaCtx | null = null;
  private proactiveSentDate = "";
  private proactiveSentToday = 0;

  constructor(options: QQBotWorldOptions) {
    super();
    this.config = options.config;
    this.store = options.store;
    this.webSocketFactory = options.webSocketFactory;
    this.onInbound = options.onInbound;
    this.now = options.now ?? (() => Date.now());

    const secret = this.tryResolveSecret();
    this.auth =
      options.auth ??
      (this.config.appId && secret
        ? createQQBotTokenManager({ appId: this.config.appId, appSecret: secret })
        : null);
    this.rest =
      options.rest ??
      (this.auth ? createQQBotRestClient({ auth: this.auth, sandbox: this.config.sandbox }) : null);
  }

  private tryResolveSecret(): string {
    try {
      return resolveQQBotAppSecret(this.config);
    } catch {
      return "";
    }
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
            proactive?: boolean;
          };
          const channelId = String(body.channelId || "").trim();
          const text = String(body.message ?? body.content ?? "").trim();
          if (!channelId || (!text && !body.attachment)) {
            return new Response(
              JSON.stringify({ error: "channelId and message (or attachment) are required." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          const result = await this.replyToChannel(channelId, text, {
            attachment: body.attachment,
            proactive: Boolean(body.proactive),
          });
          return { ok: true, channelId, ...result };
        },
        "Send a passive or guarded proactive message via official QQ Bot API",
      ),
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/webhook",
        async (routeCtx) => {
          return await this.handleWebhookRequest(routeCtx.headers, routeCtx.rawBody ?? "");
        },
        "Official QQ Bot HTTPS Webhook endpoint (Ed25519 verified)",
      ),
    );

    if (this.config.transport === "websocket" && this.auth && this.rest) {
      this.gateway = new QQBotGatewayClient({
        auth: this.auth,
        rest: this.rest,
        webSocketFactory: this.webSocketFactory,
        onEvent: async (env) => {
          await this.handleInboundEvent(env);
        },
      });
      void this.gateway.connect().catch(() => {
        // Gateway client handles exponential reconnect; status reflects state.
      });
    }

    return {
      dispose: () => {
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

  getStatus(): Record<string, unknown> {
    return {
      world: "qqbot",
      configured: this.isConfigured,
      appId: this.config.appId || "",
      transport: this.config.transport,
      sandbox: this.config.sandbox,
      gatewayState: this.gatewayState,
      channelsCount: this.store.listChannels().length,
    };
  }

  /**
   * Handles an inbound official QQ Bot HTTP Webhook payload:
   * - `op: 13`: signs `event_ts + plain_token` with Ed25519 and returns `{ plain_token, signature }`.
   * - `op: 0`: verifies `X-Signature-Ed25519` + `X-Signature-Timestamp` fail-closed (`401` on failure) and dispatches event.
   */
  async handleWebhookRequest(headers: Headers | undefined, rawBody: string): Promise<Response> {
    const secret = this.tryResolveSecret();
    if (!secret) {
      return new Response(JSON.stringify({ error: "QQ Bot appSecret is not configured." }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }

    let payload: { op?: number; d?: Record<string, unknown>; t?: string; s?: number; id?: string };
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON webhook payload." }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }

    if (payload.op === 13) {
      const plainToken = typeof payload.d?.plain_token === "string" ? payload.d.plain_token : "";
      const eventTs = typeof payload.d?.event_ts === "string" ? payload.d.event_ts : "";
      if (!plainToken || !eventTs) {
        return new Response(JSON.stringify({ error: "Missing plain_token or event_ts." }), {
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
    if (!verifyQQBotWebhookSignature(secret, ts, rawBody, sig)) {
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

    return new Response(JSON.stringify({ op: 12 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  /**
   * Normalizes an official `C2C_MESSAGE_CREATE` or `GROUP_AT_MESSAGE_CREATE` event
   * into `EmaInput`, persists channel/message/reply-window in `SqliteWorldStore`,
   * and pushes it into `ctx.inputBatcher`.
   */
  async handleInboundEvent(envelope: QQBotEventEnvelope): Promise<EmaInput | null> {
    const { eventType, data } = envelope;
    if (eventType !== "C2C_MESSAGE_CREATE" && eventType !== "GROUP_AT_MESSAGE_CREATE") {
      return null;
    }

    const isGroup = eventType === "GROUP_AT_MESSAGE_CREATE";
    const msgId = typeof data.id === "string" ? data.id : "";
    const content = typeof data.content === "string" ? data.content.trim() : "";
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
    const timestamp =
      typeof data.timestamp === "string" && !Number.isNaN(Date.parse(data.timestamp))
        ? Date.parse(data.timestamp)
        : this.now();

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
      attachments: normalizeAttachments(data.attachments),
      metadata: {
        eventType,
        groupOpenId: isGroup ? groupOpenId : undefined,
        userOpenId,
      },
    };

    this.store.upsertChannel({
      channelId,
      kind: isGroup ? "group" : "c2c",
      title: channelTitle,
      updatedAt: timestamp,
    });
    const inserted = this.store.appendMessage(channelId, input);
    this.store.recordReplyWindow(channelId, msgId, PASSIVE_WINDOW_TTL_MS, this.now());
    this.store.advanceCursor(channelId, msgId, this.now());

    if (inserted) {
      this.ctx?.inputBatcher.push(input);
      if (this.onInbound) {
        await this.onInbound(input, envelope);
      }
    }
    return input;
  }

  /**
   * Sends a message to a `qqbot:c2c:<openid>` or `qqbot:group:<group_openid>` channel.
   * Automatically claims the next atomic `(msg_id, msg_seq)` from `SqliteWorldStore` when
   * inside the 60-minute passive window; outside that window requires `proactive: true`
   * and enforces `proactiveDailyLimit`.
   */
  async replyToChannel(
    channelId: string,
    content: string,
    options: { attachment?: EmaAttachment | null; proactive?: boolean } = {},
  ): Promise<{ mode: "passive" | "proactive"; result: QQBotSendResult }> {
    if (!this.rest) {
      throw new Error("[EMA QQBot] Cannot send message: appId/appSecret is not configured.");
    }
    const parsed = parseQQBotChannelId(channelId);
    if (!parsed) {
      throw new Error(
        `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`,
      );
    }

    const now = this.now();
    const replyWindow = this.store.consumeReplyWindow(channelId, now);
    if (!replyWindow) {
      if (!options.proactive) {
        throw new Error(
          `[EMA QQBot] No active 60-minute passive reply window for '${channelId}'. Pass proactive=true to send an active message.`,
        );
      }
      const limit = this.config.proactiveDailyLimit ?? 4;
      const today = new Date(now).toISOString().slice(0, 10);
      if (this.proactiveSentDate !== today) {
        this.proactiveSentDate = today;
        this.proactiveSentToday = 0;
      }
      if (this.proactiveSentToday >= limit) {
        throw new Error(
          `[EMA QQBot] Proactive daily quota (${limit}) reached for ${today}. Refusing outbound active send.`,
        );
      }
      this.proactiveSentToday += 1;
    }

    const result =
      parsed.scope === "group"
        ? await this.rest.sendGroupMessage(parsed.openId, content, replyWindow, options.attachment)
        : await this.rest.sendC2CMessage(parsed.openId, content, replyWindow, options.attachment);

    // Record bot's own outbound reply in the shared channel log
    this.store.appendMessage(channelId, {
      id: result.id || `qqbot-out-${now}-${Math.random().toString(36).slice(2, 8)}`,
      world: "qqbot",
      partId: channelId,
      sender: { id: `bot:${this.config.appId || "qqbot"}`, name: "EMA Bot" },
      content,
      timestamp: now,
      replyTo: replyWindow?.msgId,
      attachments: options.attachment ? [options.attachment] : undefined,
      metadata: {
        direction: "outbound",
        mode: replyWindow ? "passive" : "proactive",
        msgSeq: replyWindow?.msgSeq,
      },
    });

    return {
      mode: replyWindow ? "passive" : "proactive",
      result,
    };
  }
}

export function createQQBotWorld(options: QQBotWorldOptions): QQBotWorld {
  return new QQBotWorld(options);
}
