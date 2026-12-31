import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runScheduleCliCommand } from "../src/cli/schedule-commands.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  USE_EMA_WORLD_ROUTE_PREFIX,
  discoverHostedWorldHub,
  resolveWorldHubConnection,
} from "@prism-shadow/ema-penguin/world-connection.js";
import { createWorldHubInstance, type SharedWorldHub } from "@prism-shadow/ema-penguin/world-hub.js";
import type { EmaCtx } from "@prism-shadow/ema-world/interfaces.js";
import { postWorldMessages } from "@prism-shadow/ema-world/world-post.js";

describe("World child Hub & CLI Auto-Discovery", () => {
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

  it("createWorldHubInstance hosts worlds in-process without binding a standalone TCP server", () => {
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
    const hub: SharedWorldHub = createWorldHubInstance({ configPath: cfg.configPath });
    disposables.push(() => hub.dispose());

    expect(hub).not.toHaveProperty("httpServer");
    expect([...hub.registry.keys()]).toEqual(["channel"]);
    expect(hub.listFormattedRoutes()).toContainEqual(expect.objectContaining({
      prefix: "/world/channel/*", worldName: "PenguinChannelWorld",
    }));
    hub.dispose();
    expect(hub.registry.size).toBe(0);
    expect(hub.actionWorlds.size).toBe(0);
  });

  it("auto-discovers a live UseEmaPlugin-hosted World Hub via server.lock + api-token", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-discover-hub-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const hub = createWorldHubInstance({ configPath: cfg.configPath });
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

  it("rejects HTTP 401/403 from the selected host", async () => {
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

  it("rejects removed server commands before trying to load a config or contact the host", async () => {
    const { runWorldCliCommand } = await import("../src/cli/world-commands.js");
    await expect(
      runWorldCliCommand(["world", "serve", "--config", "not-a-world-config.toml"], () => {}),
    ).rejects.toThrow("Expected 'ema world ls|get|post|defer'");
  });

  it("only lists and cancels stored schedules, by positional id or --id", async () => {
    const requests: string[] = [];
    const url = "http://fixture.invalid";
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (target, init) => {
      requests.push(`${init?.method} ${target}`);
      return Response.json({ ok: true, schedules: [] });
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    disposables.push(() => {
      fetch.mockRestore();
      log.mockRestore();
    });
    const run = (...args: string[]) =>
      runScheduleCliCommand(["schedule", ...args, "--persona", "fixture", "--url", url]);
    for (const cmd of ["set", "add"]) {
      await expect(run(cmd, "--in", "2h", "--note", "sample")).rejects.toThrow("Unknown");
    }
    await run("ls", "--all");
    await run("cancel", "record-01");
    await run("cancel", "--id", "record-02");
    expect(requests).toEqual([
      `GET ${url}/world/schedule?persona=fixture&all=1`,
      `DELETE ${url}/world/schedule?id=record-01&persona=fixture`,
      `DELETE ${url}/world/schedule?id=record-02&persona=fixture`,
    ]);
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

    await expect(resolveWorldHubConnection({ configPath: cfg.configPath, fetchImpl: mockFetch }))
      .rejects.toThrow("World offline");
    expect(fetched).toBe(false);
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

  it("does not create or use a standalone listener even with a legacy config", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-custom-home-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    process.env.PENGUIN_HOME = tmpRoot;
    const {configPath} = ensureEmaGlobalConfig({ dataRoot: tmpRoot });
    const raw = fs.readFileSync(configPath, "utf8");
    expect(raw).not.toMatch(/^(host|port|url)\s*=/m);
    fs.writeFileSync(configPath, raw.replace("[world]", '[world]\nurl = "http://localhost:17480"'));
    await expect(resolveWorldHubConnection()).rejects.toThrow("World offline");
    const resolved = await resolveWorldHubConnection({explicitUrl: "http://localhost:1234/"});
    expect(resolved).toEqual({mode: "explicit", url: "http://localhost:1234", configPath});
  });

  it("transfers ownership on start and unwinds every adapter once on partial failure", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-hub-start-unwind-"));
    disposables.push(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const cfg = ensureEmaGlobalConfig({ dataRoot: tmpRoot });

    const closed: string[] = [];
    const make = (worldId: string) => ({
      worldId,
      world: {
        start(ctx: unknown) {
          expect(ctx).not.toHaveProperty("inputBatcher");
          expect(ctx).not.toHaveProperty("registry");
          if (worldId === "bad") throw Error("boom-on-start");
          return { dispose() { closed.push("handle:" + worldId); } };
        },
        interact: () => ({ dispose() {} }),
        dispose() { closed.push("unstarted:" + worldId); },
      },
    });
    function* installing() {
      yield make("first");
      throw Error("second factory failed");
    }
    expect(() => createWorldHubInstance({ config: cfg, extraWorlds: installing() })).toThrow(/second factory/);
    expect(closed).toEqual(["unstarted:first"]);
    closed.length = 0;
    expect(() => createWorldHubInstance({
      config: cfg, extraWorlds: ["again", "again", "trailing"].map(make),
    })).toThrow(/duplicate/i);
    expect(closed).toEqual(["unstarted:trailing", "unstarted:again", "unstarted:again"]);
    closed.length = 0;
    expect(() => createWorldHubInstance({
      config: cfg, extraWorlds: ["first", "second", "bad", "trailing"].map(make),
    })).toThrow(/boom-on-start/);
    expect(closed).toEqual(["unstarted:trailing", "unstarted:bad", "handle:second", "handle:first"]);
    closed.length = 0;
    expect(() => createWorldHubInstance({ config: cfg, extraWorlds: [make("channel")] })).toThrow(/reserved/i);
    expect(closed).toEqual(["unstarted:channel"]);
    closed.length = 0;
    const web = make("web"), bili = make("bilibili");
    const alias = {
      worldId: "other",
      world: {
        start: ({ router }: EmaCtx) => router.serve("/world/web-alt", () => "ok"),
        interact: web.world.interact,
      },
    };
    const hub = createWorldHubInstance({ config: cfg, extraWorlds: [web, bili, alias] });
    disposables.push(hub.dispose);
    expect(hub.listFormattedRoutes()).toContainEqual(expect.objectContaining({
      prefix: "/world/web-alt", worldName: "OtherWorld",
    }));
    expect(hub.registry.get("web")).toBe(web.world);
    expect(hub.registry.get("bilibili")).toBe(bili.world);
    hub.dispose();
    hub.dispose();
    expect(closed).toEqual(["handle:bilibili", "handle:web"]);
    expect(hub.registry.size).toBe(0);
  });

  it("confirms only the original structured text before checking for new input", async () => {
    const world = "qqbot", channel = "qqbot:group:g1";
    const text = "第一段。\n\n第二段是原文：\\n、\"引号\"、$1、--channel elsewhere";
    const steps: unknown[] = [];
    const result = await postWorldMessages(async (path, init) => {
      if (init.method === "GET") {
        steps.push(path);
        return { pendingInbound: [{ text: "hold" }] };
      }
      steps.push(JSON.parse(String(init.body)));
      return { ok: true, channelId: channel, result: { id: "first" } };
    }, {
      world, channel, messages: ["  " + text + "  ", "unsent"], delayMs: 0, replyToMsgId: "incoming",
    }, post => { steps.push(post); });
    expect(steps).toEqual([
      { channelId: channel, message: text, replyToMsgId: "incoming" },
      { world, channel, messageId: "first", text },
      "/world/pending?world=qqbot&channel=qqbot%3Agroup%3Ag1",
    ]);
    expect(result).toMatchObject({ ok: true, world, channelId: channel, sentCount: 1,
      sentMessages: [text], messageIds: ["first"], interruptedByInbound: true, uncertain: false });
  });

  it("stops at the first ambiguous structured receipt without replaying a prefix", async () => {
    const channel = "qqbot:group:g1";
    const single = { world: "qqbot", channel, messages: ["one"] };
    expect(await postWorldMessages(async () => ({ ok: false, blocked: true }), single))
      .toMatchObject({ ok: false, blocked: true, uncertain: false, sentMessages: [], messageIds: [] });
    expect(await postWorldMessages(async () => ({ ok: true }), single))
      .toMatchObject({ ok: false, uncertain: true, sentMessages: [], messageIds: [] });
    for (const next of [
      { ok: true, channelId: channel, messageId: "first" },
      { ok: true, stage: "queued", channelId: channel, messageId: "local-only" },
      { ok: true, channelId: channel, messageId: "second", blocked: true },
      { ok: true, channelId: channel, messageId: "second", uncertain: true },
      { ok: true, channelId: channel, messageIds: ["second", "extra"], sentCount: 1 },
      { ok: true, channelId: "other", messageId: "second" },
      { ok: true, channelId: channel },
      undefined,
    ]) {
      const attempted: string[] = [], confirmed: string[] = [];
      const result = await postWorldMessages(async (_, init) => {
        if (init.method === "GET") return { pendingInbound: [] };
        attempted.push(JSON.parse(String(init.body)).message);
        if (attempted.length === 1) return { ok: true, channelId: channel, messageId: "first" };
        if (!next) throw Error("lost reply");
        return next;
      }, { world: "qqbot", channel, messages: ["one", "two", "three"], delayMs: 0 },
      post => { confirmed.push(post.text); });
      expect(attempted).toEqual(["one", "two"]);
      expect(confirmed).toEqual(["one"]);
      expect(result).toMatchObject({ partial: true, uncertain: true, sentMessages: confirmed, messageIds: ["first"] });
    }
  });

  it("sends multi-bubble --message posts sequentially and stops when pendingInbound arrives mid-burst", async () => {
    const { runWorldCliCommand } = await import("../src/cli/world-commands.js");
    const sent: string[] = [];
    const reads: Record<string, string>[] = [];
    let pendingInbound: Array<{ text: string }> = [];
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/world/qqbot/actions/message.post" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk.toString();
        const body = JSON.parse(raw);
        if (body.message === "no-id") {
          res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
          return;
        }
        if (body.message === "blocked") {
          res.writeHead(429, { "content-type": "application/json" }).end('{"ok":false}');
          return;
        }
        sent.push(...(body.messages ?? [body.message]));
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, mode: "passive", messageId: `m_${sent.length}` }));
        return;
      }
      if (url.pathname === "/world/pending" && req.method === "GET") {
        reads.push(Object.fromEntries(url.searchParams));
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
      const paragraphs = "窗外下雨。\n\n桌上有书。";
      const literal = "原文里的符号：\\n";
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
          paragraphs,
          "--message",
          literal,
        ],
        () => {},
      );
      expect(sent).toEqual([paragraphs, literal]);
      const out1 = JSON.parse(logged.at(-1) || "{}");
      expect(out1.sentCount).toBe(2);
      expect(out1.totalCount).toBe(2);
      expect(out1.messageIds).toEqual(["m_1", "m_2"]);
      const route = { world: "qqbot", channel: "qqbot:group:g1" };
      expect(reads).toEqual([route, { ...route, clearDefer: "1" }]);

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
      await runWorldCliCommand(["world", "post", "--url", baseUrl,
        "/world/qqbot/actions/message.post", "--channel", "room",
        "--body", JSON.stringify({ messages: ["extra", "extra"] }), "--message", "single"], () => {});
      expect(sent).toEqual(["first", "single"]);
      expect(reads.at(-1)).toEqual({ world: "qqbot", channel: "room", clearDefer: "1" });
      await expect(runWorldCliCommand(["world", "post", "--url", baseUrl,
        "/world/qqbot/actions/message.post", "--channel", "room", "--message", "no-id"], () => {}))
        .rejects.toThrow("Unconfirmed message");
    } finally {
      console.log = origLog;
    }
  });
});
