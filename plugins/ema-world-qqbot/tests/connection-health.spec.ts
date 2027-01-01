import { setImmediate as nextTurn } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { SimpleEmaRouter, SqliteWorldStore, type EmaCtx } from "@prism-shadow/ema-world";
import {
  EmaWorldQQBotPlugin,
  createWorld,
  QQBotGatewayClient,
  createQQBotRestClient,
  createQQBotTokenManager,
  createQQBotWorld,
} from "../src/index.js";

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

it("routes a bound QQ group to its actor, records only the platform ACK and deduplicates replay after Resume", async () => {
  const sockets: FakeWebSocket[] = [];
  const posts: Array<{ path: string; body: unknown }> = [];
  let confirm!: (response: Response) => void;
  const ack = new Promise<Response>((resolve) => {
    confirm = resolve;
  });
  const fakeFetch: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/getAppAccessToken")) {
      return Response.json({ access_token: "fixture", expires_in: 7200 });
    }
    if (path === "/gateway") return Response.json({ url: "wss://fixture.invalid" });
    if (init?.method === "POST" && path.endsWith("/messages")) {
      posts.push({ path, body: JSON.parse(String(init.body)) });
      return posts.length === 1 ? ack : Response.json({ id: "unexpected" });
    }
    throw new Error("Unexpected offline QQ request: " + path);
  };
  const store = SqliteWorldStore.open(":memory:", "qqbot");
  const router = new SimpleEmaRouter();
  const inputBatcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
  const status = () => router.read("/world/qqbot/status", { method: "GET" });
  const group = (s: number, id: string, group_openid = "room-a") => ({
    op: 0,
    s,
    t: "GROUP_AT_MESSAGE_CREATE",
    d: { id, group_openid, content: "fixture input", author: { member_openid: "member" } },
  });
  // The gateway serializes dispatches and the world runs the companion hook on setImmediate.
  const drain = async () => {
    await nextTurn();
    await nextTurn();
  };
  const calls: unknown[] = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubGlobal(
    "WebSocket",
    class extends FakeWebSocket {
      constructor() {
        super();
        sockets.push(this);
      }
    },
  );
  let handle: { dispose(): void } | undefined;
  try {
    const qqbot = { persona_by_openid: { "room-b": "other-actor" } };
    const get = vi.fn(() => ({ appId: "10001", appSecret: "fixture", transport: "websocket", sandbox: false, other: "ignore" }));
    const plugin = new EmaWorldQQBotPlugin();
    Object.assign(plugin, { pluginConfig: { get } });
    const { moduleUrl, options } = plugin.world();
    expect(get).toHaveBeenCalledExactlyOnceWith("ema-world-qqbot");
    expect(moduleUrl).toMatch(/^file:/);
    expect(options).not.toHaveProperty("other");
    const world = createWorld({
      config: { configPath: "fixture", world: { dataDir: ".", sections: { qqbot } } },
      options,
      store,
      dbPath: ":memory:",
      dispatchToCompanion: async (req) => {
        calls.push(req);
        // Simulate a host with one fixed actor, even when another actor was requested.
        return req.preferredPersonaId
          ? { personaId: "demo-actor", replyText: "not an instruction to send" }
          : null;
      },
    });
    handle = world.start({ router, inputBatcher });
    await drain();
    const hello = { op: 10, d: { heartbeat_interval: 30_000 } };
    sockets[0].emitMessage(hello);
    await drain();
    expect(JSON.parse(sockets[0].sent[0])).toMatchObject({ op: 2 });
    expect(world.setupStatus?.()).toEqual({
      configured: true,
      connection: "waiting",
      defaultBinding: { personaId: null, hasOverrides: true },
    });
    sockets[0].emitMessage({ op: 0, t: "READY", s: 1, d: { session_id: "demo-session" } });
    sockets[0].emitMessage(group(2, "before-bind"));
    await drain();
    expect(await status()).toMatchObject({
      gatewayState: "ready",
      inboundCount: 1,
      replyCount: 0,
      lastDispatchError: expect.stringContaining("未绑定"),
    });
    expect(posts).toHaveLength(0);

    world.setDefaultPersona?.("demo-actor");
    expect(await status()).toMatchObject({ defaultPersona: "demo-actor" });
    expect(world.setupStatus?.()).toEqual({
      configured: true,
      connection: "ready",
      defaultBinding: { personaId: "demo-actor", hasOverrides: true },
    });
    world.setDefaultPersona?.(null);
    expect(world.setupStatus?.()?.defaultBinding?.personaId).toBeNull();
    world.setDefaultPersona?.("demo-actor");
    expect(world.setupStatus?.()?.connection).toBe("ready");
    expect(sockets).toHaveLength(1);
    const inbound = group(3, "in-1");
    sockets[0].emitMessage(inbound);
    await drain();
    const channel = "qqbot:group:room-a";
    expect(calls[1]).toMatchObject({
      preferredPersonaId: "demo-actor",
      worldId: "qqbot",
      channelId: channel,
      messageId: "in-1",
      senderId: "member",
      content: "fixture input",
    });
    // A legacy dispatch result can contain final text. Only an explicit World action may send it.
    expect(posts).toEqual([]);
    const sending = router.read("/world/qqbot/actions/message.post", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: channel, replyToMsgId: "in-1", message: "fixture reply" }),
    });
    await drain();
    expect(posts).toEqual([
      {
        path: "/v2/groups/room-a/messages",
        body: { msg_id: "in-1", msg_seq: 1, msg_type: 0, content: "fixture reply" },
      },
    ]);
    expect(await status()).toMatchObject({ replyCount: 0 });
    expect(store.readRecent(channel)).toHaveLength(2);
    confirm(Response.json({ id: "platform-1" }));
    expect(await sending).toMatchObject({ ok: true, channelId: channel, result: { id: "platform-1" } });
    expect(store.getChannelMessageById(channel, "platform-1")).toMatchObject({
      content: "fixture reply",
      replyTo: "in-1",
      metadata: { direction: "outbound", mode: "passive" },
    });
    expect(await status()).toMatchObject({ replyCount: 1, lastDispatchError: null });

    sockets[0].emitClose(1006);
    expect(world.setupStatus?.()?.connection).toBe("waiting");
    expect(await status()).toMatchObject({ gatewayState: "reconnecting" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sockets).toHaveLength(2);
    sockets[1].emitMessage(hello);
    await drain();
    expect(JSON.parse(sockets[1].sent[0])).toMatchObject({
      op: 6,
      d: { session_id: "demo-session", seq: 3 },
    });
    sockets[1].emitMessage(inbound);
    sockets[1].emitMessage({ op: 0, t: "RESUMED", s: 4, d: {} });
    await drain();
    expect(await status()).toMatchObject({ gatewayState: "ready", inboundCount: 2, replyCount: 1 });
    expect(calls).toHaveLength(2);
    expect(posts).toHaveLength(1);
    expect(store.readRecent(channel)).toHaveLength(3);

    sockets[1].emitMessage(group(5, "in-2", "room-b"));
    await drain();
    expect(calls[2]).toMatchObject({
      preferredPersonaId: "other-actor",
      channelId: "qqbot:group:room-b",
    });
    expect(posts).toHaveLength(1);
    expect(store.readRecent("qqbot:group:room-b").map((m) => m.id)).toEqual(["in-2"]);
    expect(await status()).toMatchObject({
      replyCount: 1,
      lastDispatchError: expect.stringContaining("绑定"),
    });
  } finally {
    handle?.dispose();
    inputBatcher.dispose();
    store.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

describe("Track 5: Connection Self-Healing & Health Alerting", () => {
  const stores: SqliteWorldStore[] = [];

  afterEach(() => {
    while (stores.length > 0) {
      stores.pop()!.close();
    }
  });

  it("does not claim automatic replies or a verified connection from settings alone", () => {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    stores.push(store);
    const config = {
      dbPath: ":memory:",
      appId: "10001",
      appSecret: "fixture",
      sandbox: false,
      transport: "passive" as const,
      defaultPersona: "demo-actor",
    };
    const passive = createQQBotWorld({ store, config });
    expect(passive.setupStatus()).toEqual({ configured: true, connection: "disabled" });
    const mounted = createWorld({
      config: { configPath: "fixture", world: { dataDir: ".", sections: { qqbot: {
        app_id: config.appId, app_secret: config.appSecret, transport: config.transport, default_persona: config.defaultPersona,
      } }, bindings: { qqbot: "current" } } },
      dbPath: ":memory:", store, dispatchToCompanion: async () => null,
    });
    expect(mounted.setupStatus?.()).toMatchObject({
      configured: false,
      defaultBinding: { personaId: "current" },
    });
    const webhook = createQQBotWorld({
      store,
      config: { ...config, transport: "webhook", defaultPersona: undefined },
      onInbound: () => {},
      importedPersonas: ["fallback-actor"],
    });
    expect(webhook.setupStatus()).toEqual({
      configured: true,
      connection: "unknown",
      defaultBinding: { personaId: null, hasOverrides: true },
    });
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

  it("reports 40034105 / GROUP_MSG_REJECT to the operator without coaching passive replies, and clears on GROUP_MSG_RECEIVE", async () => {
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
        dbPath: ":memory:",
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
      expect(firstIn?.content).toBe("鱼鱼在吗");
      expect(firstIn?.metadata?.permissionHint).toBeUndefined();
      expect((world.getStatus() as any).proactiveGroupPermissions).toMatchObject([
        { channelId: "qqbot:group:GROUP_A", status: "denied", code: "40034105", guidance: expect.any(String) },
      ]);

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
