import { afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseActivitiesConfig } from "../src/config-parsers.js";
import {
  placeStatus,
  receivePlaceGuidance,
  readDiscoveryShelf,
  refreshDiscoveryShelf,
  DiscoveryShelf,
  buildWorldAgentTurnPrompt,
  type EmaInput,
} from "../src/index.js";
import type { browseSurfFeed } from "../src/activities/surf-feeds.js";
import { pollPlaceGuides, telegramPlaceInputs } from "../src/cli/telegram-places.js";
const raw = {
  world: "qqbot",
  channel_id: "qqbot:group:lab",
  initiative: "outgoing",
  public_shelf: true,
  place_address: "小伙伴",
  place_feeds: true,
  place_aliases: { "books.example.org": "书店" },
  place_guides: [
    { world: "qqbot", channel_id: "qqbot:group:lab", sender_id: "member" },
    { world: "web", channel_id: "desk", sender_id: "a" },
    { world: "telegram", channel_id: "12", sender_id: "12" },
  ],
  interests: {
    topics: ["old"],
    bilibili_enabled: true,
    rss_feeds: ["https://books.example.org/feed"],
  },
};
const config = (extra: object = {}) =>
  parseActivitiesConfig({ personas: { fixture: { ...raw, ...extra } } }, "fixture").personas
    .fixture;
const pin = config(),
  now = Date.parse("2026-12-14T12:00:00+08:00");
const update = (text: string, extra: object = {}, id = 42) => ({
  update_id: id,
  message: {
    chat: { type: "private", id: 12 },
    from: { id: 12, is_bot: false },
    text,
    date: now / 1000,
    ...extra,
  },
});
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "ema-places-test-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const event = (content: string, extra: Partial<EmaInput> = {}): EmaInput => ({
  id: "demo",
  world: pin.world,
  partId: pin.channelId,
  sender: { id: "member", name: "A" },
  content,
  timestamp: now,
  ...extra,
});
const send = (d: string, text: string, extra: Partial<EmaInput> = {}) =>
  receivePlaceGuidance(d, pin, [event(text, extra)]);
