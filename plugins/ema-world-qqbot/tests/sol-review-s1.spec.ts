import http from "node:http";
import { describe, expect, it } from "vitest";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { SimpleEmaRouter, SqliteWorldStore, type EmaCtx } from "@prism-shadow/ema-world";
import { createQQBotWorld } from "../src/index.js";

describe("QQ Bot security regressions", () => {
  it("P0-5: HTTP cannot override or persist QQ options", async () => {
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const store = new SqliteWorldStore(":memory:");
    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "",
        appSecret: "",
        transport: "passive",
        sandbox: true,
      },
      store,
    });
    const ctx: EmaCtx = { router, inputBatcher: batcher };
    const disp = world.start(ctx);
    try {
      const request = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ appId: "12345", appSecret: "not-allowed", dbPath: "not-allowed" }),
      };
      const probe = await router.app.request("/world/qqbot/actions/probe", request);
      expect(probe.status).toBe(400);
      expect(await probe.text()).not.toContain("not-allowed");
      const change = await router.app.request("/world/qqbot/actions/reconfigure", request);
      expect(change.status).toBe(404);
      expect(world.config.appId).toBe("");
      expect(world.config.dbPath).toBe(":memory:");
    } finally {
      disp.dispose();
      batcher.dispose();
      store.close();
    }
  });

  it("P0-6: Observer HTTP push & Reverse WS fail closed without observerToken, until mounted with one", async () => {
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const store = new SqliteWorldStore(":memory:");
    let world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1900000001",
        appSecret: "secret",
        transport: "passive",
        sandbox: true,
        // observerToken intentionally unset
      },
      store,
    });
    const ctx: EmaCtx = { router, inputBatcher: batcher };
    let disp = world.start(ctx);

    const server = http.createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    server.on("upgrade", (req, socket, head) => {
      if (!world.handleObserverWsUpgrade(req, socket, head)) {
        socket.destroy();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      // 1. HTTP push without configured observerToken MUST return 401
      const pushRes = await router.app.request("/world/qqbot/observer/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ post_type: "message", message_type: "group", group_id: 123, raw_message: "hi" }),
      });
      expect(pushRes.status).toBe(401);

      // 2. Reverse WS upgrade without configured observerToken MUST fail (401)
      const failStatus = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/world/qqbot/observer/ws`);
        ws.addEventListener("open", () => {
          ws.close();
          resolve(101);
        });
        ws.addEventListener("error", () => resolve(401));
        setTimeout(() => reject(new Error("ws timeout")), 3000).unref();
      });
      expect(failStatus).toBe(401);

      disp.dispose();
      world = createQQBotWorld({ config: { ...world.config, observerToken: "rotated-secret-42" }, store });
      disp = world.start(ctx);

      const okStatus = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/world/qqbot/observer/ws?access_token=rotated-secret-42`,
        );
        ws.addEventListener("open", () => {
          ws.close();
          resolve(101);
        });
        ws.addEventListener("error", () => resolve(401));
        setTimeout(() => reject(new Error("ws timeout")), 3000).unref();
      });
      expect(okStatus).toBe(101);
    } finally {
      server.close();
      disp.dispose();
      batcher.dispose();
      store.close();
    }
  });
});
