import { mkdtempDisposableSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { DEFAULT_BUDGET_POLICY } from "@prism-shadow/ema-budget/pricing-policy.js";
import { DiscoveryShelf, refreshDiscoveryShelf, shelfWorld } from "@prism-shadow/ema-world/reading/index.js";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { ensureEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { BilibiliWorld } from "../../ema-world-bilibili/src/world.js";
import { media } from "../../ema-world-bilibili/src/media.js";
import { createUseEmaRoutes } from "../src/routes.js";
import { TurnActions, type ActInput, type Worlds } from "@prism-shadow/ema-action";
import { ActorMcp } from "@prism-shadow/ema-actor/mcp.js";
import { actorConnection, resolveActorContext } from "@prism-shadow/ema-actor/connection.js";
import { ActorHost } from "@prism-shadow/ema-actor/host.js";
import { getAgentStateDir } from "@prism-shadow/ema-penguin/paths.js";
import { createPersona } from "@prism-shadow/ema-persona/store.js";
import { readingDesk } from "@prism-shadow/EverMemoryArchive/world/hub-sticker-surf-routes";
import { WorldProcess } from "@prism-shadow/ema-world/world-client.js";
import { worldFetch, worldRequests } from "@prism-shadow/ema-world/world-http.js";

const bvid = "BV1XL1AzZERs", url = "https://www.bilibili.com/video/" + bvid + "/?a=1&b=2#start";
const input = (content: string): EmaInput => ({
  world: "qqbot", partId: "qqbot:group:demo", id: "one", timestamp: 1, sender: { id: "demo", name: "示例" },
  content, metadata: { url, trigger: "user_request", forActor: "other" },
});

async function reader(id: string, request: ActorHost["requestWorld"]) {
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), "ema-reader-")));
  const cfg = ensureEmaGlobalConfig({ dataRoot }), host = new ActorHost(dataRoot, cfg, undefined, request);
  onTestFinished(async () => { await host.dispose(); rmSync(dataRoot, { recursive: true, force: true }); });
  createPersona({ id, name: "Reader", owner: "Fixture" }, cfg.personasDir, cfg);
  writeFileSync(join(getAgentStateDir(id, cfg), "system_config.yaml"), "{}");
  host.mcpUrl = () => "http://127.0.0.1:7210/api/ema/mcp";
  const ctx = await resolveActorContext(id, cfg.personasDir, {
    globalCfg: cfg, runtime: { dataRoot, actors: host }, provider: "fixture", modelId: "offline",
  });
  return { host, offer: (content: string) => actorConnection(ctx, { batch: [input(content)] }).actions!.media!.bilibili };
}

// Only Penguin's live root call is simulated. Dispatch through the registered MCP transport.
function task(worlds: Worlds) {
  const actor = new ActorMcp(), here = crypto.randomUUID();
  let toolCallId: string, input: ActInput;
  const close = actor.open("live", { turn: new TurnActions({ worlds }, () => here), validate() {} });
  const mcp = actor.routes(session => session === "live" ? [{
    name: "mcp__ema__act", toolCallId, arguments: JSON.stringify(input),
  }] : []);
  async function act(world: string, action?: string, args?: Record<string, unknown>) {
    toolCallId = crypto.randomUUID();
    input = { here, world, action, args };
    const res = await mcp.request("http://localhost/", {
      method: "POST", headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: toolCallId, method: "tools/call",
        params: { name: "act", arguments: input } }),
    });
    const { result } = await res.json() as { result: { isError?: boolean; content: { text: string }[] } };
    expect(result.isError).not.toBe(true);
    return JSON.parse(result.content[0].text);
  }
  return { act, close };
}

