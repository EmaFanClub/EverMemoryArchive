import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ensureEmaGlobalConfig } from "../src/config.js";
import {
  USE_EMA_WORLD_ROUTE_PREFIX,
  discoverHostedWorldHub,
  ensureSharedWorldServer,
  getOrCreateSharedWorldHub,
  resolveWorldHubConnection,
  type SharedWorldHub,
} from "../src/world-server.js";

describe("In-process SharedWorldHub & CLI Auto-Discovery", () => {
  const disposables: Array<() => Promise<void> | void> = [];
  let savedPenguinHome: string | undefined;
  let savedPenguinApiUrl: string | undefined;
  let savedPenguinApiToken: string | undefined;

  beforeEach(() => {
    savedPenguinHome = process.env.PENGUIN_HOME;
    savedPenguinApiUrl = process.env.PENGUIN_API_URL;
    savedPenguinApiToken = process.env.PENGUIN_API_TOKEN;
    delete process.env.PENGUIN_HOME;
    delete process.env.PENGUIN_API_URL;
    delete process.env.PENGUIN_API_TOKEN;
  });

  afterEach(async () => {
    while (disposables.length > 0) {
      const fn = disposables.pop()!;
      await fn();
    }
    if (savedPenguinHome === undefined) delete process.env.PENGUIN_HOME;
    else process.env.PENGUIN_HOME = savedPenguinHome;
    if (savedPenguinApiUrl === undefined) delete process.env.PENGUIN_API_URL;
    else process.env.PENGUIN_API_URL = savedPenguinApiUrl;
    if (savedPenguinApiToken === undefined) delete process.env.PENGUIN_API_TOKEN;
    else process.env.PENGUIN_API_TOKEN = savedPenguinApiToken;
  });

  it("getOrCreateSharedWorldHub hosts worlds in-process without binding a standalone TCP server", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-inproc-hub-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    expect(cfg.configPath).toBe(
      path.join(
        tmpRoot,
        "projects",
        "default_project",
        "agents",
        "system_agent",
        "app",
        "data",
        "ema",
        "config.toml",
      ),
    );
    expect(fs.existsSync(path.join(tmpRoot, "ema"))).toBe(false);
    const hub: SharedWorldHub = getOrCreateSharedWorldHub({ configPath: cfg.configPath });
    disposables.push(() => hub.dispose());

    expect(hub.httpServer).toBeNull();
    expect(hub.listFormattedRoutes().some((r) => r.prefix.startsWith("/world/channel"))).toBe(true);
    expect(getOrCreateSharedWorldHub({ configPath: cfg.configPath })).toBe(hub);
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
    expect(resolved.configPath).toBe(path.resolve(cfg.configPath));
  });

  it("never sends local disk api-token to any explicit penguinApiUrl override (remote or loopback tunnel)", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-override-token-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    fs.writeFileSync(path.join(tmpRoot, "api-token"), "local-admin-secret", "utf8");

    for (const overrideUrl of ["https://remote.example.com", "http://127.0.0.1:9999"]) {
      let seenAuth: string | undefined;
      const mockFetch: typeof fetch = async (_url, init) => {
        const h = new Headers(init?.headers);
        seenAuth = h.get("authorization") ?? undefined;
        return new Response(JSON.stringify({ routes: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const discovered = await discoverHostedWorldHub({
        dataRoot: tmpRoot,
        penguinApiUrl: overrideUrl,
        fetchImpl: mockFetch,
      });
      expect(discovered?.mode).toBe("plugin-host");
      expect(discovered?.token).toBeUndefined();
      expect(seenAuth).toBeUndefined();
    }
  });

  it("brackets IPv6 ::1 host from server.lock and refuses non-canonical config filenames for hosted discovery", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-ipv6-lock-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const altConfig = path.join(path.dirname(cfg.configPath), "alt.toml");
    fs.copyFileSync(cfg.configPath, altConfig);

    fs.writeFileSync(
      path.join(tmpRoot, "server.lock"),
      JSON.stringify({ host: "::1", port: 7364 }),
      "utf8",
    );
    fs.writeFileSync(path.join(tmpRoot, "api-token"), "local-secret", "utf8");

    let probedUrl = "";
    const mockFetch: typeof fetch = async (url) => {
      probedUrl = String(url);
      return new Response(JSON.stringify({ routes: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const discovered = await discoverHostedWorldHub({
      configPath: cfg.configPath,
      fetchImpl: mockFetch,
    });
    expect(probedUrl).toBe(`http://[::1]:7364${USE_EMA_WORLD_ROUTE_PREFIX}/world/routes`);
    expect(discovered?.token).toBe("local-secret");

    // Non-canonical alt.toml inside <dataRoot>/ema/ must NOT discover the canonical hosted plugin
    const altDiscovered = await discoverHostedWorldHub({
      configPath: altConfig,
      fetchImpl: mockFetch,
    });
    expect(altDiscovered).toBeNull();
  });

  it("throws fail-closed on HTTP 401/403 instead of silently falling back to standalone", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-auth-fail-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });

    const mockFetch: typeof fetch = async () => new Response("unauthorized", { status: 401 });

    await expect(
      resolveWorldHubConnection({
        configPath: cfg.configPath,
        penguinApiUrl: "http://127.0.0.1:7364",
        fetchImpl: mockFetch,
      }),
    ).rejects.toThrow(/EMA World Auth Panic/);
  });

  it("does not dispose a pre-existing borrowed in-process hub when standalone bind fails", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-bind-fail-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    // Occupy an ephemeral port first
    const blocker = http.createServer((_req, res) => res.end("busy"));
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    disposables.push(() => new Promise<void>((resolve) => blocker.close(() => resolve())));
    const occupiedPort = (blocker.address() as { port: number }).port;

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const rawToml = fs.readFileSync(cfg.configPath, "utf8");
    fs.writeFileSync(
      cfg.configPath,
      rawToml.replace(/port = \d+/, `port = ${occupiedPort}`).replace(/17480/g, String(occupiedPort)),
      "utf8",
    );

    const borrowedHub = getOrCreateSharedWorldHub({ configPath: cfg.configPath });
    disposables.push(() => borrowedHub.dispose());

    await expect(ensureSharedWorldServer({ configPath: cfg.configPath })).rejects.toThrow(
      /EMA World Server Panic/,
    );

    // Borrowed in-process hub must still be cached and operational
    expect(getOrCreateSharedWorldHub({ configPath: cfg.configPath })).toBe(borrowedHub);
    const routesRes = (await borrowedHub.router.read("/world/routes")) as { routes: unknown[] };
    expect(Array.isArray(routesRes.routes)).toBe(true);
  });

  it("ignores ambient PENGUIN_API_URL/TOKEN when an explicit --config is selected", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-explicit-cfg-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });

    process.env.PENGUIN_API_URL = "http://127.0.0.1:9999";
    process.env.PENGUIN_API_TOKEN = "other-instance-token";

    let fetched = false;
    const mockFetch: typeof fetch = async () => {
      fetched = true;
      return new Response(JSON.stringify({ routes: [] }), { status: 200 });
    };

    const resolved = await resolveWorldHubConnection({
      configPath: cfg.configPath,
      fetchImpl: mockFetch,
    });
    expect(fetched).toBe(false);
    expect(resolved.mode).toBe("standalone");
    expect(resolved.url).toBe(cfg.world.url.replace(/\/+$/, ""));
  });

  it("forces loopback host when server.lock contains a non-loopback LAN address", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-lan-lock-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    fs.writeFileSync(
      path.join(tmpRoot, "server.lock"),
      JSON.stringify({ host: "192.168.1.50", port: 7364 }),
      "utf8",
    );
    fs.writeFileSync(path.join(tmpRoot, "api-token"), "local-secret", "utf8");

    let probedUrl = "";
    const mockFetch: typeof fetch = async (url) => {
      probedUrl = String(url);
      return new Response(JSON.stringify({ routes: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const discovered = await discoverHostedWorldHub({
      dataRoot: tmpRoot,
      fetchImpl: mockFetch,
    });
    expect(probedUrl).toBe(`http://127.0.0.1:7364${USE_EMA_WORLD_ROUTE_PREFIX}/world/routes`);
    expect(discovered?.mode).toBe("plugin-host");
  });

  it("uses custom PENGUIN_HOME consistently for both discovery and standalone fallback", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-custom-home-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    process.env.PENGUIN_HOME = tmpRoot;

    const resolved = await resolveWorldHubConnection({});
    expect(resolved.mode).toBe("standalone");
    expect(resolved.configPath).toBe(path.resolve(cfg.configPath));
    expect(resolved.url).toBe(cfg.world.url.replace(/\/+$/, ""));
  });

  it("panics instead of silently dropping extraWorlds on an already-created SharedWorldHub", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-hub-extra-conflict-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });

    const hub = getOrCreateSharedWorldHub({ configPath: cfg.configPath });
    disposables.push(() => hub.dispose());

    const dummyWorld = {
      start: () => ({ dispose: () => {} }),
      interact: () => ({ dispose: () => {} }),
    } as any;

    expect(() =>
      getOrCreateSharedWorldHub({
        configPath: cfg.configPath,
        extraWorlds: [{ worldId: "web", world: dummyWorld }],
      }),
    ).toThrow(/cannot silently ignore extraWorlds/);
  });

  it("disposes unstarted trailing extraWorlds when an earlier world fails to start", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-hub-start-unwind-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });

    const { createWorldHubInstance } = await import("../src/world-server.js");
    let trailingDisposed = 0;
    const failingWorld = {
      start: () => {
        throw new Error("boom-on-start");
      },
      interact: () => ({ dispose: () => {} }),
    } as any;
    const trailingWorld = {
      start: () => ({ dispose: () => {} }),
      interact: () => ({ dispose: () => {} }),
      dispose: () => {
        trailingDisposed++;
      },
    } as any;

    expect(() =>
      createWorldHubInstance({
        configPath: cfg.configPath,
        extraWorlds: [
          { worldId: "alpha", world: failingWorld },
          { worldId: "beta", world: trailingWorld },
        ],
      }),
    ).toThrow(/boom-on-start/);
    expect(trailingDisposed).toBe(1);
  });

  it("sends multi-bubble --message posts sequentially and stops when pendingInbound arrives mid-burst", async () => {
    const { runWorldCliCommand } = await import("../src/cli/world-commands.js");
    const sent: string[] = [];
    let pendingInbound: Array<{ text: string }> = [];
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/world/qqbot/actions/message.post" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk.toString();
        const body = JSON.parse(raw);
        if (body.message === "blocked") {
          res.writeHead(429, { "content-type": "application/json" }).end('{"ok":false}');
          return;
        }
        sent.push(body.message);
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, mode: "passive", messageId: `m_${sent.length}` }));
        return;
      }
      if (url.pathname === "/world/pending" && req.method === "GET") {
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ pendingInbound }));
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    disposables.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const logged: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => logged.push(a.map(String).join(" "));
    try {
      await runWorldCliCommand(
        [
          "world",
          "post",
          "--url",
          baseUrl,
          "/world/qqbot/actions/message.post",
          "--channel",
          "qqbot:group:g1",
          "--delay-ms",
          "0",
          "--message",
          "第一句",
          "--message",
          "第二句",
        ],
        () => {},
      );
      expect(sent).toEqual(["第一句", "第二句"]);
      const out1 = JSON.parse(logged.at(-1) || "{}");
      expect(out1.sentCount).toBe(2);
      expect(out1.totalCount).toBe(2);
      expect(out1.messageIds).toEqual(["m_1", "m_2"]);

      // Now simulate inbound arrival mid-burst: only bubble 1 should be sent
      sent.length = 0;
      pendingInbound = [{ text: "等等我补充一句" }];
      await runWorldCliCommand(
        [
          "world",
          "post",
          "--url",
          baseUrl,
          "/world/qqbot/actions/message.post",
          "--channel",
          "qqbot:group:g1",
          "--delay-ms",
          "0",
          "--message",
          "气泡A",
          "--message",
          "气泡B",
          "--message",
          "气泡C",
        ],
        () => {},
      );
      expect(sent).toEqual(["气泡A"]);
      const out2 = JSON.parse(logged.at(-1) || "{}");
      expect(out2.sentCount).toBe(1);
      expect(out2.totalCount).toBe(3);
      expect(out2.interruptedByInbound).toBe(true);
      expect(out2.remainingMessages).toEqual(["气泡B", "气泡C"]);
      expect(out2.pendingInbound).toEqual([{ text: "等等我补充一句" }]);

      pendingInbound = [];
      sent.length = 0;
      await runWorldCliCommand(["world", "post", "--url", baseUrl,
        "/world/qqbot/actions/message.post", "--channel", "qqbot:group:g1", "--delay-ms", "0",
        "--message", "first", "--message", "blocked", "--message", "third"], () => {});
      expect(sent).toEqual(["first"]);
      expect(JSON.parse(logged.at(-1)!)).toMatchObject({
        partial: true, sentCount: 1, totalCount: 3, messageIds: ["m_1"],
      });
    } finally {
      console.log = origLog;
    }
  });
});
