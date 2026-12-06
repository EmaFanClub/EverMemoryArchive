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
  private lastSeq: number | null = null;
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
    await this.openSocket();
  }

  close(): void {
    this.closed = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, "client shutdown");
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.setState("closed");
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
    this.ws = ws;

    ws.addEventListener("message", (event) => {
      void this.handleMessage(String(event.data ?? ""));
    });

    ws.addEventListener("error", () => {
      this.onError?.(new Error("[EMA QQBot Gateway] WebSocket transport error."));
    });

    ws.addEventListener("close", () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (!this.closed) {
        this.scheduleReconnect();
      }
    });
  }

  private async handleMessage(raw: string): Promise<void> {
    let payload: QQBotGatewayPayload;
    try {
      payload = JSON.parse(raw) as QQBotGatewayPayload;
    } catch {
      return;
    }

    if (typeof payload.s === "number") {
      this.lastSeq = payload.s;
    }

    switch (payload.op) {
      case 10: {
        // Hello: start heartbeat and Identify (or Resume if session exists)
        const intervalMs = Number(payload.d?.heartbeat_interval) || 30_000;
        this.startHeartbeat(intervalMs);
        await this.sendIdentifyOrResume();
        break;
      }
      case 0: {
        // Dispatch
        const eventType = typeof payload.t === "string" ? payload.t : "";
        if (eventType === "READY") {
          if (typeof payload.d?.session_id === "string") {
            this.sessionId = payload.d.session_id;
          }
          this.reconnectAttempt = 0;
          this.setState("ready");
          break;
        }
        if (eventType === "RESUMED") {
          this.reconnectAttempt = 0;
          this.setState("ready");
          break;
        }
        if (eventType && payload.d && typeof payload.d === "object") {
          try {
            await this.onEvent({
              eventType,
              seq: payload.s,
              data: payload.d as Record<string, unknown>,
            });
          } catch (err) {
            this.onError?.(err instanceof Error ? err : new Error(String(err)));
          }
        }
        break;
      }
      case 7: {
        // Reconnect requested by server
        this.ws?.close(4000, "reconnect");
        break;
      }
      case 9: {
        // Invalid session: reset session and re-identify
        this.sessionId = null;
        this.lastSeq = null;
        this.ws?.close(4009, "invalid session");
        break;
      }
      case 11:
        // Heartbeat ACK
        break;
      default:
        break;
    }
  }

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = setInterval(() => {
      this.sendJson({ op: 1, d: this.lastSeq });
    }, Math.max(5_000, intervalMs));
  }

  private async sendIdentifyOrResume(): Promise<void> {
    try {
      const { accessToken } = await this.auth.getAccessToken();
      if (this.closed || !this.ws) return;
      if (this.sessionId && this.lastSeq !== null) {
        this.sendJson({
          op: 6,
          d: {
            token: `QQBot ${accessToken}`,
            session_id: this.sessionId,
            seq: this.lastSeq,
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
      this.ws?.close(4001, "auth failed");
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