it("binds the incoming link, never another query, page, actor or unconfirmed observation", async () => {
  const request = vi.fn(async () => ({
    success: true, action: "watch", target: bvid, result: { success: true, bvid, modality: "frames", message: "/private/path" },
  }));
  const { host, offer } = await reader("demo", request);
  const clean = "https://www.bilibili.com/video/" + bvid;
  expect(offer(url)).toBeUndefined();
  host.mounted = id => id === "bilibili";
  expect(offer(url)).toBeUndefined();
  host.local = id => id === "bilibili" ? { media } : undefined;
  expect(offer("https://example.org/video/" + bvid + " " + clean + "?p=2")).toBeUndefined();
  const video = offer("「" + url + "」 " + url)!;
  await expect(video("watch", { url }, () => { throw Error("expired"); })).rejects.toThrow("expired");
  const { act, close } = task({ bilibili: video });
  expect(await act("bilibili")).toMatchObject({ urls: [clean] });
  for (const args of [{ url: clean + "?p=2" }, { url: clean + "?a=2" }, { url, forActor: "other" }])
    expect(await act("bilibili", "watch", args)).toMatchObject({ stage: "rejected" });
  expect(request).not.toHaveBeenCalled();
  expect(await act("bilibili", "watch", { url: clean })).toMatchObject({ stage: "rejected" });
  expect(request).toHaveBeenCalledWith("/world/bilibili/actions/watch", expect.objectContaining({
    method: "POST", body: JSON.stringify({ url, forActor: "demo" }),
  }));
  await close();
});

it("lists four sources only on demand and rechecks access when reopening an exact excerpt", async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), "ema-media-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "demo"), instance = crypto.randomUUID();
  mkdirSync(dir);
  writeFileSync(join(dir, ".creation.json"), JSON.stringify({ registered: true, instance, syncResult: { personaId: "demo" } }));
  const rssFeeds = [1, 2, 3, 4].map(n => "https://s" + n + ".example.org/rss");
  const pin = { world: "web", channelId: "private", scope: "test", publicShelf: true,
    interests: { topics: [], rssFeeds, maxItemsPerBrowse: 8 } };
  // Each source retains 24 entries, but one real refresh can fetch at most ten.
  const now = Date.now();
  for (const round of [2, 1, 0]) {
    for (const [i, feed] of rssFeeds.entries()) {
      const items = Array.from({ length: 8 }, (_, j) => {
        const n = String(i * 24 + round * 8 + j + 1);
        return { source: "rss" as const, id: n, url: new URL("/" + n, feed).href,
          title: "章节" + n.padStart(3, "0"), summary: "正文" + n };
      });
      await refreshDiscoveryShelf(dir, pin, now - round * 7_200_000,
        async () => ({ source: "rss", ok: true, items, count: items.length }));
    }
  }
  const cfg = { personasDir: root, activities: { personas: { demo: pin } } } as unknown as EmaGlobalConfig;
  const desk = readingDesk(() => cfg, new DiscoveryShelf(async () => { throw Error("offline"); }));
  const requests: object[] = [];
  const start = () => task({ shelf: shelfWorld(async command => {
    const body = { persona: "demo", instance, online: true, ...command };
    requests.push(body);
    return desk.request(body);
  }, true) });
  let turn = start();
  try {
    const { act } = turn;
    expect(await act("shelf")).toMatchObject({ actions: { list: expect.any(String), open: expect.any(String) } });
    expect(requests).toEqual([{ persona: "demo", instance, online: true, refreshOnly: true }]);
    const all = await act("shelf", "list");
    expect(all).toMatchObject({ externalData: true, count: 96 });
    expect(new Set(all.items.map((r: { item: string }) => r.item)).size).toBe(96);
    expect(JSON.stringify(all)).not.toMatch(/正文|https:|openedAt/);
    const last = all.items.at(-1);
    expect(last).toMatchObject({ title: "章节096", source: "s4.example.org" });
    const query = { q: last.title };
    // Tool arguments cannot choose the actor or turn a lookup into maintenance or a read.
    for (const args of [{ item: last.item }, { refreshOnly: true }, { persona: "other", online: false }])
      expect(await act("shelf", "list", args)).toMatchObject({ stage: "rejected" });
    expect(await act("shelf", "open")).toMatchObject({ stage: "rejected" });
    expect(await act("shelf", "open", { item: last.item, instance: "another" })).toMatchObject({ stage: "rejected" });
    expect((await act("shelf", "list", query)).items).toEqual([last]);
    const open = () => turn.act("shelf", "open", { item: last.item });
    expect(await open()).toMatchObject({ stage: "completed", excerptOnly: true, items: [{ excerpt: "正文96" }] });
    expect((await act("shelf", "list", query)).items).toEqual([{ ...last, openedAt: expect.any(String) }]);
    await turn.close();
    turn = start();
    expect(await open()).toMatchObject({ stage: "completed", items: [{ excerpt: "正文96" }] });
    pin.publicShelf = false;
    expect(await open()).toMatchObject({ stage: "rejected" });
  } finally {
    await turn.close();
    desk.dispose();
  }
});

