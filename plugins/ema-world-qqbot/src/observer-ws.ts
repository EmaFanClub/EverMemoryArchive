/**
 * @penguinharness/ema-world-qqbot - Bidirectional OneBot 11 Universal WebSocket Observer Bridge
 *
 * Zero-dependency WebSocket bridge supporting BOTH:
 *  1. Forward WS client (`observer_ws_url`, e.g. `ws://127.0.0.1:13001/`): EMA connects out
 *     to SnowLuma / NapCat's `wsServers` (`role: "Universal"`) using Node 24 native `WebSocket`.
 *  2. Reverse WS server (`handleHttpUpgrade` on `/world/qqbot/observer/ws`): SnowLuma `wsClients`
 *     connects IN to EMA over an existing HTTP tunnel (e.g. `ws://127.0.0.1:7812/world/qqbot/observer/ws`)
 *     using a lightweight, pure-Node RFC-6455 frame codec.
 *
 * Over the single open Universal WebSocket, EMA BOTH:
 *  - Receives real-time OneBot 11 `message` / `message_sent` events (zero polling); and
 *  - Actively sends OneBot 11 RPC actions (`get_group_msg_history` with `echo` correlation)
 *    to fetch missing `<faceType=4>` marketface images on demand without dumb timeouts.
 */

import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export interface OneBotWsSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface OneBotWsObserverOptions {
  /** Optional Forward WS URL (`ws://...` or `wss://...`) to connect outbound to SnowLuma. */
  wsUrl?: string;
  /** Shared access token for Forward WS (`?access_token=...`) and Reverse WS auth verification. */
  accessToken?: string;
  /** Optional dynamic getter for hot-reconfigured access tokens (takes precedence over static `accessToken`). */
  getAccessToken?: () => string | undefined;
  /** Initial known QQ group IDs (additional groups are learned automatically from incoming events). */
  knownGroups?: readonly string[];
  /** Callback invoked for every inbound OneBot 11 event frame (without `echo`). */
  onEvent: (event: Record<string, unknown>) => void;
  /** Optional error logger. */
  onError?: (err: Error) => void;
  /** Optional WebSocket factory override for deterministic tests. */
  webSocketFactory?: (url: string) => WebSocket;
}

interface PendingRpc {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Encodes an unmasked server-to-client RFC-6455 WebSocket frame.
 */
function encodeServerFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * Minimal, pure-Node RFC-6455 server-side WebSocket session over a raw `Duplex` socket
 * (handles masked client frames, 16-bit & 64-bit extended lengths, fragmented text frames,
 * ping/pong, and close frames with zero external dependencies).
 */
const MAX_WS_MESSAGE_BYTES = 16 * 1024 * 1024;
const MAX_WS_FRAGMENTS = 256;
const MAX_WS_ASSEMBLY_MS = 10_000;

class Rfc6455ServerSocket implements OneBotWsSocketLike {
  private buffer: Buffer = Buffer.alloc(0);
  private fragChunks: Buffer[] = [];
  private fragBytes = 0;
  private fragStartedAtMs: number | null = null;
  private closed = false;

  constructor(
    private readonly socket: Duplex,
    initialHead: Buffer,
    private readonly handlers: {
      onMessage: (text: string) => void;
      onClose: () => void;
    },
  ) {
    this.socket.on("data", (chunk: Buffer) => this.onData(chunk));
    this.socket.on("close", () => this.handleClose());
    this.socket.on("end", () => this.handleClose());
    this.socket.on("error", () => this.handleClose());
    if (initialHead && initialHead.length > 0) {
      queueMicrotask(() => {
        if (!this.closed) {
          this.onData(initialHead);
        }
      });
    }
  }

  get isClosed(): boolean {
    return this.closed;
  }

  send(text: string): void {
    if (this.closed || this.socket.destroyed) return;
    const frame = encodeServerFrame(0x1, Buffer.from(text, "utf8"));
    this.socket.write(frame);
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(reason, "utf8");
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (!this.socket.destroyed) {
        this.socket.write(encodeServerFrame(0x8, payload));
        this.socket.end();
      }
    } catch {
      // Ignore close write errors
    }
    this.handlers.onClose();
  }

