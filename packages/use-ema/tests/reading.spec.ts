import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  DiscoveryShelf, readDiscoveryShelf, readingRoute, readPageReceipts, receivePlaceGuidance, refreshDiscoveryShelf, SimpleEmaRouter,
  type DiscoveryCard, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { registerHubStickerAndSurfRoutes } from "../src/routes/hub-sticker-surf-routes.js";
import { openReading } from "../src/services/media-choices.js";
import { originRequest } from "../src/services/origin-store.js";
import { nextReading, pageId } from "../src/services/reading.js";
import { getTrajectory } from "../src/services/trajectory.js";

const id = "demo", hour = 3_600_000, t = new Date(2026, 11, 11, 20, 10).getTime();
const pin = {
  world: "test", channelId: "test-room", scope: "test-scope", publicShelf: true,
  interests: { topics: [], bilibiliEnabled: true },
};
const audience = { world: pin.world, channel: pin.channelId };
const first = {
  title: "雨声 <Test>", url: "https://www.bilibili.com/video/BV1TEST00123",
  source: "B站", excerpt: "only-the-excerpt", fetchedAt: t,
};
const second = {
  ...first, url: "https://www.bilibili.com/video/BV1TEST00456", title: "另一篇", excerpt: "never-opened",
};
const route = "/world/personal/discoveries";
const ready = () => {};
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
  const router = new SimpleEmaRouter();
  const world = registerHubStickerAndSurfRoutes({ router }, { loadLatestConfig: () => cfg }, new DiscoveryShelf(browse));
  clean.push(world.dispose);
  const request = async (path: string, init: RequestInit, owner?: string) =>
    (owner === "actor"
      ? await world.ownerRequest(new Request("http://local" + path, init))
      : await router.app.request(path, init)).json();
  const send = (payload: object = {}) => request(route, {
    method: "POST", body: JSON.stringify({ persona: id, turn: "one", online: true, ...payload }),
  }, "actor");
  const cache = (cards: DiscoveryCard[] = [first, second]) =>
    refreshDiscoveryShelf(dir, pin, Date.now(), async () => ({
      source: "bilibili_popular", ok: true, count: cards.length,
      items: cards.map(({ title, excerpt, url, author, tag }, i) => ({
        id: String(i), source: "bilibili_popular" as const, title, summary: excerpt, url, author, tag,
      })),
    }));
  const receipts = () => readPageReceipts(dir, readingRoute(pin), Date.now(), t);
  return { dir, instance, publish, clock, cache, request, send, personas, router, world, receipts };
}

