import { afterEach, describe, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  refreshDiscoveryShelf, readingRoute, readPageReceipts, recordPageReceipt, receivePlaceGuidance,
  DiscoveryShelf, type DiscoveryCard,
  pageId,
} from "@prism-shadow/ema-world/reading/index.js";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { readingDesk, registerHubStickerAndSurfRoutes } from "@prism-shadow/EverMemoryArchive/world/hub-sticker-surf-routes";
import { getTrajectory } from "@prism-shadow/ema-cognition/weekly-trail.js";
import { dispatchWorldInputToAgentSession } from "@prism-shadow/ema-actor/world-dispatch.js";
import { ActorMcp } from "@prism-shadow/ema-actor/mcp.js";
import { getAgentStateDir, publishedInstance } from "@prism-shadow/ema-penguin/paths.js";
import { actorTools } from "./actor-tools.js";

vi.mock("@prism-shadow/ema-penguin/model-catalog.js", async (original) => ({
  ...(await original<object>()),
  resolvePenguinServerConnection: () => ({ baseUrl: "http://127.0.0.1:1", token: "" }),
}));

const scratch: string[] = [];
const id = "reader",
  t = Date.UTC(2026, 11, 10, 10),
  later = t + 3 * 3600000;
const pin = {
  world: "test",
  channelId: "room",
  scope: "local",
  initiative: "outgoing" as const,
  publicShelf: true,
  interests: { topics: [], bilibiliEnabled: true },
};
const card = (n: number, title: string, author: string): DiscoveryCard => ({
  title,
  author,
  source: "B站",
  fetchedAt: t,
  url: "https://www.bilibili.com/video/BV1TEST0012" + n,
  excerpt: "synopsis-" + n,
});
const past = card(0, "第一册", "A"),
  sequel = card(1, "第二册", "A"),
  song = card(2, "音乐现场", "B"),
  skip = card(3, "搞笑段子", "A"),
  other = card(4, "月球", "C");
const shelf = [past, skip, song, other, sequel];
function setup() {
  const root = mkdtempSync(join(tmpdir(), "ema-shared-"));
  scratch.push(root);
  const dir = join(root, id);
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: id }));
  writeFileSync(join(dir, "persona.toml"), '[persona]\nid="reader"\n');
  writeFileSync(join(dir, ".creation.json"), JSON.stringify({
    registered: true, instance: crypto.randomUUID(), syncResult: { personaId: id },
  }));
  const cfg = ensureEmaGlobalConfig({ dataRoot: root, personasDir: root });
  cfg.activities = { personas: { [id]: pin } };
  const offer = { persona: id, instance: publishedInstance(root, id), online: false,
    world: pin.world, channel: pin.channelId, action: "list", args: {} };
  return { root, dir, cfg, offer };
}
function opened(dir: string) {
  recordPageReceipt(dir, readingRoute(pin), pageId(past), t);
}
const stock = (dir: string) => refreshDiscoveryShelf(dir, pin, t, async () => ({
  source: "bilibili_popular", ok: true, count: shelf.length,
  items: shelf.map(({ title, url, excerpt, author }, i) => ({
    id: String(i), source: "bilibili_popular" as const, title, url, summary: excerpt, author,
  })),
}));

