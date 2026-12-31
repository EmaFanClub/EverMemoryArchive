/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot WebSocket Gateway Client
 *
 * Uses Node 24 native `WebSocket` (zero external `ws` dependency).
 * Subscribes to `GROUP_AND_C2C_EVENT` (intent `1 << 25`) for both C2C direct messages
 * and Group `@` mentions, with automatic heartbeat, Resume, and exponential backoff reconnect.
 */

import type { QQBotTokenManager } from "./auth.js";
import type { QQBotRestClient } from "./rest.js";

export const QQBOT_INTENT_GROUP_AND_C2C = 1 << 25;

export interface QQBotGatewayPayload {
  op: number;
  d?: any;
  s?: number | null;
  t?: string | null;
}

export interface QQBotEventEnvelope {
  eventType: string;
  eventId?: string;
  seq?: number | null;
  data: Record<string, unknown>;
}

export interface QQBotGatewayHealth {
  readonly state: "connecting" | "ready" | "reconnecting" | "closed";
  readonly severity: "ok" | "warning" | "critical";
  readonly alert: string | null;
  readonly reconnectAttempt: number;
  readonly consecutiveFailures: number;
  readonly totalReconnects: number;
  readonly lastReadyAt: number | null;
  readonly lastHeartbeatAckAt: number | null;
  readonly disconnectedSinceMs: number | null;
  readonly disconnectedDurationMs: number;
  readonly lastCloseCode: number | null;
}

export interface QQBotGatewayClientOptions {
  auth: QQBotTokenManager;
  rest: QQBotRestClient;
  intents?: number;
  webSocketFactory?: (url: string) => WebSocket;
  onEvent: (envelope: QQBotEventEnvelope) => void | Promise<void>;
  onError?: (err: Error) => void;
  onStateChange?: (state: "connecting" | "ready" | "reconnecting" | "closed") => void;
  /** Optional clock override for deterministic reconnect/health tests. */
  now?: () => number;
  /** Maximum ms allowed to complete WS open + HELLO + READY/RESUMED handshake (default 15000). */
  handshakeTimeoutMs?: number;
}

export class QQBotGatewayClient {
  private readonly auth: QQBotTokenManager;
  private readonly rest: QQBotRestClient;
  private readonly intents: number;
  private readonly webSocketFactory: (url: string) => WebSocket;
  private readonly onEvent: (envelope: QQBotEventEnvelope) => void | Promise<void>;
  private readonly onError?: (err: Error) => void;
  private readonly onStateChange?: (
    state: "connecting" | "ready" | "reconnecting" | "closed",
  ) => void;
  private readonly now: () => number;
  private readonly handshakeTimeoutMs: number;

  private ws: WebSocket | null = null;
  private connection?: AbortController;
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private handshakeTimer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private sessionId: string | null = null;
  /** Heartbeats acknowledge receipt; Resume must only acknowledge durable processing. */
  private lastReceivedSeq: number | null = null;
  private lastAckedSeq: number | null = null;
  private awaitingHeartbeatAck = false;
  private dispatchChain: Promise<void> = Promise.resolve();
  private reconnectAttempt = 0;
  private consecutiveFailures = 0;
  private totalReconnects = 0;
  private lastReadyAt: number | null = null;
  private lastHeartbeatAckAt: number | null = null;
  private disconnectedSinceMs: number | null = null;
  private lastCloseCode: number | null = null;
  private _state: "connecting" | "ready" | "reconnecting" | "closed" = "closed";

  constructor(options: QQBotGatewayClientOptions) {
    this.auth = options.auth;
    this.rest = options.rest;
    this.intents = options.intents ?? QQBOT_INTENT_GROUP_AND_C2C;
    this.webSocketFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.onStateChange = options.onStateChange;
    this.now = options.now ?? (() => Date.now());
    this.handshakeTimeoutMs = Math.max(1_000, options.handshakeTimeoutMs ?? 15_000);
  }

