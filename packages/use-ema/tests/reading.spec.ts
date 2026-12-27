import { readingChoices } from "../src/services/media-choices.js";
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  buildWorldAgentTurnPrompt,
  buildWorldIdleWakeupPrompt,
  readDiscoveryShelf,
  refreshDiscoveryShelf,
  SimpleEmaRouter,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { registerHubStickerAndSurfRoutes } from "../src/routes/hub-sticker-surf-routes.js";
import type { CompanionRuntime } from "../src/services/companion-runtime.js";
import {
  readingWindow,
  readOfferedPage,
  recallWindow,
  recalledPages,
} from "../src/services/reading.js";
import { nextReading } from "../src/services/reading-plan.js";
import { getTrajectory } from "../src/services/trajectory.js";

const id = "demo",
  hour = 3600000,
  t = new Date(2026, 11, 11, 20, 10).getTime();
const pin = {
  world: "qqbot",
  channelId: "test-room",
  scope: "test-scope",
  initiative: "outgoing" as const,
  publicShelf: true,
  interests: { topics: [], bilibiliEnabled: true },
};
const first = {
  title: "雨声 <Test>",
  url: "https://www.bilibili.com/video/BV1TEST00123",
  source: "B站",
  excerpt: "only-the-excerpt",
  fetchedAt: t - hour,
};
const second = {
  ...first,
  url: "https://www.bilibili.com/video/BV1TEST00456",
  title: "另一篇",
  excerpt: "never-opened",
};
const roots: string[] = [];
const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "ema-reading-"));
  roots.push(d);
  const path = join(d, id);
  mkdirSync(path);
  return path;
};
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});
const open = (d: string, at = t) => {
  const w = readingWindow(d, pin, [first, second], at);
  try {
    return readOfferedPage(d, pin, w.cards[0].page!, [first, second], at + 1);
  } finally {
    w.close(true);
  }
};
const event = {
  targetWorld: pin.world,
  targetChannelId: pin.channelId,
  targetScope: pin.scope,
  policyReason: "allowed",
  canPostProactive: true,
  hoursSinceLastUserMessage: 6,
  unansweredSinceUserCount: 1,
  dialogue: "native" as const,
  initiative: pin.initiative,
  publicShelf: true,
};
const prompt = (discoveries: (typeof first)[], extra = {}) =>
  buildWorldIdleWakeupPrompt({ ...event, discoveries, ...extra }, t);

