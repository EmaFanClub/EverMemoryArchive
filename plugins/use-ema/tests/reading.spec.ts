import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  DiscoveryShelf, readDiscoveryShelf, readingRoute, readPageReceipts, receivePlaceGuidance,
  refreshDiscoveryShelf, type DiscoveryCard,
} from "@prism-shadow/ema-world/reading/index.js";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { registerHubStickerAndSurfRoutes } from "@prism-shadow/EverMemoryArchive/world/hub-sticker-surf-routes";
import { setOrigin } from "@prism-shadow/ema-persona/origin-store.js";
import { pageId } from "@prism-shadow/ema-world/reading/index.js";
import { getTrajectory } from "@prism-shadow/EverMemoryArchive/management/trajectory";

const id = "demo", hour = 3_600_000, t = new Date(2026, 11, 11, 20, 10).getTime();
const pin = {
  world: "test", channelId: "test-room", scope: "test-scope", publicShelf: true,
  interests: { topics: [], bilibiliEnabled: true },
};
const arrival = { world: pin.world, channel: pin.channelId, online: false };
const first = {
  title: "雨声 <Test>", url: "https://www.bilibili.com/video/BV1TEST00123",
  source: "B站", excerpt: "only-the-excerpt", fetchedAt: t,
};
const second = {
  ...first, url: "https://www.bilibili.com/video/BV1TEST00456", title: "另一篇", excerpt: "never-opened",
};
const route = "/world/personal/discoveries";
const itemKey = expect.stringMatching(/^[A-Za-z0-9_-]{16}$/);
const clean: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (clean.length) clean.pop()!();
});

function fixture(browse: ConstructorParameters<typeof DiscoveryShelf>[0] = async () => { throw Error("offline"); }) {
  const root = mkdtempSync(join(tmpdir(), "ema-reading-"));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, id);
  mkdirSync(dir);
  const publish = () => {
    const instance = crypto.randomUUID();
    writeFileSync(join(dir, ".creation.json"), JSON.stringify({
      registered: true, instance, syncResult: { personaId: id },
    }));
    return instance;
  };
  const instance = publish();
  const clock = vi.spyOn(Date, "now").mockReturnValue(t);
  const personas = { [id]: pin };
  const cfg = { personasDir: root, activities: { personas } } as unknown as EmaGlobalConfig;
  const mount = () => {
    const router = new SimpleEmaRouter();
    const world = registerHubStickerAndSurfRoutes({ router }, () => cfg, new DiscoveryShelf(browse));
    clean.push(world.dispose);
    const send = async (payload: object) => {
      const response = await world.ownerRequest(new Request("http://local" + route, {
        method: "POST", body: JSON.stringify({ persona: id, instance, online: true, ...payload }),
      }));
      if (response.status === 404) return;
      expect(response.status).toBe(200);
      return response.json();
    };
    const list = (args: object = {}, actor: object = {}) => send({ ...actor, action: "list", args });
    const open = (item: string, actor: object = {}) => send({ ...actor, action: "open", args: { item } });
    return { send, list, open, router, world };
  };
  const cache = (cards: DiscoveryCard[] = [first, second]) =>
    refreshDiscoveryShelf(dir, pin, Date.now(), async () => ({
      source: "bilibili_popular", ok: true, count: cards.length,
      items: cards.map(({ title, excerpt, url, author, tag }, i) => ({
        id: String(i), source: "bilibili_popular" as const, title, summary: excerpt, url, author, tag,
      })),
    }));
  const receipts = () => readPageReceipts(dir, readingRoute(pin), Date.now(), t);
  return { dir, instance, publish, clock, cache, personas, receipts, mount, ...mount() };
}