  private handleClose(): void {
    if (this.closed) return;
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragBytes = 0;
    this.fragStartedAtMs = null;
    this.handlers.onClose();
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    // Guard against abusive single-frame memory amplification (16 MiB cap)
    if (this.buffer.length > 16 * 1024 * 1024) {
      this.close(1009, "Frame too large");
      return;
    }

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      // RFC-6455 §5.1: client-to-server frames MUST be masked.
      if (!masked) {
        this.close(1002, "Client frames must be masked");
        return;
      }
      // RFC-6455 §5.5: control frames MUST NOT be fragmented and MUST have payload <= 125 bytes.
      if (opcode >= 0x8 && (!fin || payloadLen > 125)) {
        this.close(1002, "Invalid control frame");
        return;
      }

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(16 * 1024 * 1024)) {
          this.close(1009, "Frame too large");
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskLen = 4;
      const frameLen = offset + maskLen + payloadLen;
      if (this.buffer.length < frameLen) return;

      const payload = Buffer.allocUnsafe(payloadLen);
      const mask = this.buffer.subarray(offset, offset + 4);
      const raw = this.buffer.subarray(offset + 4, frameLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = raw[i] ^ mask[i & 3];
      }

      this.buffer =
        frameLen >= this.buffer.length ? Buffer.alloc(0) : this.buffer.subarray(frameLen);

      if (opcode === 0x8) {
        // Close
        this.close(1000);
        return;
      }
      if (opcode === 0x9) {
        // Ping -> reply with Pong
        if (!this.socket.destroyed) {
          this.socket.write(encodeServerFrame(0xa, payload));
        }
        continue;
      }
      if (opcode === 0xa) {
        // Pong -> ignore
        continue;
      }
      if (opcode === 0x1 || opcode === 0x0) {
        if (opcode === 0x0 && this.fragChunks.length === 0) {
          this.close(1002, "Unexpected continuation frame");
          return;
        }
        if (opcode === 0x1 && this.fragChunks.length > 0) {
          this.close(1002, "Interleaved text frame during fragmentation");
          return;
        }
        const now = Date.now();
        if (this.fragChunks.length === 0) {
          this.fragStartedAtMs = now;
        } else if (this.fragStartedAtMs !== null && now - this.fragStartedAtMs > MAX_WS_ASSEMBLY_MS) {
          this.close(1008, "Fragment assembly timeout");
          return;
        }
        if (this.fragChunks.length + 1 > MAX_WS_FRAGMENTS) {
          this.close(1009, "Too many fragments");
          return;
        }
        this.fragBytes += payload.length;
        if (this.fragBytes > MAX_WS_MESSAGE_BYTES) {
          this.fragChunks = [];
          this.fragBytes = 0;
          this.fragStartedAtMs = null;
          this.close(1009, "Message too large");
          return;
        }
        this.fragChunks.push(payload);
        if (fin) {
          const full =
            this.fragChunks.length === 1 ? this.fragChunks[0] : Buffer.concat(this.fragChunks, this.fragBytes);
          this.fragChunks = [];
          this.fragBytes = 0;
          this.fragStartedAtMs = null;
          this.handlers.onMessage(full.toString("utf8"));
        }
      }
    }
  }
}

export class OneBotWsObserver {
  private readonly wsUrl?: string;
  private readonly accessToken?: string;
  private readonly getAccessToken?: () => string | undefined;
  private readonly onEvent: (event: Record<string, unknown>) => void;
  private readonly onError?: (err: Error) => void;
  private readonly webSocketFactory?: (url: string) => WebSocket;

  private activeSocket: OneBotWsSocketLike | null = null;
  private mode: "forward-ws" | "reverse-ws" | "disconnected" = "disconnected";
  private forwardReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private forwardConnectTimer: ReturnType<typeof setTimeout> | null = null;
  private forwardGeneration = 0;
  private hadReverseConnection = false;
  private reconnectAttempt = 0;
  private disposed = false;

  private rpcSeq = 0;
  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly observedGroups = new Set<string>();
  private eventsReceived = 0;
  private rpcCalls = 0;
  private lastConnectedAt: number | null = null;
  private disconnectedSinceMs: number | null = null;
  private consecutiveFailures = 0;
  private lastEventAt: number | null = null;
  private lastError: string | null = null;