describe("an actor can pick up one thread on its own time", () => {
  it("offers direct actions, not fake reads, including on an unanswered day", () => {
    const d = dir(),
      w = readingWindow(d, pin, [first, second], t);
    const p = prompt(w.cards);
    expect(p).toContain("&lt;Test&gt;");
    expect(p).not.toContain(w.cards[0].page);
    expect(p).not.toContain(first.url);
    expect(p).not.toContain("/world/personal/discoveries");
    expect(p).toContain("不要追问");
    expect(p).not.toContain(first.excerpt);
    for (const extra of [
      { preview: true },
      { canPostProactive: false },
      { isNightlightCheckin: true },
      { dueSelfSchedule: { kind: "commitment", note: "later", createdAtMs: t, fireAtMs: t } },
      { upcomingSelfSchedules: [{}] },
      { pursuits: [{ id: "a", title: "b", content: "c" }] },
      { initiative: undefined },
      { publicShelf: false },
    ]) {
      expect(prompt(w.cards, extra)).not.toContain("&lt;Test&gt;");
    }
    w.close(true);
    expect(existsSync(join(d, "reading.sqlite"))).toBe(false);
    expect(getTrajectory(d, id, pin, 4, t).weeks.at(-1)?.totals.explore).toBe(0);
  });
  it("never accepts another instance, route, paused/changed item, empty page or expired window", () => {
    const d = dir(),
      w = readingWindow(d, pin, [first, { ...second, excerpt: "" }], t),
      k = w.cards[0].page!;
    expect(w.cards[1].page).toBeUndefined();
    for (const patch of [
      { scope: "other" },
      { channelId: "other" },
      { world: "telegram" },
      { publicShelf: false },
      { initiative: undefined },
    ]) {
      expect(readOfferedPage(d, { ...pin, ...patch }, k, [first], t + 1)).toBeUndefined();
    }
    expect(readOfferedPage(dir(), pin, k, [first], t + 1)).toBeUndefined();
    expect(readOfferedPage(d, pin, k, [second], t + 1)).toBeUndefined();
    expect(readOfferedPage(d, pin, k, [{ ...first, excerpt: "changed" }], t + 1)).toBeUndefined();
    expect(readOfferedPage(d, pin, k, [first], t + hour)).toBeUndefined();
    w.close(false);
    expect(readOfferedPage(d, pin, k, [first], t + 1)).toBeUndefined();
    expect(existsSync(join(d, "reading.sqlite"))).toBe(false);
  });
  it("keeps one new choice and does not turn a return into an endless topic", async () => {
    const d = dir();
    open(d);
    const pick = (at: number) => nextReading(d, pin, [second], [first, second], at);
    expect(await pick(t + hour)).toEqual([second]);
    expect(await pick(t + 49 * hour)).toEqual([second]);
    expect(await nextReading(d, pin, [second], [second], t + 3 * hour)).toEqual([second]);
    const later = t + 4 * hour;
    const list = await pick(later);
    expect(list).toMatchObject([{ title: second.title }, { title: first.title, revisit: true }]);
    readingWindow(d, pin, list, later).close(false);
    expect(await pick(later)).toHaveLength(2);
    readingWindow(d, pin, list, later).close(true);
    expect(await pick(later + hour)).toEqual([second]);
    expect(getTrajectory(d, id, pin, 4, later + hour).weeks.at(-1)?.totals.explore).toBe(1);
  });
  it("deduplicates actual requests; connects a cross-day return and nothing else", async () => {
    const d = dir(),
      later = t + 12 * hour;
    open(d);
    const w = readingWindow(d, pin, await nextReading(d, pin, [], [first], later), later);
    for (let i = 0; i < 2; i++)
      expect(readOfferedPage(d, pin, w.cards[0].page!, [first], later + i)).toEqual(first);
    w.close(true);
    expect(await nextReading(d, pin, [], [first], later + 8 * hour)).toEqual([]);
    const r = getTrajectory(d, id, pin, 4, later + 5);
    expect(r.weeks.at(-1)).toMatchObject({
      page: 2,
      returned: 1,
      totals: { explore: 2, initiative: 0, together: 0 },
    });
    expect(r.events.find((x) => x.previous)).toMatchObject({ kind: "page", previous: t + 1 });
    expect(getTrajectory(d, id, { ...pin, scope: "other" }, 4, later + 5).events).toHaveLength(0);
    const log = readFileSync(join(d, "reading.sqlite"));
    for (const raw of [
      first.title,
      first.url,
      first.excerpt,
      pin.channelId,
      pin.scope,
      w.cards[0].page!,
    ]) {
      expect(log.includes(raw)).toBe(false);
      expect(JSON.stringify(r)).not.toContain(raw);
    }
  });
  it("lets the actor verify its own recent experience without pushing a topic into chat", () => {
    const d = dir(),
      at = t + 2 * hour;
    const lookup = (world = pin.world, channel = pin.channelId, now = at) =>
      recallWindow(d, pin, world, channel, now);
    expect(lookup()).toBeUndefined();
    open(d);
    expect(lookup("other")).toBeUndefined();
    expect(lookup(pin.world, "other")).toBeUndefined();
    expect(lookup(pin.world, pin.channelId, t + 50 * hour)).toBeUndefined();
    const ticket = lookup()!;
    const p = buildWorldAgentTurnPrompt([], at, {
      dialogue: "native",
      initiative: "outgoing",
    });
    expect(p).not.toContain("/world/personal/discoveries");
    expect(p).not.toContain(first.title);
    expect(recalledPages(d, pin, ticket.id, [second], at)).toEqual([]);
    expect(recalledPages(d, pin, ticket.id, [first, second], at)).toMatchObject([
      { title: first.title, openedAt: new Date(t + 1).toISOString() },
    ]);
    expect(recalledPages(d, { ...pin, scope: "other" }, ticket.id, [first], at)).toBeUndefined();
    ticket.close();
    expect(recalledPages(d, pin, ticket.id, [first], at)).toBeUndefined();
    expect(getTrajectory(d, id, pin, 4, at).events).toHaveLength(1);
  });
  it("offers only bound pages and checks the live action before requesting or returning data", async () => {
    const w = readingWindow(dir(), pin, [first, { ...second, excerpt: "" }]);
    let calls = 0;
    const request = async () => {
      calls++;
      return { ok: true, externalData: true, excerptOnly: true, item: first };
    };
    try {
      expect(readingChoices(id, w.cards, undefined)).toEqual([]);
      const choices = readingChoices(id, w.cards, undefined, request);
      expect(choices).toHaveLength(1);
      const expired = () => { throw Error("expired"); };
      await expect(choices[0].run(expired)).rejects.toThrow("expired");
      expect(calls).toBe(0);
      await expect(choices[0].run(() => { if (calls) expired(); })).rejects.toThrow("expired");
      expect(calls).toBe(1);
    } finally {
      w.close(false);
    }
  });
  it("uses the real hub for act; only opening the selected excerpt earns a receipt", async () => {
    const d = dir(),
      base = join(d, "..");
    const now = Date.now();
    await refreshDiscoveryShelf(d, pin, now, async () => ({
      source: "bilibili_popular",
      ok: true,
      count: 2,
      items: [first, second].map((c, i) => ({
        id: String(i),
        source: "bilibili_popular" as const,
        title: c.title,
        summary: c.excerpt,
        url: c.url,
      })),
    }));
    const w = readingWindow(d, pin, readDiscoveryShelf(d, pin, now), now);
    const hub = { router: new SimpleEmaRouter() };
    const cfg = {
      personasDir: base,
      activities: { personas: { demo: pin } },
    } as unknown as EmaGlobalConfig;
    const handlers = registerHubStickerAndSurfRoutes(hub, {
      loadLatestConfig: () => cfg,
    } as CompanionRuntime);
    const get = (suffix: string) =>
      (hub.router as SimpleEmaRouter).app.request(
        "/world/personal/discoveries?persona=demo" + suffix,
      );
    const request = async (route: string, init: RequestInit) => {
      const response = await hub.router.app.request(route, init);
      if (!response.ok) throw Error("Unavailable: " + route);
      return response.json();
    };
    const check = () => {};
    try {
      const choices = readingChoices(id, w.cards, undefined, request);
      expect(choices).toHaveLength(2);
      expect((await get("")).status).toBe(200);
      expect((await get("&page=unknown")).status).toBe(404);
      expect(existsSync(join(d, "reading.sqlite"))).toBe(false);
      const suffix = "&page=" + w.cards[0].page;
      const opened = await choices[0].run(check);
      expect(opened).toMatchObject({
        stage: "completed", externalData: true, excerptOnly: true,
        items: [{ title: first.title, excerpt: first.excerpt }],
      });
      for (const hidden of [w.cards[0].page!, first.url, second.excerpt, id, "/world/"])
        expect(JSON.stringify([choices, opened])).not.toContain(hidden);
      expect(await choices[0].run(check)).toBeUndefined();
      const response = await get(suffix);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({
        excerptOnly: true,
        externalData: true,
        item: { excerpt: first.excerpt },
      });
      w.close(true);
      expect((await get(suffix)).status).toBe(404);
      expect(await choices[1].run(check)).toBeUndefined();
      const recall = recallWindow(d, pin, pin.world, pin.channelId)!;
      const recent = readingChoices(id, [], recall.id, request);
      expect(recent).toHaveLength(1);
      const found = await recent[0].run(check);
      expect(found).toMatchObject({
        stage: "completed", items: [{ title: first.title, excerpt: first.excerpt, openedAt: expect.any(String) }],
      });
      for (const hidden of [recall.id, first.url, second.excerpt, id, "/world/"])
        expect(JSON.stringify([recent, found])).not.toContain(hidden);
      const stale = readingChoices(id, [], recall.id, request);
      recall.close();
      expect(await stale[0].run(check)).toBeUndefined();
      expect(getTrajectory(d, id, pin, 4).weeks.at(-1)?.page).toBe(1);
    } finally {
      w.close(false);
      handlers.dispose();
    }
  });
  it("does not interfere with normal choices when history is unavailable", async () => {
    const d = dir();
    writeFileSync(join(d, "reading.sqlite"), "not a database");
    expect(await nextReading(d, pin, [first], [first], t)).toEqual([first]);
    expect(open(d)).toEqual(first);
    expect(getTrajectory(d, id, pin, 4, t + hour).warnings).toContain("reading");
  });
  it.each(["byline", "section"] as const)(
    "offers another unseen item by %s but keeps a free slot; no chain or false revisit",
    async (link) => {
      const d = dir();
      const a = { ...first, author: "Pen", tag: "music" };
      const b = { ...second, author: link === "byline" ? "Pen" : "New", tag: "music" };
      const other = {
        ...second,
        url: "https://www.bilibili.com/video/BV1TEST00225",
        title: "other",
      };
      const alt = { ...b, source: "elsewhere", url: "https://another.example.org/1" };
      const w = readingWindow(d, pin, [a], t);
      readOfferedPage(d, pin, w.cards[0].page!, [a], t + 1);
      w.close(true);
      const later = t + 4 * hour;
      const all = [a, alt, b, other];
      const choose = (urls: string[]) => nextReading(d, pin, [other], all, later, () => urls);
      expect((await choose([alt.url]))[1]?.revisit).toBe(true);
      const picked = await choose([alt.url, b.url]);
      expect(picked).toMatchObject([{ title: "other" }, { title: b.title, relatedBy: link }]);
      const next = readingWindow(d, pin, picked, later);
      expect(prompt(next.cards)).not.toContain("Pen");
      expect(getTrajectory(d, id, pin, 4, later).weeks.at(-1)?.related).toBe(0);
      readOfferedPage(d, pin, next.cards[1].page!, all, later + 1);
      next.close(true);
      const r = getTrajectory(d, id, pin, 4, later + 30);
      expect(r.weeks.at(-1)).toMatchObject({ page: 2, related: 1, returned: 0 });
      expect(r.events.find((x) => x.via)).toMatchObject({
        kind: "page",
        via: link,
        fromPage: t + 1,
      });
      expect(JSON.stringify(r)).not.toContain("Pen");
      expect(await nextReading(d, pin, [], all, later + 4 * hour)).toEqual([]);
    },
  );
});