describe("World-owned public reading", () => {
  it("reports the entire readable catalogue without ranking it by taste, suggestions or prior visits", async () => {
    const f = fixture();
    const guide = { world: "studio", channelId: "desk", senderId: "owner" };
    const configured = { ...pin, placeGuides: [guide],
      interests: { ...pin.interests, rssFeeds: ["https://books.example.org/rss"] } };
    f.personas[id] = configured;
    expect(setOrigin(f.dir, { id, confirm: true, revision: 0,
      taste: { facets: [], skipGags: false, seek: ["雨声"], skip: ["旧刊"] } })).toMatchObject({ changed: true });
    await f.cache();
    await refreshDiscoveryShelf(f.dir, configured, t, async () => ({
      ok: true, source: "rss", count: 4,
      items: ["画册", "随笔", "新诗集", "旧刊诗集"].map((title, i) => ({
        id: String(i), source: "rss" as const, title, summary: "本地摘要", url: "https://books.example.org/" + i,
      })),
    }));
    const advise = (content: string) => receivePlaceGuidance(f.dir, configured, [{
      id: "note", content, timestamp: t, world: guide.world, partId: guide.channelId,
      sender: { id: guide.senderId, name: "owner" },
    }]);
    const before = await f.list();
    const titles = (menu: { items: { title: string }[] }) => menu.items.map(c => c.title);
    expect(before.count).toBe(6);
    expect(titles(before)).toEqual([first.title, second.title, "画册", "随笔", "新诗集", "旧刊诗集"]);
    expect(before.guidance).toEqual([]);
    expect(advise("去逛：books.example.org / 诗集")).toHaveLength(1);
    const menu = await f.list({}, arrival);
    expect(titles(menu)).toEqual(titles(before));
    expect(menu.guidance).toEqual([{ source: "books.example.org", topic: "诗集" }]);
    expect(f.receipts()).toEqual([]);
    const selected = await f.open(menu.items[5].item);
    expect(selected.items[0].title).toBe("旧刊诗集");
    f.clock.mockReturnValue(t + 3 * hour);
    const later = await f.list({}, arrival);
    expect(titles(later)).toEqual(titles(before));
    expect(later.items.filter((c: { openedAt?: string }) => c.openedAt)).toEqual([
      { source: "books.example.org", title: "旧刊诗集", openedAt: new Date(t).toISOString(), item: itemKey },
    ]);
    expect(advise("先别逛：books.example.org")).toHaveLength(1);
    expect(await f.open(later.items[4].item)).toBeUndefined();
    expect(await f.list({}, arrival)).toMatchObject({ items: [{ source: "B站" }, { source: "B站" }], guidance: [] });
    expect(f.receipts()).toHaveLength(1);
  });

  it("keeps the public cache separate from private actions and never counts a headline", async () => {
    const f = fixture();
    await f.cache([first, { ...second, excerpt: "" }]);
    expect(await f.send({ refreshOnly: true })).toEqual({ ok: true, readable: true });
    const get = (suffix = "") => f.router.app.request(route + "?persona=demo" + suffix);
    expect((await get()).status).toBe(200);
    expect((await f.router.app.request(route, { method: "POST", body: "{}" })).status).toBe(405);
    const menu = await f.list();
    expect(menu).toEqual({ stage: "completed", externalData: true, count: 1, guidance: [],
      items: [{ source: first.source, title: first.title, item: itemKey }] });
    for (const key of ["page", "recent", "item", "refreshOnly", "action", "args"])
      expect((await get("&" + key + "=" + menu.items[0].item)).status).toBe(404);
    expect((await f.world.ownerRequest(new Request("http://local" + route))).status).toBe(404);
    expect((await f.world.ownerRequest(new Request("http://local/other", { method: "POST" }))).status).toBe(404);
    expect((await f.list()).items[0].openedAt).toBeUndefined();
    expect(f.receipts()).toEqual([]);
  });

  it("opens a stable item after World restart without a new menu; only a real opening counts", async () => {
    const f = fixture();
    await f.cache();
    const menu = await f.list();
    const { item } = menu.items[0];
    expect(item).not.toBe(pageId(first));
    expect(JSON.stringify(menu)).not.toContain(first.excerpt);
    f.world.dispose();
    const restarted = f.mount();
    const opened = await restarted.open(item, arrival);
    expect(opened).toEqual({ stage: "completed", externalData: true, excerptOnly: true,
      items: [{ source: first.source, title: first.title, excerpt: first.excerpt }] });
    expect(await restarted.open(item)).toEqual(opened);
    f.clock.mockReturnValue(t + hour);
    const chat = await restarted.list({}, arrival);
    expect(chat.items).toEqual([{ ...menu.items[0], openedAt: new Date(t).toISOString() }, menu.items[1]]);
    expect(f.receipts()).toMatchObject([{ item: pageId(first), at: t }]);
    expect(existsSync(join(f.dir, "reading.sqlite"))).toBe(false);
    const trail = getTrajectory(f.dir, id, pin, 4, Date.now());
    expect(trail.weeks.at(-1)).toMatchObject({ page: 1, totals: { explore: 1, initiative: 0 } });
    for (const raw of [first.url, second.excerpt, pin.channelId, pin.scope, route, f.instance])
      expect(JSON.stringify([chat, opened, trail])).not.toContain(raw);
    for (const text of [first.title, first.excerpt, item]) expect(JSON.stringify([trail, f.receipts()])).not.toContain(text);
  });

  it("rejects old handles, mixed requests and stale items across revocation, scope or instance changes", async () => {
    const f = fixture();
    await f.cache();
    const { item } = (await f.list()).items[0];
    for (const request of [{}, { turn: "one" }, { page: item }, { close: true }, { item }, { q: "" }, { offset: 0 },
      { action: "open", args: {} }, { action: "open", args: { item }, refreshOnly: true }])
      expect(await f.send(request)).toBeUndefined();
    for (const actor of [{ instance: undefined }, { persona: "other" }, { instance: "other" },
      { ...arrival, online: undefined }, { ...arrival, online: "yes" },
      { ...arrival, world: "other" }, { ...arrival, channel: "other" }])
      expect(await f.open(item, actor)).toBeUndefined();
    for (const args of [{ item }, { q: "a".repeat(65) }, { offset: -1 }, { refreshOnly: true }])
      expect(await f.list(args)).toBeUndefined();
    for (const args of [{ item: pageId(first) }, { item, q: "" }, { item, offset: 0 }, { item, persona: "other" }])
      expect(await f.send({ action: "open", args })).toBeUndefined();
    for (const patch of [{ scope: "other" }, { publicShelf: false }, { world: "other" }, { channelId: "other" },
      { interests: { topics: [], bilibiliEnabled: false } }]) {
      f.personas[id] = { ...pin, ...patch };
      expect(await f.open(item)).toBeUndefined();
    }
    f.personas[id] = pin;
    const instance = f.publish();
    expect(await f.open(item)).toBeUndefined();
    expect(await f.open(item, { instance })).toBeUndefined();
    const replacement = (await f.list({}, { instance })).items[0].item;
    expect(replacement).toEqual(itemKey);
    expect(replacement).not.toBe(item);
    expect(f.receipts()).toEqual([]);
  });

  it("never substitutes a refreshed or expired excerpt behind a live headline", async () => {
    const f = fixture();
    await f.cache();
    await f.open((await f.list()).items[0].item);
    f.clock.mockReturnValue(t + 2 * hour);
    const menu = await f.list({}, arrival);
    expect(menu.items[0].openedAt).toBe(new Date(t).toISOString());
    await f.cache([{ ...first, excerpt: "replaced" }]);
    expect(await f.open(menu.items[0].item)).toBeUndefined();
    const current = (await f.list({}, arrival)).items[0];
    expect(current.title).toBe(first.title);
    expect(current.item).not.toBe(menu.items[0].item);
    expect(current.openedAt).toBeUndefined();
    f.clock.mockReturnValue(t + 75 * hour);
    expect(await f.open(current.item)).toBeUndefined();
    expect((await f.list({}, arrival)).items).toEqual([]);
    expect(await f.send({ refreshOnly: true })).toEqual({ ok: true });
    expect(f.receipts()).toMatchObject([{ item: pageId(first), at: t }]);
  });

  it("refreshes without a menu or receipt only for an online, active instance", async () => {
    const signals: AbortSignal[] = [];
    const f = fixture(async options => {
      const signal = options!.signal!;
      signals.push(signal);
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error("stop"))));
    });
    const refresh = { refreshOnly: true };
    for (const fields of [{ online: false }, arrival, { instance: "old" }, { q: "search" }, { action: "list", args: {} }])
      expect(await f.send({ ...refresh, ...fields })).toBeUndefined();
    f.personas[id] = { ...pin, publicShelf: false };
    expect(await f.send(refresh)).toBeUndefined();
    f.personas[id] = pin;
    expect(await f.list({}, { online: false })).toBeUndefined();
    expect((await f.list({}, arrival)).items).toEqual([]);
    expect((await f.list()).items).toEqual([]);
    expect(signals).toHaveLength(0);
    expect(await f.send(refresh)).toEqual({ ok: true });
    expect(await f.send(refresh)).toEqual({ ok: true });
    expect(f.receipts()).toEqual([]);
    expect(signals).toHaveLength(1);
    f.world.releaseActor(id, "other");
    expect(signals[0].aborted).toBe(false);
    f.world.releaseActor(id, f.instance);
    expect(signals[0].aborted).toBe(true);
    expect(readDiscoveryShelf(f.dir, pin)).toEqual([]);
  });

  it("associates author and tag only with their own page, never inferring a sequel or reading", async () => {
    const f = fixture();
    await f.cache([
      { ...first, author: "Pen", tag: "music" },
      { ...second, author: "Pen", tag: "other" },
      { ...second, title: "远行", author: "New", tag: "music", url: "https://www.bilibili.com/video/BV1TEST00225" },
    ]);
    const menu = await f.list();
    expect(menu.items).toHaveLength(3);
    expect(menu.items[2]).toEqual({
      source: "B站", title: "远行", author: "New", tag: "music", item: itemKey,
    });
    expect(JSON.stringify(menu)).not.toContain(second.excerpt);
    expect(await f.list({ q: " peN ", offset: 1 })).toMatchObject({ count: 2, items: [menu.items[1]] });
    expect((await f.list({ q: "music" })).items).toEqual([menu.items[0], menu.items[2]]);
    expect((await f.list({ q: first.excerpt })).count).toBe(0);
    await f.open(menu.items[0].item);
    f.clock.mockReturnValue(t + 4 * hour);
    const next = await f.list({}, arrival);
    expect(next.items[1]).toEqual({
      source: second.source, title: second.title, author: "Pen", tag: "other", item: itemKey,
    });
    expect(next.items[2]).toEqual(menu.items[2]);
    await f.open(next.items[2].item);
    const trail = getTrajectory(f.dir, id, pin, 4, Date.now() + 10);
    expect(trail.events.filter(row => row.kind === "page")).toHaveLength(2);
    expect(trail.events.some(row => row.previous)).toBe(false);
  });

  it("paginates escaped metadata without skipping entries or opening anything", async () => {
    const f = fixture();
    const rssFeeds = Array.from({ length: 4 }, (_, i) => "https://books" + i + ".example.org/rss");
    const configured = { ...pin, interests: { ...pin.interests, bilibiliEnabled: false, rssFeeds, maxItemsPerBrowse: 10 } };
    f.personas[id] = configured;
    for (const url of rssFeeds) await refreshDiscoveryShelf(f.dir, configured, t, async () => ({
      ok: true, source: "rss", count: 10,
      items: Array.from({ length: 10 }, (_, i) => ({
        id: String(i), source: "rss" as const, url: url + "/" + i, summary: "not in the menu",
        title: '"'.repeat(99) + i, author: '"'.repeat(48), tag: '"'.repeat(32),
      })),
    }));
    const head = await f.list();
    expect(head.count).toBe(40);
    expect(head.nextOffset).toBe(head.items.length);
    const tail = await f.list({ offset: head.nextOffset });
    expect(tail.nextOffset).toBeUndefined();
    for (const part of [head, tail]) expect(JSON.stringify(part).length).toBeLessThanOrEqual(15_000);
    expect(new Set([...head.items, ...tail.items].map(row => row.item)).size).toBe(40);
    expect(f.receipts()).toEqual([]);
  });

  it("shows the actual last opening across days and records another only after an explicit choice", async () => {
    const f = fixture();
    await f.cache([first]);
    const { item } = (await f.list({}, arrival)).items[0];
    expect((await f.open(item)).items[0].excerpt).toBe(first.excerpt);
    f.clock.mockReturnValue(t + 12 * hour);
    expect((await f.open(item)).items[0].excerpt).toBe(first.excerpt);
    const result = getTrajectory(f.dir, id, pin, 4, Date.now() + 10);
    expect(result.weeks.at(-1)).toMatchObject({ page: 2, returned: 1, totals: { explore: 2 } });
    expect(result.events.find(x => x.previous)).toMatchObject({ kind: "page", previous: t });
    expect(getTrajectory(f.dir, id, { ...pin, scope: "other" }, 4, Date.now()).events).toEqual([]);
    f.clock.mockReturnValue(t + 64 * hour);
    const menu = await f.list({}, arrival);
    expect(menu.items[0].openedAt).toBe(new Date(t + 12 * hour).toISOString());
    f.personas[id] = { ...pin, scope: "other" };
    expect((await f.list({}, arrival)).items[0].openedAt).toBeUndefined();
    expect(f.receipts()).toHaveLength(2);
  });

  it("serves an authorized excerpt without inventing history when the legacy trail is unreadable", async () => {
    const f = fixture();
    await f.cache();
    writeFileSync(join(f.dir, "reading.sqlite"), "not a database");
    const menu = await f.list();
    expect(menu.items[0].openedAt).toBeUndefined();
    expect((await f.open(menu.items[0].item)).items[0].excerpt).toBe(first.excerpt);
    expect(getTrajectory(f.dir, id, pin, 4, t + hour).warnings).toContain("reading");
  });
});