describe("World-owned public reading", () => {
  it("honours one guided source and topic without replacing a refusal or an actual reading trail", async () => {
    const f = fixture();
    const guide = { world: "studio", channelId: "desk", senderId: "owner" };
    const configured = { ...pin, placeGuides: [guide],
      interests: { ...pin.interests, rssFeeds: ["https://books.example.org/rss"] } };
    f.personas[id] = configured;
    expect(originRequest(f.dir, "POST", { id, confirm: true, revision: 0,
      taste: { facets: [], skipGags: false, seek: ["雨声"], skip: ["旧刊"] } }).status).toBe(200);
    await f.cache();
    await refreshDiscoveryShelf(f.dir, configured, t, async () => ({
      ok: true, source: "rss", count: 3,
      items: ["画册", "旧刊诗集", "新诗集"].map((title, i) => ({
        id: String(i), source: "rss" as const, title, summary: "本地摘要", url: "https://books.example.org/" + i,
      })),
    }));
    const advise = (content: string) => receivePlaceGuidance(f.dir, configured, [{
      id: "note", content, timestamp: t, world: guide.world, partId: guide.channelId,
      sender: { id: guide.senderId, name: "owner" },
    }]);
    expect((await f.send()).items[0].title).toBe(first.title);
    expect(advise("去逛：books.example.org / 诗集")).toHaveLength(1);
    const choices = [{ title: "新诗集" }, { title: first.title }];
    expect((await f.send()).items).toMatchObject(choices);
    await f.send({ close: true, presented: true });
    const arrival = () => f.send({ ...audience, online: false });
    const menu = await arrival();
    expect(menu.items).toMatchObject(choices);
    expect(f.receipts()).toEqual([]);
    await f.send({ page: menu.items[1].page });
    f.clock.mockReturnValue(t + 3 * hour);
    expect((await arrival()).items).toMatchObject([choices[0], { title: first.title, revisit: true }]);
    expect(advise("先别逛：books.example.org")).toHaveLength(1);
    expect((await arrival()).items).toMatchObject([{ source: "B站" }, { source: "B站" }]);
    expect(f.receipts()).toHaveLength(1);
  });

  it("keeps the public cache separate from private actions and never counts a headline", async () => {
    const f = fixture();
    await f.cache([first, { ...second, excerpt: "" }]);
    const get = (suffix = "") => f.router.app.request(route + "?persona=demo" + suffix);
    expect((await get()).status).toBe(200);
    expect((await f.router.app.request(route, { method: "POST", body: "{}" })).status).toBe(405);
    const menu = await f.send();
    expect(menu.items).toEqual([{ source: first.source, title: first.title, page: expect.any(String) }]);
    expect((await get("&page=" + menu.items[0].page)).status).toBe(404);
    expect((await get("&recent=anything")).status).toBe(404);
    expect((await f.world.ownerRequest(new Request("http://local" + route))).status).toBe(404);
    expect((await f.world.ownerRequest(new Request("http://local/other", { method: "POST" }))).status).toBe(404);
    await f.send({ close: true, presented: true });
    expect(f.receipts()).toEqual([]);
    expect((await f.send({ turn: "two" })).recent).toBeUndefined();
  });

  it("uses the same act for observation and arrival; only opening earns an isolated receipt", async () => {
    const f = fixture();
    await f.cache();
    const window = await openReading(id, f.request, true);
    expect(window.choices).toHaveLength(2);
    expect(window.choices[0].label).toContain("&lt;Test&gt;");
    expect(JSON.stringify(window.choices)).not.toContain(first.excerpt);
    await expect(window.choices[0].run(() => { throw Error("expired"); })).rejects.toThrow("expired");
    expect(f.receipts()).toEqual([]);
    const opened = await window.choices[0].run(ready);
    expect(opened).toMatchObject({ stage: "completed", externalData: true, excerptOnly: true,
      items: [{ title: first.title, excerpt: first.excerpt }] });
    expect(await window.choices[0].run(ready)).toBeUndefined();
    await window.close(true);
    expect(await window.choices[1].run(ready)).toBeUndefined();

    f.clock.mockReturnValue(t + hour);
    const chat = await openReading(id, f.request, false, audience);
    expect(chat.choices).toHaveLength(3);
    const recent = await chat.choices[2].run(ready);
    expect(recent).toMatchObject({ items: [{ title: first.title, openedAt: new Date(t).toISOString() }] });
    await chat.close(true);
    expect(f.receipts()).toEqual([{ item: pageId(first), at: t, offered: 0, via: null, prior: null }]);
    expect(existsSync(join(f.dir, "reading.sqlite"))).toBe(false);
    const trail = getTrajectory(f.dir, id, pin, 4, Date.now());
    expect(trail.weeks.at(-1)).toMatchObject({ page: 1, totals: { explore: 1, initiative: 0 } });
    for (const raw of [first.url, second.excerpt, pin.channelId, pin.scope, route])
      expect(JSON.stringify([chat.choices, opened, recent, trail])).not.toContain(raw);
    for (const text of [first.title, first.excerpt]) expect(JSON.stringify([trail, f.receipts()])).not.toContain(text);
  });

  it("does not grant another route, actor, expired turn or a changed instance", async () => {
    const f = fixture();
    await f.cache();
    expect((await f.send({ instance: "another" })).ok).not.toBe(true);
    expect((await f.send({ ...audience, world: "other" })).ok).not.toBe(true);
    expect((await f.send({ ...audience, channel: "other" })).ok).not.toBe(true);
    const { page } = (await f.send()).items[0];
    for (const fields of [{ persona: "other" }, { turn: "other" }, { page: "other" }])
      expect((await f.send({ page, ...fields })).ok).not.toBe(true);
    for (const patch of [{ scope: "other" }, { publicShelf: false }, { world: "other" }, { channelId: "other" },
      { interests: { topics: [], bilibiliEnabled: false } }]) {
      f.personas[id] = { ...pin, ...patch };
      expect((await f.send({ page })).ok).not.toBe(true);
    }
    f.personas[id] = pin;
    f.clock.mockReturnValue(t + hour);
    expect((await f.send({ page })).ok).not.toBe(true);
    const other = await f.send({ turn: "two" });
    f.publish();
    expect((await f.send({ turn: "two", page: other.items[0].page })).ok).not.toBe(true);
    expect(f.receipts()).toEqual([]);
  });

  it("never substitutes a refreshed or expired excerpt behind a live headline", async () => {
    const f = fixture();
    await f.cache();
    f.clock.mockReturnValue(t + 2 * hour);
    const menu = await f.send({ ...audience, online: false });
    await f.cache([{ ...first, excerpt: "replaced" }]);
    expect((await f.send({ page: menu.items[0].page })).ok).not.toBe(true);
    f.clock.mockReturnValue(t + 75 * hour);
    expect((await f.send({ ...audience, online: false })).items).toEqual([]);
    expect(f.receipts()).toEqual([]);
  });

  it("never refreshes for a paused actor; releasing the right instance aborts even after close", async () => {
    const signals: AbortSignal[] = [];
    const f = fixture(async options => {
      const signal = options!.signal!;
      signals.push(signal);
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error("stop"))));
    });
    expect((await f.send({ online: false })).ok).not.toBe(true);
    expect((await f.send({ ...audience, online: false })).items).toEqual([]);
    expect(signals).toHaveLength(0);
    expect((await f.send()).items).toEqual([]);
    await f.send({ close: true, presented: true });
    expect(signals).toHaveLength(1);
    f.world.releaseActor(id, "other");
    expect(signals[0].aborted).toBe(false);
    f.world.releaseActor(id, f.instance);
    expect(signals[0].aborted).toBe(true);
    expect(readDiscoveryShelf(f.dir, pin)).toEqual([]);
  });

  it("keeps a free choice; only a presented follow-up consumes the trail", async () => {
    const f = fixture();
    await f.cache();
    const original = await f.send();
    await f.send({ page: original.items[0].page });
    const offer = () => f.send({ ...audience, online: false });
    f.clock.mockReturnValue(t + hour);
    expect((await offer()).items[0].revisit).toBeUndefined();
    f.clock.mockReturnValue(t + 4 * hour);
    expect((await offer()).items).toMatchObject([{ title: second.title }, { title: first.title, revisit: true }]);
    await f.send({ close: true, presented: false });
    expect((await offer()).items[1].revisit).toBe(true);
    await f.send({ close: true, presented: true });
    expect((await offer()).items[0].revisit).toBeUndefined();
    f.clock.mockReturnValue(t + 49 * hour);
    expect((await offer()).recent).toBeUndefined();
    expect(f.receipts()).toHaveLength(1);
  });

  it("counts one cross-day revisit and never follows it forever", async () => {
    const f = fixture();
    await f.cache([first]);
    const open = async () => {
      const { page } = (await f.send({ ...audience, online: false })).items[0];
      expect((await f.send({ page })).item.excerpt).toBe(first.excerpt);
      expect((await f.send({ page })).ok).not.toBe(true);
      await f.send({ close: true, presented: true });
    };
    await open();
    f.clock.mockReturnValue(t + 12 * hour);
    await open();
    const result = getTrajectory(f.dir, id, pin, 4, Date.now() + 10);
    expect(result.weeks.at(-1)).toMatchObject({ page: 2, returned: 1, totals: { explore: 2 } });
    expect(result.events.find(x => x.previous)).toMatchObject({ kind: "page", previous: t });
    expect(getTrajectory(f.dir, id, { ...pin, scope: "other" }, 4, Date.now()).events).toEqual([]);
    f.clock.mockReturnValue(t + 16 * hour);
    expect((await f.send({ ...audience, online: false })).items[0].revisit).toBeUndefined();
  });

  it.each(["byline", "section"] as const)("links same-source %s once, never across sites", async link => {
    const f = fixture();
    const a = { ...first, author: "Pen", tag: "music" };
    const b = { ...second, author: link === "byline" ? "Pen" : "New", tag: "music" };
    const other = { ...second, url: "https://www.bilibili.com/video/BV1TEST00225", title: "other" };
    await f.cache([a, other, b]);
    await f.send({ page: (await f.send()).items[0].page });
    f.clock.mockReturnValue(t + 4 * hour);
    const alt = { ...b, source: "elsewhere", url: "https://another.example.org/1" };
    expect(nextReading([other, a, alt], Date.now(), undefined, f.receipts()[0])[1].revisit).toBe(true);
    const next = await f.send({ ...audience, online: false });
    expect(next.items).toMatchObject([{ title: other.title }, { title: b.title, relatedBy: link }]);
    expect(JSON.stringify(next)).not.toContain("Pen");
    expect(getTrajectory(f.dir, id, pin, 4, Date.now()).weeks.at(-1)?.related).toBe(0);
    await f.send({ page: next.items[1].page });
    const trail = getTrajectory(f.dir, id, pin, 4, Date.now() + 10);
    expect(trail.weeks.at(-1)).toMatchObject({ page: 2, related: 1, returned: 0 });
    expect(trail.events.find(x => x.via)).toMatchObject({ kind: "page", via: link, fromPage: t });
  });

  it("serves an authorized excerpt without inventing history when the legacy trail is unreadable", async () => {
    const f = fixture();
    await f.cache();
    writeFileSync(join(f.dir, "reading.sqlite"), "not a database");
    const menu = await f.send();
    expect(menu.recent).toBeUndefined();
    expect((await f.send({ page: menu.items[0].page })).item.excerpt).toBe(first.excerpt);
    expect(getTrajectory(f.dir, id, pin, 4, t + hour).warnings).toContain("reading");
  });
});
