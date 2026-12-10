import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SimpleEmaInputBatcher,
  SimpleEmaRouter,
  SqliteWorldStore,
  type EmaCtx,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import { createQQBotWorld } from "../src/index.js";

describe("Sol-Review Wave S1 Security Regressions (packages/ema-world-qqbot)", () => {
  it("P0-5: HTTP /actions/probe and /actions/reconfigure ignore appSecretFile and dbPath", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qqbot-s1-"));
    const sensitiveFile = path.join(tmpDir, "sensitive.txt");
    fs.writeFileSync(sensitiveFile, "DO_NOT_EXFILTRATE", "utf8");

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
      const probeRes = await router.app.request("/world/qqbot/actions/probe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ appId: "12345", appSecretFile: sensitiveFile }),
      });
      const probeJson = (await probeRes.json()) as { ok: boolean; error?: string };
      expect(probeJson.ok).toBe(false);
      // Must fail due to missing AppSecret rather than reading appSecretFile
      expect(probeJson.error).toContain("AppSecret");

      await router.app.request("/world/qqbot/actions/reconfigure", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          appId: "12345",
          appSecretFile: sensitiveFile,
          dbPath: path.join(tmpDir, "hijacked.sqlite"),
        }),
      });
      expect(world.config.appSecretFile).toBeUndefined();
      expect(world.config.dbPath).toBe(":memory:");
    } finally {
      disp.dispose();
      batcher.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P0-6: Observer HTTP push & Reverse WS fail closed without observerToken, and reconfigure updates WS auth dynamically", async () => {
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const store = new SqliteWorldStore(":memory:");
    const world = createQQBotWorld({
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
    const disp = world.start(ctx);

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

      // 3. Hot reconfigure sets observerToken -> Reverse WS with new token now succeeds dynamically!
      world.reconfigure({ observerToken: "rotated-secret-42" });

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
    }
  });
});
