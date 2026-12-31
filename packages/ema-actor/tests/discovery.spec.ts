import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import {
  reactionSample,
  publicReactions,
  stickerDrawerTags,
} from "@prism-shadow/ema-action/public-reactions.js";
import { EmaStickerStore } from "@prism-shadow/ema-action/sticker-store.js";
import { buildWorldAgentTurnPrompt } from "@prism-shadow/ema-cognition/world-turn.js";
import {
  DiscoveryShelf,
  refreshDiscoveryShelf,
  readDiscoveryShelf,
} from "@prism-shadow/ema-world/reading/discovery.js";
import { receivePlaceGuidance } from "@prism-shadow/ema-world/reading/places.js";
import type { browseSurfFeed } from "@prism-shadow/ema-world/reading/surf-feeds.js";
import { parseActivitiesConfig } from "../src/activities/config.js";
import { EmaActivityStore } from "../src/activities/store.js";

const hour = 3600000,
  now = Date.parse("2026-12-14T09:00:00Z"),
  channel = "qqbot:group:LAB";
const pin = {
  world: "qqbot",
  channelId: channel,
  scope: channel,
  publicShelf: true,
  stickerDrawer: true,
  interests: { topics: ["music"], bilibiliEnabled: true, rssFeeds: ["https://example.org/feed"] },
};
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "ema-discovery-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const browse: typeof browseSurfFeed = async (o) => {
  const rss = o?.source === "rss",
    source = rss ? ("rss" as const) : ("bilibili_popular" as const);
  const items = (
    rss
      ? [
          ["flower", "https://example.org/a?ref=track#frag"],
          ["offsite", "https://other.org/news"],
          ["noise", "https://example.org/"],
        ]
      : [
          ["music <sample>", "https://www.bilibili.com/video/BV1TEST00123"],
          ["stray", "https://www.bilibili.com/account"],
          ["rabbits", "https://www.bilibili.com/video/BV2TEST00456"],
        ]
  ).map(([title, url], i) => ({ source, title, url, id: String(i) }));
  return { ok: true, source, count: items.length, items };
};
describe("passive discovery and intentional curation", () => {
  it("uses an ordinary World observation, not a chat turn or timer, to refresh a stale shelf", async () => {
    const dir = tmp(), local = { ...pin, world: "studio", channelId: "room", scope: "desk",
      interests: { topics: ["not a search"], bilibiliEnabled: true, maxItemsPerBrowse: 1 } };
    const calls: unknown[] = [];
    const shelf = new DiscoveryShelf(async options => {
      calls.push(options);
      return browse(options);
    });
    try {
      expect(shelf.read(dir, local, () => local, now).cards).toEqual([]);
      expect(shelf.read(dir, local, () => local, now).cards).toEqual([]);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ source: "bilibili_popular", timeoutMs: 5500, limit: 1 });
      expect(JSON.stringify(calls)).not.toMatch(/not a search|desk|room|studio/);
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(shelf.read(dir, local, () => local, now + 2 * hour - 1).cards).toHaveLength(1);
      expect(calls).toHaveLength(1);
      expect(shelf.read(dir, local, () => local, now + 2 * hour).cards).toHaveLength(1);
      expect(calls).toHaveLength(2);
      expect(existsSync(join(dir, "public-shelf-bili.json"))).toBe(false);
    } finally { shelf.dispose(); }
  });

  it.each(["revoke", "stop", "close"] as const)("drops a delayed result on %s without blocking old evidence", async mode => {
    const dir = tmp(), local = { ...pin, interests: { topics: [], bilibiliEnabled: true } };
    await refreshDiscoveryShelf(dir, local, now, browse);
    const gate = Promise.withResolvers<void>();
    let active = true, signal: AbortSignal | undefined;
    const shelf = new DiscoveryShelf(async options => {
      signal = options?.signal;
      await gate.promise;
      return browse(options);
    });
    const old = readDiscoveryShelf(dir, local, now);
    const current = () => active ? local : undefined;
    try {
      expect(shelf.read(dir, local, current, now + 3 * hour).cards).toEqual(old);
      expect(signal?.aborted).toBe(false);
      if (mode === "close") {
        shelf.dispose();
        expect(signal?.aborted).toBe(true);
        expect(shelf.read(dir, local, current, now + 3 * hour).cards).toEqual([]);
      } else if (mode === "stop") {
        shelf.stop(dir);
        expect(signal?.aborted).toBe(true);
      } else active = false;
      gate.resolve();
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(readDiscoveryShelf(dir, local, now + 3 * hour)).toEqual(old);
    } finally { shelf.dispose(); }
  });

  it("rechecks the place while a result is in flight, not only the role's shelf switch", async () => {
    const dir = tmp();
    const local = { ...pin, placeGuides: [{ world: "web", channelId: "desk", senderId: "owner" }] };
    const guide = (content: string) => receivePlaceGuidance(dir, local, [{
      content, timestamp: now, world: "web", partId: "desk", id: "request",
      sender: { id: "owner", name: "owner" },
    }]);
    const shelf = new DiscoveryShelf(browse);
    try {
      expect(shelf.read(dir, local, () => local, now).cards).toEqual([]);
      expect(guide("先别逛：B站")).toHaveLength(1);
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(guide("恢复：B站")).toHaveLength(1);
      expect(readDiscoveryShelf(dir, local, now)).toEqual([]);
    } finally { shelf.dispose(); }
  });

  it("does nothing by default and rejects text-valued opt-ins", async () => {
    const dir = tmp();
    let n = 0;
    await refreshDiscoveryShelf(dir, { ...pin, publicShelf: false }, now, async (o) => {
      n++;
      return browse(o);
    });
    expect(n).toBe(0);
    for (const key of ["public_shelf", "sticker_drawer"])
      expect(() =>
        parseActivitiesConfig(
          { personas: { demo: { world: "qqbot", channel_id: channel, [key]: "true" } } },
          "test",
        ),
      ).toThrow(key);
  });
  it("refreshes one due source at a time; keeps canonical publication links only", async () => {
    const dir = tmp();
    const [first, racing] = await Promise.all([
      refreshDiscoveryShelf(dir, pin, now, browse),
      refreshDiscoveryShelf(dir, pin, now, browse),
    ]);
    expect(first?.fresh).toBe(2);
    expect(racing).toBeUndefined();
    expect((await refreshDiscoveryShelf(dir, pin, now + 1, browse))?.fresh).toBe(1);
    expect(await refreshDiscoveryShelf(dir, pin, now + 2, browse)).toBeUndefined();
    const all = readDiscoveryShelf(dir, pin, now + 5);
    expect(all.map((c) => c.title)).toEqual(["music <sample>", "rabbits", "flower"]);
    expect(all[2].url).toBe("https://example.org/a");
    expect(readDiscoveryShelf(dir, { ...pin, publicShelf: false }, now + 5)).toEqual([]);
  });
  it("keeps the entire catalogue in publication order regardless of interests, hour or social sightings", async () => {
    const dir = tmp(),
      shelf = new DiscoveryShelf(browse),
      seen = new EmaActivityStore(":memory:");
    try {
      await refreshDiscoveryShelf(dir, pin, now, browse);
      await refreshDiscoveryShelf(dir, pin, now, browse);
      const cards = readDiscoveryShelf(dir, pin, now);
      const catalogue = { cards, guidance: [], readable: false };
      expect(cards).toHaveLength(3);
      expect(shelf.read(dir, pin, undefined, now)).toEqual(catalogue);
      seen.markSocialItemsSeen([cards[0].url], now);
      expect(seen.filterUnseenSocialUrls([cards[0].url], now)).toEqual([]);
      const other = { ...pin, interests: { ...pin.interests, topics: ["flower"] } };
      expect(shelf.read(dir, other, undefined, now + hour)).toEqual(catalogue);
      expect(existsSync(join(dir, "personal-memo.sqlite"))).toBe(false);
      expect(seen.filterUnseenSocialUrls([cards[0].url], now + 15 * 24 * hour)).toEqual([
        cards[0].url,
      ]);
    } finally {
      shelf.dispose();
      seen.dispose();
    }
  });
  it("retains a stale source on failure only up to its original TTL", async () => {
    const dir = tmp();
    const only = { ...pin, interests: { topics: [], bilibiliEnabled: true } };
    await refreshDiscoveryShelf(dir, only, now, browse);
    expect(
      await refreshDiscoveryShelf(dir, only, now + 3 * hour, async () => {
        throw new Error("offline");
      }),
    ).toMatchObject({ fresh: 0, retained: 2 });
    expect(await refreshDiscoveryShelf(dir, only, now + 3 * hour + 1, browse)).toBeUndefined();
    expect(readDiscoveryShelf(dir, only, now + 73 * hour)).toEqual([]);
  });
  it("keeps a licensed preview out of the personal vault until an explicit choice", () => {
    const dir = tmp(),
      person = tmp(),
      seen = new EmaActivityStore(":memory:");
    const root = join(dir, "public-reactions");
    mkdirSync(root);
    const png = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
      "hex",
    );
    const item = {
      file: "a".repeat(40) + ".png",
      sha256: createHash("sha256").update(png).digest("hex"),
      name: "fixture",
    };
    writeFileSync(join(root, item.file), png);
    writeFileSync(
      join(root, "index.json"),
      JSON.stringify({
        repository: "microsoft/fluentui-emoji",
        items: [item, { ...item, file: "../bad.png" }],
      }),
    );
    expect(publicReactions(dir)).toEqual([]);
    writeFileSync(join(root, "LICENSE"), "fixture");
    expect(publicReactions(dir)).toHaveLength(1);
    try {
      const pic = reactionSample(dir, person, seen, now)!;
      expect(pic.image).toBe("data:image/png;base64," + png.toString("base64"));
      seen.markSocialItemsSeen([pic.slot], now);
      expect(reactionSample(dir, person, seen, now + 1000)).toBeUndefined();
      expect(reactionSample(dir, person, seen, now + 5 * hour)?.key).toBe(pic.key);
      expect(existsSync(join(person, "stickers.sqlite"))).toBe(false);
      const personal = new EmaStickerStore(person);
      try {
        expect(personal.list()).toHaveLength(0);
        personal.save({ filePath: pic.filePath, tags: ["自己取的"] });
        personal.save({ filePath: pic.filePath, tags: ["再用"] });
        expect(personal.list()).toHaveLength(1);
        expect(stickerDrawerTags(person)).toContain("再用");
        expect(reactionSample(dir, person, seen, now + 5 * hour)).toBeUndefined();
      } finally {
        personal.close();
      }
      writeFileSync(pic.filePath, Buffer.concat([png, Buffer.from("tamper")]));
      expect(reactionSample(dir, tmp(), seen, now + 5 * hour)).toBeUndefined();
    } finally {
      seen.dispose();
    }
  });
  it("keeps attachment status without teaching file access or sticker commands", () => {
    const render = (kind: "image" | "sticker", status: string) =>
      buildWorldAgentTurnPrompt(
        [
          {
            id: "a",
            partId: channel,
            world: "qqbot",
            timestamp: now,
            sender: { id: "x", name: "x" },
            content: "fixture",
            attachments: [{ kind, localPath: "/demo.png", sha256: "abc", platformRef: status }],
          },
        ],
        now,
        { dialogue: "native", inlineImagesCount: status === "inline_preview" ? 1 : 0 },
      );
    for (const prompt of [render("image", "inline_preview"), render("sticker", "inline_preview")]) {
      expect(prompt).toContain("1 张预览图");
      expect(prompt).toContain('status="inline_preview"');
      expect(prompt).not.toMatch(/demo\.png|path=|ema sticker|本地路径/);
    }
    const unseen = render("sticker", "scratchpad_only");
    expect(unseen).toContain('status="scratchpad_only"');
    expect(unseen).not.toMatch(/张预览图|demo\.png|path=|ema sticker/);
  });
});