  get state(): "connecting" | "ready" | "reconnecting" | "closed" {
    return this._state;
  }

  getHealth(nowMs: number = this.now()): QQBotGatewayHealth {
    const disconnectedDurationMs =
      this._state !== "ready" && this.disconnectedSinceMs !== null
        ? Math.max(0, nowMs - this.disconnectedSinceMs)
        : 0;
    let severity: "ok" | "warning" | "critical" = "ok";
    let alert: string | null = null;
    if (this._state === "closed" && this.lastCloseCode !== null && this.lastCloseCode !== 1000) {
      severity = "critical";
      alert = `QQ 网关因终止码 ${this.lastCloseCode} 停止重连，请检查 AppID/AppSecret 或权限配置。`;
    } else if (
      this._state !== "ready" &&
      (disconnectedDurationMs >= 120_000 || this.consecutiveFailures >= 5)
    ) {
      severity = "critical";
      alert = `QQ 网关已持续断连 ${Math.round(disconnectedDurationMs / 1000)}s（连续重连失败 ${this.consecutiveFailures} 次），正在自动退避重连。`;
    } else if (
      this._state === "reconnecting" &&
      (disconnectedDurationMs >= 30_000 || this.consecutiveFailures >= 2)
    ) {
      severity = "warning";
      alert = `QQ 网关连接波动，正在第 ${this.reconnectAttempt} 次自动重连。`;
    }
    return {
      state: this._state,
      severity,
      alert,
      reconnectAttempt: this.reconnectAttempt,
      consecutiveFailures: this.consecutiveFailures,
      totalReconnects: this.totalReconnects,
      lastReadyAt: this.lastReadyAt,
      lastHeartbeatAckAt: this.lastHeartbeatAckAt,
      disconnectedSinceMs: this.disconnectedSinceMs,
      disconnectedDurationMs,
      lastCloseCode: this.lastCloseCode,
    };
  }

  async connect(): Promise<void> {
    this.detach(1000, "superseded");
    this.closed = false;
    this.disconnectedSinceMs ??= this.now();
    this.connection = new AbortController();
    const { signal } = this.connection;
    this.setState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    try {
      const url = await this.rest.getGatewayUrl();
      if (!signal.aborted) this.attach(this.webSocketFactory(url), signal);
    } catch (err) {
      if (signal.aborted) return;
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      if (!signal.aborted) this.scheduleReconnect();
    }
  }

  close(): void {
    this.closed = true;
    this.detach(1000, "client shutdown");
    this.setState("closed");
  }

  // Retire callbacks before closing the transport: a close event may be synchronous or never arrive.
  private detach(code?: number, reason?: string): void {
    this.connection?.abort();
    this.connection = undefined;
    clearInterval(this.heartbeatTimer);
    clearTimeout(this.handshakeTimer);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.awaitingHeartbeatAck = false;
    const ws = this.ws;
    this.ws = null;
    if (code !== undefined) {
      try { ws?.close(code, reason); } catch { /* Already disconnected. */ }
    }
  }

  private retireSocket(signal: AbortSignal, reason: string): void {
    if (signal.aborted) return;
    this.detach(4000, reason);
    this.scheduleReconnect();
  }

  private resetSession(): void {
    this.sessionId = null;
    this.lastReceivedSeq = null;
    this.lastAckedSeq = null;
  }

  private setState(next: "connecting" | "ready" | "reconnecting" | "closed"): void {
    const prev = this._state;
    this._state = next;
    if (next === "ready") {
      this.lastReadyAt = this.now();
      this.disconnectedSinceMs = null;
      this.consecutiveFailures = 0;
    } else if (prev === "ready" && this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = this.now();
    } else if ((next === "reconnecting" || next === "closed") && this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = this.now();
    }
    this.onStateChange?.(next);
  }

