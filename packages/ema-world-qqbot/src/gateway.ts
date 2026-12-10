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
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private sessionId: string | null = null;
  /** Latest sequence number received from gateway (used for `op: 1` heartbeats). */
  private lastReceivedSeq: number | null = null;
  /** Latest contiguous sequence number durably processed by `onEvent` (used for `op: 6` Resume). */
  private lastAckedSeq: number | null = null;
  /** Whether a sent `op: 1` heartbeat is still awaiting `op: 11` ACK on the current socket. */
  private awaitingHeartbeatAck = false;
  /** Serializes inbound event processing so `lastAckedSeq` stays strictly contiguous. */
  private dispatchChain: Promise<void> = Promise.resolve();
  /** Monotonic socket generation counter scoping async callbacks to the active connection. */
  private socketGeneration = 0;
  /** Halts further `lastAckedSeq` advancement on the current socket after a handler failure. */
  private dispatchFailed = false;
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
    this.closed = false;
    if (this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = this.now();
    }
    try {
      await this.openSocket();
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      if (!this.closed) {
        this.scheduleReconnect();
      }
    }
  }

  close(): void {
    this.closed = true;
    this.socketGeneration += 1;
    this.clearTimers();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close(1000, "client shutdown");
      } catch {
        // Ignore close errors
      }
    }
    this.setState("closed");
  }

  /**
   * Immediately detaches a dead/retired socket and schedules reconnect without waiting
   * indefinitely for a peer close frame (e.g. Node 24 undici WebSocket on half-open TCP).
   */
  private retireSocket(
    ws: WebSocket,
    gen: number,
    reason: string,
    options: { resetSession?: boolean; closeCode?: number } = {},
  ): void {
    if (this.ws !== ws || gen !== this.socketGeneration) return;
    this.socketGeneration += 1;
    this.ws = null;
    this.awaitingHeartbeatAck = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (options.resetSession) {
      this.sessionId = null;
      this.lastReceivedSeq = null;
      this.lastAckedSeq = null;
    }
    try {
      ws.close(options.closeCode ?? 4000, reason);
    } catch {
      // Ignore close errors on already-closed sockets
    }
    if (!this.closed) {
      this.scheduleReconnect();
    }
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

  private clearTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private armHandshakeTimeout(ws: WebSocket, gen: number): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
    }
    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      if (this.closed || this.ws !== ws || gen !== this.socketGeneration || this._state === "ready") {
        return;
      }
      this.onError?.(new Error("[EMA QQBot Gateway] Handshake timed out before READY; reconnecting."));
      this.retireSocket(ws, gen, "handshake timeout");
    }, this.handshakeTimeoutMs);
  }

  private clearHandshakeTimeout(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private async openSocket(): Promise<void> {
    if (this.closed) return;
    const gen = ++this.socketGeneration;
    this.setState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");

    const gatewayUrl = await this.rest.getGatewayUrl();
    if (this.closed || gen !== this.socketGeneration) return;

    if (this.ws) {
      try {
        this.ws.close(1000, "superseded");
      } catch {}
    }

    const ws = this.webSocketFactory(gatewayUrl);
    this.ws = ws;
    this.awaitingHeartbeatAck = false;
    this.dispatchFailed = false;
    // Fresh per-socket dispatch queue so a stalled handler on a retired socket
    // can never block readiness or replay on the replacement socket.
    this.dispatchChain = Promise.resolve();
    this.armHandshakeTimeout(ws, gen);

    ws.addEventListener("message", (event) => {
      void this.handleMessage(ws, gen, String(event.data ?? ""));
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws || gen !== this.socketGeneration) return;
      this.onError?.(new Error("[EMA QQBot Gateway] WebSocket transport error."));
    });

    ws.addEventListener("close", (event) => {
      if (this.ws !== ws || gen !== this.socketGeneration) {
        return;
      }
      this.socketGeneration += 1;
      this.ws = null;
      this.awaitingHeartbeatAck = false;
      this.clearHandshakeTimeout();
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }

      if (this.closed) return;

      const closeCode = typeof event?.code === "number" ? event.code : 0;
      this.lastCloseCode = closeCode;
      // Official Tencent QQ Bot close code policy:
      // Terminal protocol/auth/config errors (4001/4002/4004/4010-4014/4914/4915): stop reconnecting.
      const TERMINAL_CODES = new Set([4001, 4002, 4004, 4010, 4011, 4012, 4013, 4014, 4914, 4915]);
      if (TERMINAL_CODES.has(closeCode)) {
        this.closed = true;
        this.sessionId = null;
        this.lastReceivedSeq = null;
        this.lastAckedSeq = null;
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
        this.sessionId = null;
        this.lastReceivedSeq = null;
        this.lastAckedSeq = null;
      }

      if (closeCode !== 1000) {
        const reason = typeof event?.reason === "string" && event.reason.trim() ? ` (${event.reason.trim()})` : "";
        this.onError?.(
          new Error(`[EMA QQBot Gateway] WebSocket closed with code ${closeCode}${reason}; reconnecting.`),
        );
      }

      this.scheduleReconnect();
    });
  }

  private async handleMessage(ws: WebSocket, gen: number, raw: string): Promise<void> {
    if (this.ws !== ws || gen !== this.socketGeneration) return;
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
        this.startHeartbeat(ws, gen, intervalMs);
        await this.sendIdentifyOrResume(ws, gen);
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
          this.clearHandshakeTimeout();
          this.setState("ready");
          break;
        }
        if (eventType === "RESUMED") {
          // Enqueue onto dispatchChain so RESUMED only advances lastAckedSeq after all
          // replayed events ahead of it have been durably committed.
          this.dispatchChain = this.dispatchChain.then(() => {
            if (this.ws !== ws || gen !== this.socketGeneration || this.dispatchFailed) return;
            if (seq !== null && (this.lastAckedSeq === null || seq > this.lastAckedSeq)) {
              this.lastAckedSeq = seq;
            }
            this.reconnectAttempt = 0;
            this.clearHandshakeTimeout();
            this.setState("ready");
          });
          break;
        }
        if (eventType && payload.d && typeof payload.d === "object") {
          const eventData = payload.d as Record<string, unknown>;
          // Serialize event handling scoped to socket generation so retired sockets can never
          // corrupt the replacement session's checkpoint or dispatchFailed flag.
          this.dispatchChain = this.dispatchChain.then(async () => {
            if (this.ws !== ws || gen !== this.socketGeneration || this.dispatchFailed) return;
            try {
              await this.onEvent({
                eventType,
                seq,
                data: eventData,
              });
              if (this.ws !== ws || gen !== this.socketGeneration || this.dispatchFailed) return;
              if (seq !== null) {
                this.lastAckedSeq = seq;
              }
            } catch (err) {
              if (this.ws !== ws || gen !== this.socketGeneration) return;
              this.dispatchFailed = true;
              this.onError?.(err instanceof Error ? err : new Error(String(err)));
              // Retire immediately to trigger Resume from lastAckedSeq without skipping failed event.
              this.retireSocket(ws, gen, "event handler failed");
            }
          });
        }
        break;
      }
      case 7: {
        // Reconnect requested by server: drain already-buffered dispatches before retiring
        // so co-delivered events persist and advance lastAckedSeq prior to Resume.
        this.dispatchChain = this.dispatchChain.then(() => {
          this.retireSocket(ws, gen, "server reconnect");
        });
        break;
      }
      case 9: {
        // Invalid session: proactively invalidate OAuth token cache in case token expired, then re-identify.
        this.auth.invalidate();
        this.retireSocket(ws, gen, "invalid session", { resetSession: true });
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

  private startHeartbeat(ws: WebSocket, gen: number, intervalMs: number): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.awaitingHeartbeatAck = false;
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws || gen !== this.socketGeneration) return;
      if (this.awaitingHeartbeatAck) {
        // Missed previous Heartbeat ACK: immediately retire zombie socket & schedule reconnect.
        this.onError?.(new Error("[EMA QQBot Gateway] Missed Heartbeat ACK; reconnecting."));
        this.retireSocket(ws, gen, "heartbeat timeout");
        return;
      }
      this.awaitingHeartbeatAck = true;
      this.sendJson({ op: 1, d: this.lastReceivedSeq });
    }, Math.max(5_000, intervalMs));
  }

  private async sendIdentifyOrResume(ws: WebSocket, gen: number): Promise<void> {
    try {
      const { accessToken } = await this.auth.getAccessToken();
      if (this.closed || this.ws !== ws || gen !== this.socketGeneration) return;
      if (this.sessionId && this.lastAckedSeq !== null) {
        this.sendJson({
          op: 6,
          d: {
            token: `QQBot ${accessToken}`,
            session_id: this.sessionId,
            seq: this.lastAckedSeq,
          },
        });
      } else {
        this.sendJson({
          op: 2,
          d: {
            token: `QQBot ${accessToken}`,
            intents: this.intents,
            shard: [0, 1],
          },
        });
      }
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      this.retireSocket(ws, gen, "auth fetch failed");
    }
  }

  private sendJson(payload: Record<string, unknown>): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      this.retireSocket(ws, this.socketGeneration, "ws send error");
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
      this.reconnectTimer = null;
      void this.openSocket().catch((err) => {
        this.onError?.(err instanceof Error ? err : new Error(String(err)));
        this.scheduleReconnect();
      });
    }, delayMs);
  }
}
