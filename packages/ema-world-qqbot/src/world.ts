/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot EmaWorld Implementation
 *
 * Implements RFC-0001 / RFC-0002 over Tencent's official QQ Bot Open Platform API:
 * - C2C direct messages (`C2C_MESSAGE_CREATE`) & Group `@` mentions (`GROUP_AT_MESSAGE_CREATE`)
 * - Shared `SqliteWorldStore` persistence (`channels`, `messages`, `cursors`, 60m `reply_windows`)
 * - Dual inbound transport: WebSocket Gateway (default, zero public domain) & HTTPS Ed25519 Webhook
 * - Proactive message guard when no unexpired passive reply window exists
 */

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  EmaWorld,
  resolveQQBotAppSecret,
  type Disposable,
  type EmaActor,
  type EmaAttachment,
  type EmaCtx,
  type ContextSink,
  type EmaInput,
  type EmaTtsEmotion,
  type EmaTtsSynthesizer,
  type Id,
  type SqliteWorldStore,
  type StoredObserverFace,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import {
  createQQBotTokenManager,
  signQQBotWebhookChallenge,
  verifyQQBotWebhookSignature,
  type QQBotTokenManager,
} from "./auth.js";
import { QQBotGatewayClient, type QQBotEventEnvelope } from "./gateway.js";
import { QQBotObserverBridge } from "./observer-bridge.js";
import type { OneBotWsObserver } from "./observer-ws.js";
import {
  QQBOT_OFFICIAL_FACE_LIMIT_WARNING,
  extractOfficialMarketFaceLabels,
} from "./observer.js";
import { recallQQBotMessage, replyToQQBotChannel, type QQBotOutboundDeps } from "./outbound.js";
import { createQQBotRestClient, type QQBotRestClient, type QQBotSendResult } from "./rest.js";
import {
  decodeQQFaceTags,
  formatFriendlyQQBotError,
  hasRecentFlowMessage,
  normalizeAttachments,
  normalizeFlowDedupeText,
  recordRecentFlowMessage,
  resolveQQBotTargetPersona,
  type LiveFlowChannelState,
  type ProactiveGroupPermissionState,
  type QQBotWorldConfig,
  type QQBotWorldOptions,
} from "./world-helpers.js";
import { registerQQBotWorldRoutes } from "./world-routes.js";

export {
  decodeQQFaceTags,
  parseQQBotChannelId,
  resolveQQBotTargetPersona,
  type QQBotWorldConfig,
  type QQBotWorldOptions,
} from "./world-helpers.js";

const PASSIVE_WINDOW_TTL_MS = 60 * 60 * 1000;
const PASSIVE_MAX_REPLIES_PER_MSG = 5;

export class QQBotWorld extends EmaWorld {
  config: QQBotWorldConfig;
  readonly store: SqliteWorldStore;
  private auth: QQBotTokenManager | null;
  private rest: QQBotRestClient | null;
  private readonly webSocketFactory?: (url: string) => WebSocket;
  private readonly importedPersonas: readonly string[];
  private readonly exposeRouterWebhook: boolean;
  private readonly onInbound?: (input: EmaInput, envelope: QQBotEventEnvelope) => void | Promise<void>;
  private readonly onError?: (err: Error) => void;
  private readonly now: () => number;
  private readonly ttsSynthesizer?: EmaTtsSynthesizer | null;
  private readonly getTtsSynthesizerFn?: () => EmaTtsSynthesizer | null;
  private readonly observerBridge: QQBotObserverBridge;
  readonly wsObserver: OneBotWsObserver;

  private gateway: QQBotGatewayClient | null = null;
  private ctx: EmaCtx | null = null;
  private lastError: string | null = null;
  private lastDispatchError: string | null = null;
  private readonly proactiveGroupPermissions = new Map<string, ProactiveGroupPermissionState>();
  private readonly liveFlowByChannel = new Map<string, LiveFlowChannelState>();
  private inboundCount = 0;
  private replyCount = 0;
  private lastInboundSummary: string | null = null;
  private lastInboundAt: number | null = null;
  private lastUnhandledEventType: string | null = null;
  private readyWaiters: Array<(result: { ready: boolean; error?: string }) => void> = [];
  private warnedNoObserverAtStartup = false;
  private warnedNoObserverOnFace = false;

