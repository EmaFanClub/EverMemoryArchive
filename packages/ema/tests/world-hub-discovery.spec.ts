import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { ensureEmaGlobalConfig } from "../src/config.js";
import {
  USE_EMA_WORLD_ROUTE_PREFIX,
  discoverHostedWorldHub,
  getOrCreateSharedWorldHub,
  resolveWorldHubConnection,
  type SharedWorldHub,
} from "../src/world-server.js";

describe("In-process SharedWorldHub & CLI Auto-Discovery", () => {
  const disposables: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (disposables.length > 0) {
      const fn = disposables.pop()!;
      await fn();
    }
  });

  it("getOrCreateSharedWorldHub hosts worlds in-process without binding a standalone TCP server", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-inproc-hub-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const hub: SharedWorldHub = getOrCreateSharedWorldHub({ configPath: cfg.configPath });
    disposables.push(() => hub.dispose());

    expect(hub.httpServer).toBeNull();
    expect(hub.listFormattedRoutes().some((r) => r.prefix.startsWith("/world/web"))).toBe(true);

    // Same config returns the same in-process singleton
    const again = getOrCreateSharedWorldHub({ configPath: cfg.configPath });
    expect(again).toBe(hub);
  });

  it("auto-discovers a live UseEmaPlugin-hosted World Hub via server.lock + api-token", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-discover-hub-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const hub = getOrCreateSharedWorldHub({ configPath: cfg.configPath });
    disposables.push(() => hub.dispose());

    const expectedToken = "test-penguin-token-123";
    let receivedAuth = "";

    const mockPenguinHost = http.createServer(async (req, res) => {
      receivedAuth = req.headers.authorization || "";
      if (req.url === `${USE_EMA_WORLD_ROUTE_PREFIX}/world/routes`) {
        if (receivedAuth !== `Bearer ${expectedToken}`) {
          res.statusCode = 401;
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        const payload = await hub.router.read("/world/routes");
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(payload));
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });

    await new Promise<void>((resolve) => mockPenguinHost.listen(0, "127.0.0.1", resolve));
    disposables.push(
      () => new Promise<void>((resolve) => mockPenguinHost.close(() => resolve())),
    );
    const addr = mockPenguinHost.address() as { port: number };

    fs.writeFileSync(
      path.join(tmpRoot, "server.lock"),
      JSON.stringify({ host: "127.0.0.1", port: addr.port }),
      "utf8",
    );
    fs.writeFileSync(path.join(tmpRoot, "api-token"), expectedToken, "utf8");

    const discovered = await discoverHostedWorldHub({ configPath: cfg.configPath });
    expect(discovered).not.toBeNull();
    expect(discovered!.mode).toBe("plugin-host");
    expect(discovered!.url).toBe(`http://127.0.0.1:${addr.port}${USE_EMA_WORLD_ROUTE_PREFIX}`);
    expect(discovered!.token).toBe(expectedToken);
    expect(receivedAuth).toBe(`Bearer ${expectedToken}`);

    const resolved = await resolveWorldHubConnection({ configPath: cfg.configPath });
    expect(resolved.mode).toBe("plugin-host");
    expect(resolved.url).toBe(discovered!.url);
  });

  it("falls back to standalone config.toml world.url when no Penguin host is running", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-fallback-hub-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });

    const discovered = await discoverHostedWorldHub({
      configPath: cfg.configPath,
      dataRoot: tmpRoot,
    });
    expect(discovered).toBeNull();

    const resolved = await resolveWorldHubConnection({
      configPath: cfg.configPath,
      dataRoot: tmpRoot,
    });
    expect(resolved.mode).toBe("standalone");
    expect(resolved.url).toBe(cfg.world.url.replace(/\/+$/, ""));
  });
});