const browse: typeof browseSurfFeed = async (o) => {
  const source = o?.source === "rss" ? ("rss" as const) : ("bilibili_popular" as const);
  const items = (source === "rss" ? ["dance", "poetry"] : ["old"]).map((title, i) => ({
    title,
    id: String(i),
    source,
    url:
      source === "rss"
        ? new URL("/article/" + i, o?.rssUrl).href
        : "https://www.bilibili.com/video/BV1TEST00123",
  }));
  return { ok: true, source, count: items.length, items };
};
const shelf = new DiscoveryShelf(browse);
const catalogue = (d: string) => shelf.read(d, pin, undefined, now);
describe("places: input world, destinations and actor are independent", () => {
  it("requires explicit guide bindings and names", () => {
    for (const extra of [
      { place_guides: [{ world: "web" }] },
      { place_aliases: { "example.org": "B站" } },
      { place_address: "=" },
      { place_feeds: "true" },
    ])
      expect(() => config(extra)).toThrow(/place/);
    const d = temp();
    expect(
      receivePlaceGuidance(d, { ...pin, placeGuides: undefined }, [event("先别逛：B站")]),
    ).toEqual([]);
    expect(receivePlaceGuidance(d, { ...pin, publicShelf: false }, [event("先别逛：B站")])).toEqual(
      [],
    );
    expect(existsSync(join(d, "places.sqlite"))).toBe(false);
  });
  it("does not learn from incidental speech, quoted commands, other people or receipts", () => {
    const d = temp();
    for (const line of [
      "我是女孩子，从来不逛书店",
      "你会去逛：B站吗？",
      "他说，先别逛：书店",
      "推荐你去逛：https://example.org/",
      "取消推荐：我?",
      "先别逛：书店\n先别逛：B站",
    ])
      expect(send(d, line)).toEqual([]);
    for (const extra of [
      { partId: "other" },
      { world: "other" },
      { replyTo: "previous" },
      { sender: { name: "A", id: "guest" } },
      { attachments: [{ kind: "image" as const }] },
    ])
      expect(send(d, "先别逛：书店", extra)).toEqual([]);
    expect(existsSync(join(d, "places.sqlite"))).toBe(false);
  });
  it("reports a named source and topic as guidance, not a choice or a ranking", async () => {
    const d = temp();
    await refreshDiscoveryShelf(d, pin, now, browse);
    await refreshDiscoveryShelf(d, pin, now, browse);
    const { cards } = catalogue(d);
    expect(cards.map(c => c.title)).toEqual(["old", "dance", "poetry"]);
    expect(send(d, "小伙伴，以后多去书店逛逛。")).toEqual(["已记下推荐。这次只更新了偏好，没有打开内容。"]);
    expect(send(d, "你可以去书店看看呀")).toHaveLength(1);
    expect(catalogue(d)).toEqual({ cards, readable: false, guidance: [{ source: "books.example.org", topic: "" }] });
    send(d, "推荐你去逛：书店 / poetry");
    expect(catalogue(d)).toEqual({ cards, readable: false, guidance: [{ source: "books.example.org", topic: "poetry" }] });
    expect(shelf.read(d, { ...pin, scope: "other" }, undefined, now).guidance).toEqual([]);
    send(d, "取消推荐：书店");
    expect(catalogue(d)).toEqual({ cards, readable: false, guidance: [] });
  });
  it("respects pauses during refresh, cached display and topic updates", async () => {
    const d = temp();
    expect(send(d, "先别逛书店了")).toEqual(["已暂停在书架上显示该来源。"]);
    expect(send(d, "去逛：书店 / dance")[0]).toContain("仍暂停");
    expect((await refreshDiscoveryShelf(d, pin, now, browse))?.source).toBe("B站");
    expect(await refreshDiscoveryShelf(d, pin, now, browse)).toBeUndefined();
    const paused = catalogue(d);
    expect(paused.guidance).toEqual([]);
    expect(paused.cards.map(c => c.title)).toEqual(["old"]);
    send(d, "恢复：书店");
    await refreshDiscoveryShelf(d, pin, now, browse);
    expect(catalogue(d).guidance).toEqual([{ source: "books.example.org", topic: "dance" }]);
    expect(catalogue(d).cards).toHaveLength(3);
    send(d, "先别逛：书店");
    expect(catalogue(d)).toEqual(paused);
    expect(send(d, "恢复：书店", { timestamp: now - 1 })[0]).toContain("忽略");
    expect(catalogue(d)).toEqual(paused);
  });
  it("keeps unsupported names pending, not as unfounded capabilities", () => {
    const d = temp();
    expect(send(d, "去逛：新书店")[0]).toContain("尚无");
    const info = placeStatus(d, pin);
    expect(info.wanted).toEqual(["新书店"]);
    expect(info.preferred).toEqual([]);
    expect(send(d, "你能逛哪里？")[0]).not.toContain("新书店");
    const connected = placeStatus(d, { ...pin, placeAliases: { "books.example.org": "新书店" } });
    expect(connected.preferred[0].source).toBe("books.example.org");
    expect(connected.wanted).toEqual([]);
    send(d, "取消推荐：新书店");
    expect(placeStatus(d, pin).wanted).toEqual([]);
  });
  it("accepts only private, direct, current Telegram requests and advances offsets without sending text to an actor", async () => {
    const d = temp();
    const line = "/pause B站";
    const bad = [
      { chat: { id: 12, type: "group" } },
      { forward_origin: {} },
      { via_bot: {} },
      { reply_to_message: {} },
      { from: { id: 12, is_bot: true } },
      { from: { id: 15, is_bot: false } },
      { date: now / 1000 - 1 },
    ];
    expect(
      telegramPlaceInputs(
        bad.map((x) => update(line, x)),
        now / 1000,
      ),
    ).toEqual([]);
    const unknown = update(line, {
      from: { id: 13, is_bot: false },
      chat: { type: "private", id: 13 },
    });
    expect(receivePlaceGuidance(d, pin, telegramPlaceInputs([unknown]))).toEqual([]);
    let calls = 0;
    const poll = async (r: { allowed_updates: string[] }) => {
      calls++;
      expect(r.allowed_updates).toEqual(["message"]);
      return [update(line)];
    };
    const step = await pollPlaceGuides(d, pin, poll, now / 1000);
    expect(step).toEqual({ offset: 43, handled: 1 });
    expect(placeStatus(d, pin).paused).toEqual(["B站"]);
    expect((await pollPlaceGuides(d, pin, poll, now / 1000, step.offset)).handled).toBe(0);
    await expect(pollPlaceGuides(d, { ...pin, placeGuides: [] }, poll, 0)).rejects.toThrow(
      /No private/,
    );
    expect(calls).toBe(2);
    send(d, "恢复：B站", { world: "web", partId: "desk", sender: { id: "a", name: "" } });
    expect(placeStatus(d, pin).paused).toEqual([]);
  });
  it("registers, fetches and removes an explicit public feed without treating its text as a request", async () => {
    const d = temp(),
      add = "订阅公开源：舞台 https://stage.example.org/rss.xml";
    expect(receivePlaceGuidance(d, { ...pin, placeFeeds: false }, [event(add)])[0]).toContain(
      "未开放",
    );
    expect(send(d, add)).toEqual(["已登记公开源。本次没有访问，尚未验证是否可读。"]);
    expect(readDiscoveryShelf(d, pin, now)).toEqual([]);
    expect(send(d, add)[0]).toContain("未覆盖");
    send(d, "先别逛：B站");
    send(d, "先别逛：书店");
    expect((await refreshDiscoveryShelf(d, pin, now, browse))?.source).toBe("stage.example.org");
    expect(readDiscoveryShelf(d, pin, now)).toHaveLength(2);
    expect(send(d, "取消订阅：舞台")).toEqual(["已取消自订来源，书架不再显示它的缓存。"]);
    expect(readDiscoveryShelf(d, pin, now)).toHaveLength(0);
    expect(send(d, "取消订阅：书店")[0]).toContain("没有");
  });
  it("does not make free-form text, unapproved URLs or private feeds into destinations", () => {
    const d = temp();
    for (const url of [
      "http://example.org/feed",
      "https://example.org/feed?key=private",
      "https://example.org/profile",
      "https://localhost/rss",
      "https://t.me/rss",
      "https://name@example.org/feed",
    ])
      expect(send(d, "订阅公开源：错误 " + url)[0]).toContain("未添加");
    expect(Object.keys(placeStatus(d, pin).configured)).toHaveLength(2);
  });
  it("fails closed on an unreadable local preference store", async () => {
    const d = temp();
    writeFileSync(join(d, "places.sqlite"), "fixture");
    expect(await refreshDiscoveryShelf(d, pin, now, browse)).toBeUndefined();
    expect(readDiscoveryShelf(d, pin, now)).toEqual([]);
  });
  it("keeps initiative on an incoming turn gender-neutral and escapes place receipts", () => {
    const r = buildWorldAgentTurnPrompt([event("hi")], now, {
      initiative: "outgoing",
      placeReceipts: ["<note>"],
    });
    expect(r).not.toMatch(/找他|想他|他的兴趣/);
    expect(r).toContain("<PlaceReceipt>&lt;note&gt;</PlaceReceipt>");
  });
});