  private attach(ws: WebSocket, signal: AbortSignal): void {
    this.ws = ws;
    // A stalled dispatch on an old socket cannot block replay on its replacement.
    this.dispatchChain = Promise.resolve();
    this.handshakeTimer = setTimeout(() => {
      if (signal.aborted || this._state === "ready") return;
      this.onError?.(new Error("[EMA QQBot Gateway] Handshake timed out before READY; reconnecting."));
      this.retireSocket(signal, "handshake timeout");
    }, this.handshakeTimeoutMs);

    ws.addEventListener("message", (event) => {
      void this.handleMessage(signal, String(event.data ?? ""));
    }, { signal });
    ws.addEventListener("error", () => {
      if (!signal.aborted) this.onError?.(new Error("[EMA QQBot Gateway] WebSocket transport error."));
    }, { signal });
    ws.addEventListener("close", (event) => {
      if (signal.aborted) return;
      this.detach();
      const closeCode = typeof event?.code === "number" ? event.code : 0;
      this.lastCloseCode = closeCode;
      // Official Tencent QQ Bot close code policy:
      // Terminal protocol/auth/config errors (4001/4002/4004/4010-4014/4914/4915): stop reconnecting.
      const TERMINAL_CODES = new Set([4001, 4002, 4004, 4010, 4011, 4012, 4013, 4014, 4914, 4915]);
      if (TERMINAL_CODES.has(closeCode)) {
        this.closed = true;
        this.resetSession();
        this.setState("closed");
        this.onError?.(
          new Error(`[EMA QQBot Gateway] Terminal WebSocket close code ${closeCode}; stopped reconnecting.`),
        );
        return;
      }

      // Non-resumable session errors (4006/4007/4900-4913): clear session for fresh Identify (op: 2).
      // Note: 4009 (Session Timed Out) IS resumable per Tencent's close-code table, so keep sessionId.
      const RESET_SESSION_CODES = new Set([4006, 4007]);
      if (RESET_SESSION_CODES.has(closeCode) || (closeCode >= 4900 && closeCode <= 4913)) {
        this.resetSession();
      }

      if (closeCode !== 1000) {
        const reason = typeof event?.reason === "string" && event.reason.trim() ? ` (${event.reason.trim()})` : "";
        this.onError?.(
          new Error(`[EMA QQBot Gateway] WebSocket closed with code ${closeCode}${reason}; reconnecting.`),
        );
      }

      this.scheduleReconnect();
    }, { signal });
  }

  private async handleMessage(signal: AbortSignal, raw: string): Promise<void> {
    if (signal.aborted) return;
    let payload: QQBotGatewayPayload;
    try {
      payload = JSON.parse(raw) as QQBotGatewayPayload;
    } catch {
      return;
    }

    if (typeof payload.s === "number") {
      this.lastReceivedSeq = payload.s;
    }

    switch (payload.op) {
      case 10: {
        // Hello: start heartbeat and Identify (or Resume if session exists)
        const intervalMs = Number(payload.d?.heartbeat_interval) || 30_000;
        this.startHeartbeat(signal, intervalMs);
        await this.sendIdentifyOrResume(signal);
        break;
      }
      case 0: {
        // Dispatch
        const eventType = typeof payload.t === "string" ? payload.t : "";
        const seq = typeof payload.s === "number" ? payload.s : null;
        if (eventType === "READY") {
          // Record READY session & initial seq immediately (nothing precedes READY on fresh Identify)
          // so a co-delivered op:7 reconnect in the same TCP read still has a valid Resume checkpoint.
          if (typeof payload.d?.session_id === "string") {
            this.sessionId = payload.d.session_id;
          }
          if (seq !== null) {
            this.lastAckedSeq = seq;
          }
          this.reconnectAttempt = 0;
          clearTimeout(this.handshakeTimer);
          this.setState("ready");
          break;
        }
        if (eventType === "RESUMED") {
          // Enqueue onto dispatchChain so RESUMED only advances lastAckedSeq after all
          // replayed events ahead of it have been durably committed.
          this.dispatchChain = this.dispatchChain.then(() => {
            if (signal.aborted) return;
            if (seq !== null && (this.lastAckedSeq === null || seq > this.lastAckedSeq)) {
              this.lastAckedSeq = seq;
            }
            this.reconnectAttempt = 0;
            clearTimeout(this.handshakeTimer);
            this.setState("ready");
          });
          break;
        }
        if (eventType && payload.d && typeof payload.d === "object") {
          const eventData = payload.d as Record<string, unknown>;
          this.dispatchChain = this.dispatchChain.then(async () => {
            if (signal.aborted) return;
            try {
              await this.onEvent({
                eventType,
                seq,
                data: eventData,
              });
              if (signal.aborted) return;
              if (seq !== null) {
                this.lastAckedSeq = seq;
              }
            } catch (err) {
              if (signal.aborted) return;
              this.onError?.(err instanceof Error ? err : new Error(String(err)));
              // Retire immediately to trigger Resume from lastAckedSeq without skipping failed event.
              this.retireSocket(signal, "event handler failed");
            }
          });
        }
        break;
      }
      case 7: {
        // Reconnect requested by server: drain already-buffered dispatches before retiring
        // so co-delivered events persist and advance lastAckedSeq prior to Resume.
        this.dispatchChain = this.dispatchChain.then(() => {
          this.retireSocket(signal, "server reconnect");
        });
        break;
      }
      case 9: {
        // Invalid session: proactively invalidate OAuth token cache in case token expired, then re-identify.
        this.auth.invalidate();
        this.resetSession();
        this.retireSocket(signal, "invalid session");
        break;
      }
      case 11:
        // Heartbeat ACK
        this.awaitingHeartbeatAck = false;
        this.lastHeartbeatAckAt = this.now();
        break;
      default:
        break;
    }
  }