  constructor(options: QQBotWorldOptions) {
    super();
    this.config = options.config;
    this.store = options.store;
    this.webSocketFactory = options.webSocketFactory;
    this.importedPersonas = options.importedPersonas ?? [];
    this.exposeRouterWebhook = options.exposeRouterWebhook === true;
    this.onInbound = options.onInbound;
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

    this.observerBridge = new QQBotObserverBridge({
      party: options.party,
      getConfig: () => this.config,
      store: this.store,
      now: this.now,
      liveFlowByChannel: this.liveFlowByChannel,
      observerWebSocketFactory: options.observerWebSocketFactory,
      onObserverFaceLateMatch: options.onObserverFaceLateMatch,
      onError: options.onError,
      onLiveFlowInbound: (obsInput, groupOpenId, nowMs) => {
        this.inboundCount += 1;
        this.lastInboundAt = nowMs;
        this.lastInboundSummary = `[热聊] ${obsInput.sender.name}: ${obsInput.content.slice(0, 44)}`;
        this.ctx?.inputBatcher?.push(obsInput);
        this.scheduleOnInboundHook(obsInput, {
          eventType: "OBSERVER_LIVE_FLOW",
          data: { group_openid: groupOpenId, content: obsInput.content, observer: true },
        });
      },
    });
    this.wsObserver = this.observerBridge.wsObserver;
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

  private scheduleOnInboundHook(input: EmaInput, envelope: QQBotEventEnvelope): void {
    if (!this.onInbound) return;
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

  private responseGate?: QQBotOutboundDeps["canRespond"];
  private prepareResponse?: QQBotOutboundDeps["prepareResponse"];
  bindResponseGate(gate:NonNullable<QQBotOutboundDeps["canRespond"]>, prepare:NonNullable<QQBotOutboundDeps["prepareResponse"]>){
    this.responseGate=gate;
    this.prepareResponse=prepare;
  }

  private getOutboundDeps(): QQBotOutboundDeps {
    return {
      getConfig: () => this.config,
      getRest: () => this.rest,
      canRespond:this.responseGate, prepareResponse:this.prepareResponse,
      store: this.store,
      now: this.now,
      resolveTtsSynthesizer: () => this.resolveTtsSynthesizer(),
      proactiveGroupPermissions: this.proactiveGroupPermissions,
      liveFlowByChannel: this.liveFlowByChannel,
      onReplyRecorded: () => {
        this.replyCount += 1;
      },
      onError: this.onError,
    };
  }

  get isConfigured(): boolean {
    return Boolean(this.config.appId && (this.auth || this.rest));
  }

  get gatewayState(): string {
    return this.gateway ? this.gateway.state : "idle";
  }

  setDefaultPersona(id: string | null): void {
    this.config = { ...this.config, defaultPersona: id ?? undefined };
  }

  /** In-memory setup facts only; no probes, channel identifiers or diagnostic payloads. */
  setupStatus() {
    const configured = this.isConfigured;
    const { transport, defaultPersona, personaByOpenId } = this.config;
    let connection: "ready" | "waiting" | "disabled" | "unknown" = "unknown";
    if (!configured || transport === "passive") {
      connection = "disabled";
    } else if (transport === "websocket") {
      connection = this.gateway?.state === "ready" ? "ready" : "waiting";
    }

    // Storage-only worlds cannot promise automatic replies. Imported fallbacks
    // and channel-specific targets are not the explicitly selected default.
    return {
      configured,
      connection,
      ...(this.onInbound
        ? {
            defaultBinding: {
              personaId: defaultPersona?.trim() || null,
              hasOverrides:
                this.importedPersonas.length > 0 || Object.keys(personaByOpenId ?? {}).length > 0,
            },
          }
        : {}),
    } as const;
  }

  bindContextPerception(sink:ContextSink):void {
    this.observerBridge.bindContextPerception(sink);
  }

  start(ctx: EmaCtx): Disposable {
    this.ctx = ctx;
    const self = this;
    const handles = registerQQBotWorldRoutes(ctx, {
      get config() {
        return self.config;
      },
      store: this.store,
      exposeRouterWebhook: this.exposeRouterWebhook,
      now: this.now,
      isObserverWsConnected: () => this.observerBridge.isWsConnected,
      getStatus: () => this.getStatus(),
      getObserverStatus: () => this.getObserverStatus(),
      verifyObserverToken: (h, q, b) => this.observerBridge.verifyToken(h, q, b),
      ingestObserverPush: (body, opts) => this.ingestObserverPush(body, opts),
      refreshObserverFacesFromWs: (opts) => this.refreshObserverFacesFromWs(opts),
      replyToChannel: (ch, text, opts) => this.replyToChannel(ch, text, opts),
      recallMessage: (ch, msgId) => this.recallMessage(ch, msgId),
      probeConnection: (override) => this.probeConnection(override),
      reconfigureAndWait: (next, ms) => this.reconfigureAndWait(next, ms),
      handleWebhookRequest: (h, body) => this.handleWebhookRequest(h, body),
    });

    this.observerBridge.start();

    const obsStatus = this.getObserverStatus();
    if (!obsStatus.configured && !obsStatus.active && !this.warnedNoObserverAtStartup) {
      this.warnedNoObserverAtStartup = true;
      console.warn(`[EMA QQBot Warning] ${QQBOT_OFFICIAL_FACE_LIMIT_WARNING}`);
    }

    if (this.config.transport === "websocket" && this.auth && this.rest) {
      this.startGateway();
    }

    return {
      dispose: () => {
        this.observerBridge.dispose();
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

  handleObserverWsUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    return this.observerBridge.handleWsUpgrade(req, socket, head);
  }

  async refreshObserverFacesFromWs(options: { groupId?: string; count?: number } = {}): Promise<number> {
    return this.observerBridge.refreshFacesFromWs(options);
  }

  async ensureBatchFacesEnriched(batch: ReadonlyArray<EmaInput>): Promise<EmaInput[]> {
    return this.observerBridge.ensureBatchFacesEnriched(batch);
  }

  getObserverStatus() {
    return this.observerBridge.getStatus();
  }

  ingestObserverPush(
    body: unknown,
    options?: { authenticatedSource?: boolean },
  ): StoredObserverFace[] {
    return this.observerBridge.ingestObserverPush(body, options);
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
          this.settleReadyWaiters({
            ready: false,
            error: this.lastError || "WebSocket 连接已关闭",
          });
        }
      },
      onError: (err) => {
        this.lastError = formatFriendlyQQBotError(err);
        this.onError?.(err);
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

  reconfigure(next: Partial<QQBotWorldConfig>): void {
    const prevSecret = this.tryResolveSecret();
    const nextConfig: QQBotWorldConfig = {
      ...this.config,
      ...next,
      ...(typeof next.appSecret === "string" && next.appSecret.trim() && next.appSecretFile === undefined
        ? { appSecretFile: undefined }
        : {}),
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
        resolve({ ok: res.ready, ready: res.ready, error: res.error });
      };
      this.readyWaiters.push(onSettled);
    });
  }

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
    const sig = headers?.get("x-signature-ed25519") ?? headers?.get("X-Signature-Ed25519");
    const ts = headers?.get("x-signature-timestamp") ?? headers?.get("X-Signature-Timestamp");
    const hasSigHeaders = Boolean(sig || ts);
    let signatureVerified = false;

    // Verify Ed25519 signature + timestamp freshness BEFORE parsing arbitrary JSON payloads.
    if (hasSigHeaders) {
      if (!verifyQQBotWebhookSignature(secret, ts, rawBytes, sig, { nowMs: this.now() })) {
        return new Response(JSON.stringify({ error: "Invalid Ed25519 webhook signature." }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      signatureVerified = true;
    } else if (rawBytes.byteLength > 4096) {
      // Unauthenticated op:13 validation challenges are tiny; reject oversized unsigned payloads immediately.
      return new Response(JSON.stringify({ error: "Missing Ed25519 webhook signature." }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }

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

    if (!signatureVerified) {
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
            guidance:
              "群主已关闭主动发言推送，请在手机 QQ 群成员列表中点开机器人资料卡 -> 右上角设置 -> 开启「机器人主动在群聊内发言」开关",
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
      sender: { id: userOpenId, name: senderName },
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
      let duplicateOfRecentObserverFlow = false;
      if (isGroup && groupOpenId) {
        const prevFlow = this.liveFlowByChannel.get(channelId);
        const normOfficial = normalizeFlowDedupeText(content);
        duplicateOfRecentObserverFlow = this.config.observerUserMap
          ? this.observerBridge.pairOfficial(input, nowMs)
          : hasRecentFlowMessage(prevFlow?.recentObserverMessages, normOfficial, nowMs, 5_000);
        this.liveFlowByChannel.set(channelId, {
          channelId,
          groupOpenId,
          lastAtMs: nowMs,
          lastBotReplyMs: prevFlow?.lastBotReplyMs ?? 0,
          lastOfficialText: content.trim(),
          lastBotReplyText: prevFlow?.lastBotReplyText ?? "",
          recentOfficialMessages: recordRecentFlowMessage(
            prevFlow?.recentOfficialMessages,
            normOfficial,
            nowMs,
          ),
          recentObserverMessages: prevFlow?.recentObserverMessages,
          targetPersona,
          closingCueSeen: false,
        });
      }
      if (!duplicateOfRecentObserverFlow) {
        this.ctx?.inputBatcher?.push(input);
      }
      // Only a verified cross-transport pair may suppress the active companion hook.
      // Legacy text-only heuristics are insufficient evidence to discard a sender.
      if (!this.config.observerUserMap || !duplicateOfRecentObserverFlow) {
        this.scheduleOnInboundHook(input, envelope);
      }
    }
    return input;
  }

  async recallMessage(channelId: string, messageId: string): Promise<void> {
    return recallQQBotMessage(this.getOutboundDeps(), channelId, messageId);
  }

  async replyToChannel(
    channelId: string,
    content: string,
    options: {
      attachment?: EmaAttachment | null;
      voiceText?: string;
      voiceEmotion?: EmaTtsEmotion;
      proactive?: boolean;
      via?: "phone" | "computer";
      replyToMsgId?: string;
    } = {},
  ): Promise<{
    mode: "passive" | "proactive";
    result: QQBotSendResult;
    logPersisted: boolean;
    voice?: { durationMs: number; bytes: number; sanitizedText: string; provider: string };
  }> {
    return replyToQQBotChannel(this.getOutboundDeps(), channelId, content, options);
  }
}

export function createQQBotWorld(options: QQBotWorldOptions): QQBotWorld {
  return new QQBotWorld(options);
}