  constructor(options: OneBotWsObserverOptions) {
    this.wsUrl = options.wsUrl?.trim() || undefined;
    this.accessToken = options.accessToken?.trim() || undefined;
    this.getAccessToken = options.getAccessToken;
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.webSocketFactory = options.webSocketFactory;
    for (const gid of options.knownGroups ?? []) {
      const clean = gid.trim();
      if (clean && this.observedGroups.size < 256) this.observedGroups.add(clean);
    }
  }

  get isConnected(): boolean {
    return this.activeSocket !== null;
  }

  getStatus(nowMs: number = Date.now()): {
    connected: boolean;
    mode: "forward-ws" | "reverse-ws" | "disconnected";
    wsUrl: string | null;
    observedGroups: string[];
    eventsReceived: number;
    rpcCalls: number;
    lastConnectedAt: number | null;
    disconnectedSinceMs: number | null;
    disconnectedDurationMs: number;
    consecutiveFailures: number;
    health: "ok" | "warning" | "critical";
    lastEventAt: number | null;
    lastError: string | null;
  } {
    const connected = this.activeSocket !== null;
    const disconnectedDurationMs =
      !connected && this.disconnectedSinceMs !== null
        ? Math.max(0, nowMs - this.disconnectedSinceMs)
        : 0;
    let health: "ok" | "warning" | "critical" = "ok";
    const expectsConnection = Boolean(this.wsUrl) || this.hadReverseConnection;
    if (expectsConnection && !connected) {
      if (disconnectedDurationMs >= 120_000 || this.consecutiveFailures >= 5) {
        health = "critical";
      } else if (disconnectedDurationMs >= 30_000 || this.consecutiveFailures >= 2) {
        health = "warning";
      }
    }
    return {
      connected,
      mode: this.mode,
      wsUrl: this.wsUrl ? this.wsUrl.replace(/access_token=[^&]+/gi, "access_token=***") : null,
      observedGroups: [...this.observedGroups],
      eventsReceived: this.eventsReceived,
      rpcCalls: this.rpcCalls,
      lastConnectedAt: this.lastConnectedAt,
      disconnectedSinceMs: this.disconnectedSinceMs,
      disconnectedDurationMs,
      consecutiveFailures: this.consecutiveFailures,
      health,
      lastEventAt: this.lastEventAt,
      lastError: this.lastError,
    };
  }

  start(): void {
    if (this.disposed) return;
    if (this.wsUrl) {
      this.connectForward();
    }
  }

  private resolveAccessToken(): string | undefined {
    const raw = this.getAccessToken ? this.getAccessToken() : this.accessToken;
    return raw?.trim() || undefined;
  }