it("uses the mounted Bilibili routes, matching actor ledger and only the senses that actually ran", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "ema-media-budget-"));
  const ledger = new EmaBudgetLedger(join(dir.path, "budget.sqlite"));
  const router = new SimpleEmaRouter(), world = new BilibiliWorld({
    dbPath: ":memory:", passive: true, rooms: [], cookies: {},
  });
  const policy = { ...DEFAULT_BUDGET_POLICY, leisureDailyCapUsd: 0 };
  const base = { success: true, authenticated: true, url, bvid, message: "/private/path", honestyHint: "private" };
  const metadata = {
    bvid, url, title: "窗边", author: "作者", desc: "午后", durationSec: 120, tags: [], stats: {},
    tname: "记录", hasAudioStream: true, topComments: [{ author: "访客", content: "有风" }],
  };
  const inspect = vi.fn(), watch = vi.fn(), listen = vi.fn();
  world.attachBudgetRuntime({
    openLedger: actor => actor && actor !== "demo" ? null : new EmaBudgetLedger(ledger.dbPath),
    getPolicy: () => policy,
    videoInspector: async () => { inspect(); return { ...base, modality: "metadata_only", metadata }; },
    videoWatcher: async () => { watch(); return { ...base, modality: "frames", frameCount: 2, observation: "窗帘飘动" }; },
    videoListener: async () => { listen(); return { ...base, modality: "audio_clip", audioSeconds: 20, observation: "风声" }; },
  });
  const handle = world.start({ router });
  // Exercise both HTTP boundaries in memory. No child, sockets, browser or provider.
  const worldClient = new WorldProcess();
  const wire = worldRequests(req => router.app.fetch(req));
  const forward = worldFetch((method, ...args) => Reflect.get(wire, method)(...args));
  worldClient.router.app.notFound(c => forward(c.req.raw));
  const app = createUseEmaRoutes({ worldClient });
  const connect = (actor: string) => reader(actor, async (path, init) => (await app.request(path, init)).json());
  const demo = await connect("demo"), other = await connect("other");
  const run = async (action: string, { host, offer } = demo) => {
    host.mounted = id => id === "bilibili";
    host.local = id => id === "bilibili" ? { media } : undefined;
    const { act, close } = task({ bilibili: offer(url)! });
    try { return await act("bilibili", action, { url }); }
    finally { await close(); }
  };
  try {
    policy.mode = "text_only";
    expect(await run("listen")).toMatchObject({ stage: "rejected" });
    expect(inspect).not.toHaveBeenCalled();
    expect(ledger.getSummary(policy).leisure.todayUsd).toBe(0);
    policy.leisureDailyCapUsd = 1;
    expect(await run("listen")).toMatchObject({
      stage: "rejected", modality: "metadata_only", title: "窗边", desc: "午后", comments: ["有风"],
    });
    expect(listen).not.toHaveBeenCalled();
    expect(ledger.getSummary(policy).pendingApprovals).toHaveLength(0);
    expect(await run("inspect")).toMatchObject({ stage: "completed", cached: true });
    expect(inspect).toHaveBeenCalledOnce();
    policy.mode = "allowance";
    expect(await run("watch", other)).toMatchObject({ stage: "rejected" });
    expect(watch).not.toHaveBeenCalled();
    const frames = await run("watch");
    expect(frames).toMatchObject({ stage: "completed", frameCount: 2, observation: "窗帘飘动" });
    expect(JSON.stringify(frames)).not.toContain("private");
    expect(await run("listen")).toMatchObject({ stage: "completed", audioSeconds: 20, observation: "风声" });
    expect(watch).toHaveBeenCalledOnce();
    expect(listen).toHaveBeenCalledOnce();
    const summary = ledger.getSummary(policy);
    expect(summary.leisure.todayUsd).toBeGreaterThan(0);
    expect(summary.essential.todayUsd).toBe(0);
  } finally {
    wire.dispose();
    handle.dispose();
    ledger.close();
  }
});
