import { afterEach, describe, expect, it } from "vitest";
import { SimpleEmaInputBatcher, SimpleEmaRouter, SqliteWorldStore, type EmaCtx } from "@prism-shadow/EverMemoryArchive";
import { QQBotGatewayClient, createQQBotRestClient, createQQBotTokenManager, createQQBotWorld } from "../src/index.js";

class FakeWebSocket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closeCalls.push({ code, reason });
  }

  emitMessage(payload: unknown): void {
    const ev = new MessageEvent("message", { data: JSON.stringify(payload) });
    this.dispatchEvent(ev);
  }

  emitClose(code: number, reason = ""): void {
    this.readyState = 3;
    const ev = new Event("close") as Event & { code: number; reason: string };
    ev.code = code;
    ev.reason = reason;
    this.dispatchEvent(ev);
  }
}

describe("Track 5: Connection Self-Healing & Health Alerting", () => {
  const stores: SqliteWorldStore[] = [];

  afterEach(() => {
    while (stores.length > 0) {
      stores.pop()!.close();
    }
  });

  it("tracks gateway health severity (ok -> warning -> critical -> ok), invalidates OAuth token on op:9, and alerts on terminal close codes", async () => {
    let nowMs = 1_765_000_000_000;
    let invalidateCount = 0;
    const sockets: FakeWebSocket[] = [];

    const auth: any = {
      getAccessToken: async () => ({ accessToken: "tok-1", expiresAt: nowMs + 3_600_000 }),
      invalidate: () => {
        invalidateCount += 1;
      },
    };
    const rest: any = {
      getGatewayUrl: async () => "wss://api.sgroup.qq.com/websocket",
    };

    const client = new QQBotGatewayClient({
      auth,
      rest,
      now: () => nowMs,
      webSocketFactory: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      onEvent: () => {},
    });

    try {
      await client.connect();
      expect(sockets).toHaveLength(1);

      // Receive Hello + READY -> healthy
      sockets[0].emitMessage({ op: 10, d: { heartbeat_interval: 30_000 } });
      await new Promise((r) => setTimeout(r, 10));
      sockets[0].emitMessage({ op: 0, t: "READY", s: 1, d: { session_id: "sid-1" } });
      sockets[0].emitMessage({ op: 11 });

      const hOk = client.getHealth(nowMs);
      expect(hOk.state).toBe("ready");
      expect(hOk.severity).toBe("ok");
      expect(hOk.alert).toBeNull();
      expect(hOk.lastHeartbeatAckAt).toBe(nowMs);

      // op: 9 Invalid Session -> invalidates cached OAuth token & enters reconnecting
      sockets[0].emitMessage({ op: 9, d: false });
      expect(invalidateCount).toBe(1);
      expect(client.state).toBe("reconnecting");

      // After 45s disconnected -> warning severity
      const hWarn = client.getHealth(nowMs + 45_000);
      expect(hWarn.severity).toBe("warning");
      expect(hWarn.alert).toContain("重连");

      // After 150s disconnected -> critical severity
      const hCrit = client.getHealth(nowMs + 150_000);
      expect(hCrit.severity).toBe("critical");
      expect(hCrit.alert).toContain("持续断连");

      client.close();
    } finally {
      client.close();
    }
  });

  it("surfaces structured gatewayHealth & critical alerts in QQBotWorld.getStatus() on terminal close codes", async () => {
    const nowMs = 1_765_000_000_000;
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    stores.push(store);
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const ctx: EmaCtx = { router, inputBatcher: batcher };
    const sockets: FakeWebSocket[] = [];

    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1020001",
        appSecret: "secret",
        transport: "websocket",
        sandbox: false,
      },
      store,
      auth: {
        getAccessToken: async () => ({ accessToken: "tok", expiresAt: nowMs + 3_600_000 }),
        invalidate: () => {},
      } as any,
      rest: {
        getGatewayUrl: async () => "wss://api.sgroup.qq.com/websocket",
      } as any,
      webSocketFactory: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      now: () => nowMs,
    });
    const disp = world.start(ctx);
    try {
      await new Promise((r) => setTimeout(r, 20));
      expect(sockets).toHaveLength(1);
      sockets[0].emitClose(4004, "Authentication failed");
      const status = world.getStatus() as any;
      expect(status.gatewayState).toBe("closed");
      expect(status.gatewayHealth.severity).toBe("critical");
      expect(status.gatewayHealth.lastCloseCode).toBe(4004);
      expect(status.alerts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: "gateway", severity: "critical" }),
        ]),
      );
    } finally {
      disp.dispose();
      batcher.dispose();
    }
  });

  it("retires stalled WebSocket handshakes automatically when HELLO/READY never arrives", async () => {
    const nowMs = 1_765_000_000_000;
    const sockets: FakeWebSocket[] = [];
    const errors: string[] = [];
    const client = new QQBotGatewayClient({
      auth: {
        getAccessToken: async () => ({ accessToken: "tok", expiresAt: nowMs + 3_600_000 }),
        invalidate: () => {},
      } as any,
      rest: { getGatewayUrl: async () => "wss://api.sgroup.qq.com/websocket" } as any,
      now: () => nowMs,
      handshakeTimeoutMs: 1_000,
      webSocketFactory: () => {
        const ws = new FakeWebSocket();
        sockets.push(ws);
        return ws as unknown as WebSocket;
      },
      onEvent: () => {},
      onError: (err) => errors.push(err.message),
    });

    try {
      await client.connect();
      expect(sockets).toHaveLength(1);
      // Outage clock starts immediately on initial connect
      expect(client.getHealth(nowMs + 500).disconnectedSinceMs).toBe(nowMs);
      // Wait for 1000ms handshake timeout to fire and retire the stalled socket
      await new Promise((r) => setTimeout(r, 1_150));
      expect(client.state).toBe("reconnecting");
      expect(sockets[0].closeCalls).toHaveLength(1);
      expect(errors.some((e) => e.includes("Handshake timed out"))).toBe(true);
    } finally {
      client.close();
    }
  });

  it("detects 40034105 / GROUP_MSG_REJECT proactive group permission denials, injects one-time passive hint, and auto-clears on GROUP_MSG_RECEIVE", async () => {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    let failWith40034105 = true;
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("getAppAccessToken")) {
        return new Response(JSON.stringify({ access_token: "tok", expires_in: 7200 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/v2/groups/") && url.includes("/messages")) {
        if (failWith40034105) {
          return new Response(
            JSON.stringify({
              code: 40034105,
              err_code: 40034105,
              message: "消息发送失败，群聊主动消息需要群主在群机器人资料卡中打开\"机器人主动在群聊内发言\"开关",
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ id: "msg_ok_1", timestamp: "2026-12-08T16:40:00+08:00" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const auth = createQQBotTokenManager({
      appId: "1906639373",
      appSecret: "test_secret",
      fetchImpl: fakeFetch,
    });
    const rest = createQQBotRestClient({
      auth,
      sandbox: false,
      fetchImpl: fakeFetch,
    });
    const world = createQQBotWorld({
      config: {
        appId: "1906639373",
        appSecret: "test_secret",
        transport: "webhook",
        sandbox: false,
      },
      store,
      auth,
      rest,
    });

    try {
      await expect(
        world.replyToChannel("qqbot:group:GROUP_A", "hello", { proactive: true }),
      ).rejects.toThrow("40034105");
      const stDenied = world.getStatus() as any;
      expect(stDenied.alerts.some((a: any) => a.source === "permission" && a.code === "40034105")).toBe(true);

      const firstIn = await world.handleInboundEvent({
        eventType: "GROUP_AT_MESSAGE_CREATE",
        data: {
          id: "m1",
          group_openid: "GROUP_A",
          content: "鱼鱼在吗",
          timestamp: "2026-12-08T16:41:00+08:00",
          author: { member_openid: "U1" },
        },
      });
      expect(String(firstIn?.metadata?.permissionHint || "")).toContain("40034105");

      const secondIn = await world.handleInboundEvent({
        eventType: "GROUP_AT_MESSAGE_CREATE",
        data: {
          id: "m2",
          group_openid: "GROUP_A",
          content: "鱼鱼",
          timestamp: "2026-12-08T16:42:00+08:00",
          author: { member_openid: "U1" },
        },
      });
      expect(secondIn?.metadata?.permissionHint).toBeUndefined();

      await world.handleInboundEvent({
        eventType: "GROUP_MSG_RECEIVE",
        data: { group_openid: "GROUP_A" },
      });
      expect((world.getStatus() as any).alerts.some((a: any) => a.source === "permission")).toBe(false);

      failWith40034105 = false;
      await world.handleInboundEvent({
        eventType: "GROUP_MSG_REJECT",
        data: { group_openid: "GROUP_B" },
      });
      expect((world.getStatus() as any).alerts.some((a: any) => a.channelId === "qqbot:group:GROUP_B")).toBe(true);
      await world.replyToChannel("qqbot:group:GROUP_B", "冒泡啦", { proactive: true });
      expect((world.getStatus() as any).alerts.some((a: any) => a.channelId === "qqbot:group:GROUP_B")).toBe(false);
    } finally {
      store.close();
    }
  });
});