  private verifyUpgradeToken(req: IncomingMessage): boolean {
    const expected = this.resolveAccessToken();
    // Fail closed: Reverse WS observer requires an explicit non-empty access token.
    if (!expected) return false;
    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    let queryToken = "";
    try {
      const url = new URL(req.url || "/", "http://localhost");
      queryToken =
        url.searchParams.get("access_token")?.trim() ||
        url.searchParams.get("token")?.trim() ||
        "";
    } catch {
      queryToken = "";
    }
    const provided = bearer || queryToken;
    if (!provided) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  /**
   * Handles an HTTP `Upgrade: websocket` request (Reverse OneBot 11 Universal WebSocket)
   * from SnowLuma / NapCat `wsClients` pointing at `/world/qqbot/observer/ws`.
   */
  handleHttpUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    if (this.disposed) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return false;
    }
    if (!this.verifyUpgradeToken(req)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return false;
    }
    const wsKey = req.headers["sec-websocket-key"];
    if (typeof wsKey !== "string" || !wsKey.trim()) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return false;
    }

    const accept = crypto
      .createHash("sha1")
      .update(wsKey.trim() + WS_MAGIC_GUID)
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );

    // Replace any previous socket cleanly (forward or reverse)
    if (this.activeSocket) {
      const prev = this.activeSocket;
      this.activeSocket = null;
      try {
        prev.close(1000, "Replaced by newer connection");
      } catch {
        // ignore
      }
    }

    let serverSock: Rfc6455ServerSocket | null = null;
    serverSock = new Rfc6455ServerSocket(socket, head, {
      onMessage: (text) => this.handleIncomingText(text),
      onClose: () => {
        if (this.activeSocket === serverSock) {
          this.activeSocket = null;
          this.mode = "disconnected";
          this.disconnectedSinceMs = Date.now();
          this.rejectAllPendingRpcs("Reverse WebSocket closed");
        }
      },
    });
    if (!serverSock.isClosed) {
      this.activeSocket = serverSock;
      this.mode = "reverse-ws";
      this.hadReverseConnection = true;
      this.lastConnectedAt = Date.now();
      this.disconnectedSinceMs = null;
      this.consecutiveFailures = 0;
      this.lastError = null;
    }
    return true;
  }

  private connectForward(): void {
    if (this.disposed || !this.wsUrl) return;
    if (this.forwardReconnectTimer) {
      clearTimeout(this.forwardReconnectTimer);
      this.forwardReconnectTimer = null;
    }
    if (this.forwardConnectTimer) {
      clearTimeout(this.forwardConnectTimer);
      this.forwardConnectTimer = null;
    }
    if (this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = Date.now();
    }

    let targetUrl = this.wsUrl;
    const token = this.resolveAccessToken();
    if (token && !targetUrl.includes("access_token=")) {
      const sep = targetUrl.includes("?") ? "&" : "?";
      targetUrl = `${targetUrl}${sep}access_token=${encodeURIComponent(token)}`;
    }

    const gen = ++this.forwardGeneration;
    let ws: WebSocket;
    try {
      ws = this.webSocketFactory ? this.webSocketFactory(targetUrl) : new WebSocket(targetUrl);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.scheduleForwardReconnect();
      return;
    }

    const adapter: OneBotWsSocketLike = {
      send: (data) => ws.send(data),
      close: (code, reason) => ws.close(code, reason),
    };

    let opened = false;
    this.forwardConnectTimer = setTimeout(() => {
      this.forwardConnectTimer = null;
      if (opened || this.disposed || gen !== this.forwardGeneration) return;
      this.lastError = "Forward WebSocket connect timeout";
      try {
        ws.close(4000, "connect timeout");
      } catch {
        // ignore
      }
      this.scheduleForwardReconnect();
    }, 15_000);

    ws.addEventListener("open", () => {
      opened = true;
      if (this.forwardConnectTimer) {
        clearTimeout(this.forwardConnectTimer);
        this.forwardConnectTimer = null;
      }
      if (this.disposed || gen !== this.forwardGeneration) {
        try {
          ws.close(1000);
        } catch {}
        return;
      }
      if (this.activeSocket && this.activeSocket !== adapter) {
        try {
          this.activeSocket.close(1000, "Replaced by forward connection");
        } catch {}
      }
      this.activeSocket = adapter;
      this.mode = "forward-ws";
      this.reconnectAttempt = 0;
      this.consecutiveFailures = 0;
      this.disconnectedSinceMs = null;
      this.lastConnectedAt = Date.now();
      this.lastError = null;
    });

    ws.addEventListener("message", (evt) => {
      if (gen !== this.forwardGeneration) return;
      const raw = typeof evt.data === "string" ? evt.data : String(evt.data);
      if (Buffer.byteLength(raw, "utf8") > MAX_WS_MESSAGE_BYTES) {
        this.lastError = "Forward WebSocket message exceeded size cap";
        return;
      }
      this.handleIncomingText(raw);
    });

    ws.addEventListener("error", () => {
      if (gen !== this.forwardGeneration) return;
      this.lastError = "Forward WebSocket error";
    });

    ws.addEventListener("close", () => {
      if (gen !== this.forwardGeneration) return;
      if (this.forwardConnectTimer) {
        clearTimeout(this.forwardConnectTimer);
        this.forwardConnectTimer = null;
      }
      if (this.activeSocket === adapter) {
        this.activeSocket = null;
        this.mode = "disconnected";
        if (this.disconnectedSinceMs === null) {
          this.disconnectedSinceMs = Date.now();
        }
        this.rejectAllPendingRpcs("Forward WebSocket closed");
      }
      if (!this.disposed) {
        this.scheduleForwardReconnect();
      }
    });
  }

  private scheduleForwardReconnect(): void {
    if (this.disposed || !this.wsUrl || this.forwardReconnectTimer) return;
    if (this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = Date.now();
    }
    this.consecutiveFailures += 1;
    const baseDelay = Math.min(30_000, 1_000 * Math.pow(2, Math.min(this.reconnectAttempt, 5)));
    const delayMs = Math.max(500, Math.round(baseDelay * (0.8 + Math.random() * 0.4)));
    this.reconnectAttempt += 1;
    this.forwardReconnectTimer = setTimeout(() => {
      this.forwardReconnectTimer = null;
      this.connectForward();
    }, delayMs);
    this.forwardReconnectTimer.unref?.();
  }

  private handleIncomingText(text: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;

    // 1. RPC response correlation via `echo`
    if (typeof parsed.echo === "string" && this.pendingRpcs.has(parsed.echo)) {
      const pending = this.pendingRpcs.get(parsed.echo)!;
      this.pendingRpcs.delete(parsed.echo);
      clearTimeout(pending.timer);
      if (parsed.status === "failed" || (typeof parsed.retcode === "number" && parsed.retcode !== 0)) {
        pending.reject(
          new Error(
            `OneBot WS RPC failed (retcode=${String(parsed.retcode ?? "")}): ${String(parsed.message ?? parsed.wording ?? "unknown")}`,
          ),
        );
      } else {
        pending.resolve(parsed.data);
      }
      return;
    }

    // 2. Inbound event frame
    this.eventsReceived += 1;
    this.lastEventAt = Date.now();
    if (parsed.group_id !== undefined && parsed.group_id !== null) {
      const gid = String(parsed.group_id).trim();
      if (gid && this.observedGroups.size < 256) this.observedGroups.add(gid);
    }
    try {
      this.onEvent(parsed);
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Actively sends an OneBot 11 RPC action (`action` + `params` + `echo`) over the open
   * Universal WebSocket and awaits its response frame.
   */
  callAction<T = unknown>(
    action: string,
    params: Record<string, unknown> = {},
    timeoutMs = 4_000,
  ): Promise<T> {
    if (!this.activeSocket) {
      return Promise.reject(new Error("OneBot WebSocket observer is not connected."));
    }
    const echo = `ema_ws_${++this.rpcSeq}_${Date.now().toString(36)}`;
    this.rpcCalls += 1;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(echo);
        reject(new Error(`OneBot WS RPC '${action}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pendingRpcs.set(echo, {
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });

      try {
        this.activeSocket!.send(JSON.stringify({ action, params, echo }));
      } catch (err) {
        this.pendingRpcs.delete(echo);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /**
   * Actively queries `get_group_msg_history` over the live OneBot 11 Universal WebSocket
   * to fetch recent messages (including `mface` / `image` segments) for a group.
   */
  async fetchGroupHistory(
    groupId: string,
    options: { count?: number; messageSeq?: string | number; timeoutMs?: number } = {},
  ): Promise<Array<Record<string, unknown>>> {
    const numericGid = /^\d+$/.test(groupId) ? Number(groupId) : groupId;
    const params: Record<string, unknown> = {
      group_id: numericGid,
      count: options.count ?? 15,
    };
    if (options.messageSeq !== undefined) {
      params.message_seq =
        typeof options.messageSeq === "string" && /^\d+$/.test(options.messageSeq)
          ? Number(options.messageSeq)
          : options.messageSeq;
    }
    const data = await this.callAction<{ messages?: unknown[] }>(
      "get_group_msg_history",
      params,
      options.timeoutMs ?? 4_000,
    );
    if (!data || !Array.isArray(data.messages)) return [];
    return data.messages.filter(
      (m): m is Record<string, unknown> => Boolean(m && typeof m === "object"),
    );
  }

  private rejectAllPendingRpcs(reason: string): void {
    for (const [echo, pending] of this.pendingRpcs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pendingRpcs.delete(echo);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.forwardReconnectTimer) {
      clearTimeout(this.forwardReconnectTimer);
      this.forwardReconnectTimer = null;
    }
    if (this.forwardConnectTimer) {
      clearTimeout(this.forwardConnectTimer);
      this.forwardConnectTimer = null;
    }
    this.rejectAllPendingRpcs("OneBotWsObserver disposed");
    if (this.activeSocket) {
      try {
        this.activeSocket.close(1000, "Disposed");
      } catch {
        // ignore
      }
      this.activeSocket = null;
    }
    this.mode = "disconnected";
  }
}