afterEach(() => {

  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("one subject over time", () => {
  it("searches the allowed cache without acting or exposing private choices", async () => {
    const { dir, cfg } = setup();
    const guide = { world: "studio", channelId: "desk", senderId: "owner" };
    const allowed = { ...pin, placeGuides: [guide] };
    cfg.activities!.personas[id] = allowed;
    vi.spyOn(Date, "now").mockReturnValue(later);
    const browse = vi.fn(async () => { throw Error("offline"); });
    const router = new SimpleEmaRouter();
    const world = registerHubStickerAndSurfRoutes({ router }, () => cfg, new DiscoveryShelf(browse));
    const get = (suffix = "") => router.app.request("/world/personal/discoveries?persona=reader" + suffix);
    const search = async (suffix = "") => (await get(suffix)).json();
    expect((await search()).items).toEqual([]);
    expect(existsSync(join(dir, "places.sqlite"))).toBe(false);
    await stock(dir);
    expect((await search()).items).toEqual(shelf);
    expect(await search("&q=SYNOPSIS-3")).toMatchObject({ count: 1, items: [skip] });
    expect(await search("&q=synopsis&offset=3")).toMatchObject({ count: 5, items: [other, sequel] });
    expect((await get("&page=ghost")).status).toBe(404);
    expect((await get("&recent=ghost")).status).toBe(404);
    expect(receivePlaceGuidance(dir, allowed, [{
      id: "stop", content: "先别逛：B站", world: guide.world, partId: guide.channelId,
      sender: { id: guide.senderId, name: "owner" }, timestamp: later,
    }])).toHaveLength(1);
    expect((await search("&q=synopsis")).items).toEqual([]);
    cfg.activities!.personas[id] = { ...pin, publicShelf: false };
    expect((await get()).status).toBe(404);
    expect(browse).not.toHaveBeenCalled();
    expect(readPageReceipts(dir, readingRoute(pin), later, t)).toEqual([]);
    world.dispose();
  });
  it("preserves the source order and only reports the opening that actually happened", async () => {
    const { dir, cfg, offer } = setup();
    opened(dir);
    await stock(dir);
    const desk = readingDesk(() => cfg);
    const menu = desk.request(offer, later);
    if (!menu || !("count" in menu)) throw Error("missing catalogue");
    const cards = menu.items;
    expect(cards.map(c => c.title)).toEqual(shelf.map(c => c.title));
    expect(cards.map(c => c.openedAt)).toEqual([new Date(t).toISOString(), undefined, undefined, undefined, undefined]);
    expect(cards.at(-1)).not.toHaveProperty("relatedBy");
    expect(desk.request({ ...offer, instance: "stale", action: "open", args: { item: cards[1].item } }, later + 1)).toBeUndefined();
    expect(getTrajectory(dir, id, pin, 4, later + 4).weeks.at(-1)?.page).toBe(1);
    desk.dispose();
  });
  it("rechecks the actual source and role on open", async () => {
    const { dir, cfg, offer } = setup();
    opened(dir);
    await stock(dir);
    let active = cfg;
    const desk = readingDesk(() => active);
    expect(desk.request({ ...offer, world: "other" }, later)).toBeUndefined();
    expect(desk.request({ ...offer, channel: "other" }, later)).toBeUndefined();
    cfg.activities!.personas[id] = { ...pin, publicShelf: false };
    expect(desk.request(offer, later)).toBeUndefined();
    cfg.activities!.personas[id] = pin;
    const menu = desk.request(offer, later);
    const chosen = menu && "count" in menu && menu.items.find(c => c.title === song.title);
    if (!chosen) throw Error("missing choice");
    const request = { ...offer, action: "open", args: { item: chosen.item } };
    for (const patch of [{ scope: "other" }, { world: "other" }, { channelId: "other" }]) {
      cfg.activities!.personas[id] = { ...pin, ...patch };
      expect(desk.request(request, later + 1)).toBeUndefined();
    }
    cfg.activities!.personas[id] = pin;
    active = setup().cfg;
    expect(desk.request(request, later + 1)).toBeUndefined();
    active = cfg;
    const read = { stage: "completed", items: [{ title: song.title, excerpt: song.excerpt }] };
    expect(desk.request(request, later + 1)).toMatchObject(read);
    expect(desk.request(request, later + 2)).toMatchObject(read);
    desk.dispose();
  });
  it.each(["native", "assisted", "disabled", "other channel", "other actor", "去逛：B站", "/places"])(
    "offers the shelf by inbound authorization, not dialogue style: %s", async scenario => {
    const { dir, root, cfg, offer } = setup();
    opened(dir);
    vi.stubGlobal("fetch", async () => { throw Error("no network"); });
    vi.spyOn(Date, "now").mockReturnValue(later);
    await stock(dir);
    const eligible = scenario === "native" || scenario === "assisted";
    const guidance = scenario === "去逛：B站" || scenario === "/places";
    const dialogue = scenario === "native" ? "native" : "assisted";
    cfg.cognition = { personas: { [id]: { dialogue, memory: "actor" } } };
    cfg.activities!.personas[id] = { ...pin, publicShelf: scenario !== "disabled",
      placeGuides: [{ world: pin.world, channelId: pin.channelId, senderId: "guest" }] };
    const state = getAgentStateDir(id, cfg);
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "system_config.yaml"), "tools: { builtin: [] }\n");
    const browse = vi.fn(async () => { throw Error("offline"); });
    const menu = registerHubStickerAndSurfRoutes({ router: new SimpleEmaRouter() },
      () => cfg, new DiscoveryShelf(browse));
    const request = vi.fn(async (path: string, init: RequestInit, owner?: "actor") => {
      if (owner !== "actor") throw Error("missing owner");
      return (await menu.ownerRequest(new Request("http://fixture.invalid" + path, init))).json();
    });
    const actors = { mcp: new ActorMcp(), mcpUrl: () => "http://localhost:17001/api/ema/mcp", requestWorld: request,
      port: () => undefined, managed: () => undefined, status: () => ({ state: "unmanaged" as const }) };
    const host = vi
      .spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession")
      .mockImplementation(async (input, options) => {
        const sessionId = "actor-test";
        const prompt = typeof input === "string" ? input : await input(sessionId);
        options!.beforeSubmit!(sessionId);
        options!.onSubmitted?.();
        expect(prompt).not.toMatch(/^choice: |翻开书架摘录|synopsis-|www\.bilibili\.com|&page=/m);
        for (const card of shelf) expect(prompt).not.toContain(card.title);
        if (!eligible) {
          expect(prompt).not.toMatch(/^here: .*\bshelf\b/m);
          if (guidance) expect(prompt).toContain("<PlaceReceipt>");
          return { sessionId, createdNewSession: true, text: "", thinking: "", metrics: emptyMetrics(), toolCallsCount: 0 };
        }
        const tools = actorTools(actors.mcp, sessionId, prompt);
        expect(await tools.act()).toMatchObject({ worlds: expect.arrayContaining(["shelf"]) });
        expect(await tools.act("shelf")).toMatchObject({ actions: { list: expect.any(String), open: expect.any(String) } });
        expect(request).not.toHaveBeenCalled();
        const list = await tools.act("shelf", "list") as { items: { item: string; title: string }[] };
        expect(list.items.map(row => row.title)).toEqual(shelf.map(card => card.title));
        expect(JSON.stringify(list)).not.toMatch(/synopsis-|www\.bilibili\.com|&page=/);
        const second = list.items.find(row => row.title === sequel.title)!.item;
        expect(list.items.find(row => row.title === song.title)!.item).not.toBe(second);
        expect(request).toHaveBeenCalledTimes(1);
        expect(await tools.act("shelf", "open", { item: second })).toEqual({
          stage: "completed", externalData: true, excerptOnly: true,
          items: [{ source: sequel.source, title: sequel.title, excerpt: sequel.excerpt }],
        });
        return { sessionId, createdNewSession: true, text: "", thinking: "", metrics: emptyMetrics(), toolCallsCount: 4 };
      });
    const result = await dispatchWorldInputToAgentSession(id, [{
      id: "letter", sender: { id: "guest", name: "visitor" }, world: pin.world,
      partId: scenario === "other channel" ? "other" : pin.channelId, content: guidance ? scenario : "在看什么？", timestamp: later,
      metadata: scenario === "other actor" ? { targetPersona: "another" } : undefined,
    }], root, {
      provider: "mock",
      modelId: "mock",
      runtime: { dataRoot: root, actors },
      globalCfg: cfg,
    });
    expect(host).toHaveBeenCalledTimes(1);
    expect(browse).not.toHaveBeenCalled();
    expect(result.replyText).toBe("");
    if (!eligible) {
      expect(request).not.toHaveBeenCalled();
      menu.dispose();
      return;
    }
    const calls = request.mock.calls.map(([path, init]) => {
      expect(path).toBe("/world/personal/discoveries");
      expect(init.method).toBe("POST");
      return JSON.parse(String(init.body));
    });
    expect(calls).toEqual([offer, { ...offer, action: "open", args: { item: expect.any(String) } }]);
    expect((await menu.ownerRequest(new Request("http://fixture.invalid/world/personal/discoveries", {
      method: "POST", body: JSON.stringify({ ...calls[1], instance: "another" }),
    }))).status).toBe(404);
    menu.dispose();
    expect(getTrajectory(dir, id, pin, 4, later + 5).weeks.at(-1)?.page).toBe(2);
    expect(readPageReceipts(dir, readingRoute(pin), later + 5, t).map(row => row.item))
      .toEqual([pageId(past), pageId(sequel)]);
  });
});