  private startHeartbeat(signal: AbortSignal, intervalMs: number): void {
    clearInterval(this.heartbeatTimer);
    this.awaitingHeartbeatAck = false;
    this.heartbeatTimer = setInterval(() => {
      if (signal.aborted) return;
      if (this.awaitingHeartbeatAck) {
        // Missed previous Heartbeat ACK: immediately retire zombie socket & schedule reconnect.
        this.onError?.(new Error("[EMA QQBot Gateway] Missed Heartbeat ACK; reconnecting."));
        this.retireSocket(signal, "heartbeat timeout");
        return;
      }
      this.awaitingHeartbeatAck = true;
      this.sendJson(signal, { op: 1, d: this.lastReceivedSeq });
    }, Math.max(5_000, intervalMs));
  }

  private async sendIdentifyOrResume(signal: AbortSignal): Promise<void> {
    try {
      const { accessToken } = await this.auth.getAccessToken();
      if (signal.aborted) return;
      if (this.sessionId && this.lastAckedSeq !== null) {
        this.sendJson(signal, {
          op: 6,
          d: {
            token: `QQBot ${accessToken}`,
            session_id: this.sessionId,
            seq: this.lastAckedSeq,
          },
        });
      } else {
        this.sendJson(signal, {
          op: 2,
          d: {
            token: `QQBot ${accessToken}`,
            intents: this.intents,
            shard: [0, 1],
          },
        });
      }
    } catch (err) {
      if (signal.aborted) return;
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      this.retireSocket(signal, "auth fetch failed");
    }
  }

  private sendJson(signal: AbortSignal, payload: Record<string, unknown>): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      this.retireSocket(signal, "ws send error");
    }
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    this.consecutiveFailures += 1;
    this.totalReconnects += 1;
    const baseDelay = Math.min(30_000, 1000 * Math.pow(2, Math.min(this.reconnectAttempt - 1, 5)));
    // Jittered exponential backoff (±20%) to avoid synchronized reconnect storms
    const jitterFactor = 0.8 + Math.random() * 0.4;
    const delayMs = Math.max(500, Math.round(baseDelay * jitterFactor));
    this.setState("reconnecting");
    this.reconnectTimer = setTimeout(() => {
      if (!this.closed) void this.connect();
    }, delayMs);
  }
}
