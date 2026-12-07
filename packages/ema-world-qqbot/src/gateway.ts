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

export interface QQBotGatewayClientOptions {
  auth: QQBotTokenManager;
  rest: QQBotRestClient;
  intents?: number;
  webSocketFactory?: (url: string) => WebSocket;
  onEvent: (envelope: QQBotEventEnvelope) => void | Promise<void>;
  onError?: (err: Error) => void;
  onStateChange?: (state: "connecting" | "ready" | "reconnecting" | "closed") => void;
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

  private ws: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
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
  private _state: "connecting" | "ready" | "reconnecting" | "closed" = "closed";

  constructor(options: QQBotGatewayClientOptions) {
    this.auth = options.auth;
    this.rest = options.rest;
    this.intents = options.intents ?? QQBOT_INTENT_GROUP_AND_C2C;
    this.webSocketFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.onStateChange = options.onStateChange;
  }

  get state(): "connecting" | "ready" | "reconnecting" | "closed" {
    return this._state;
  }

  async connect(): Promise<void> {
    this.closed = false;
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
    this._state = next;
    this.onStateChange?.(next);
  }

  private clearTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async openSocket(): Promise<void> {
    if (this.closed) return;
    this.setState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");

    const gatewayUrl = await this.rest.getGatewayUrl();
    if (this.closed) return;

    const ws = this.webSocketFactory(gatewayUrl);
    const gen = ++this.socketGeneration;
    this.ws = ws;
    this.awaitingHeartbeatAck = false;
    this.dispatchFailed = false;
    // Fresh per-socket dispatch queue so a stalled handler on a retired socket
    // can never block readiness or replay on the replacement socket.
    this.dispatchChain = Promise.resolve();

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
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }

      if (this.closed) return;

      const closeCode = typeof event?.code === "number" ? event.code : 0;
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
        // Invalid session: clear session and re-identify
        this.retireSocket(ws, gen, "invalid session", { resetSession: true });
        break;
      }
      case 11:
        // Heartbeat ACK
        this.awaitingHeartbeatAck = false;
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
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    const delayMs = Math.min(30_000, 1000 * Math.pow(2, Math.min(this.reconnectAttempt - 1, 5)));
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
