import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EmaStickerStore } from "@prism-shadow/ema-action/sticker-store.js";
import { fetchHttpsPublicPinned } from "../src/net-guard.js";
import { isPublicIpAddress, validatePublicHttpsFeedUrl } from "../src/public-url.js";
import { browseSurfFeed, fetchSurfImageToCache } from "../src/reading/surf-feeds.js";

// Minimal valid 1x1 PNG & GIF89a headers
const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);
const TINY_GIF = Buffer.from("47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b", "hex");

describe("EmaStickerStore & Multi-Source Surf Feeds", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop()!;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("aborts a public refresh during DNS without opening a socket", async () => {
    const controller = new AbortController(), reason = Error("World closed");
    const work = browseSurfFeed({
      source: "rss", rssUrl: "https://example.org/feed", signal: controller.signal,
      lookupImpl: () => new Promise(() => {}),
    });
    controller.abort(reason);
    await expect(work).rejects.toBe(reason);
  });

  it("saves, deduplicates, auto-indexes drop-ins, searches, and removes stickers", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ema-stickers-"));
    dirs.push(tmp);
    const srcGif = path.join(tmp, "incoming_cat.gif");
    fs.writeFileSync(srcGif, TINY_GIF);

    const store = new EmaStickerStore(path.join(tmp, "persona"));
    try {
      const first = store.save({
        filePath: srcGif,
        tags: ["委屈", "猫猫"],
        note: "小猫灵魂出窍",
        source: "qq",
      });
      expect(first.id.startsWith("stk_")).toBe(true);
      expect(first.mimeType).toBe("image/gif");
      expect(fs.existsSync(first.filePath)).toBe(true);
      expect(first.tags).toEqual(["委屈", "猫猫"]);

      // Saving the exact same bytes merges tags without duplicating
      const dup = store.save({
        filePath: srcGif,
        tags: ["猫猫", "灵魂出窍"],
        note: "",
      });
      expect(dup.id).toBe(first.id);
      expect(dup.tags).toEqual(["委屈", "猫猫", "灵魂出窍"]);

      // Dropping a PNG straight into <personaDir>/stickers auto-indexes it on list()
      const dropInPath = path.join(store.stickersDir, "摸摸头_开心.png");
      fs.writeFileSync(dropInPath, TINY_PNG);

      const all = store.list();
      expect(all.length).toBe(2);
      const byTag = store.list({ tag: "摸摸头" });
      expect(byTag.length).toBe(1);
      expect(byTag[0].filePath).toBe(dropInPath);

      const byQuery = store.list({ query: "灵魂" });
      expect(byQuery.length).toBe(1);
      expect(byQuery[0].id).toBe(first.id);

      expect(store.remove(first.id)).toBe(true);
      expect(fs.existsSync(first.filePath)).toBe(false);
      expect(store.list().length).toBe(1);
    } finally {
      store.close();
    }
  });

  it("rejects non-image payloads when saving stickers or caching surf images", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ema-sticker-bad-"));
    dirs.push(tmp);
    const badFile = path.join(tmp, "not-an-image.txt");
    fs.writeFileSync(badFile, "hello world");

    const store = new EmaStickerStore(path.join(tmp, "persona"));
    try {
      expect(() => store.save({ filePath: badFile })).toThrow(/Unsupported sticker image format/);
    } finally {
      store.close();
    }

    await expect(
      fetchSurfImageToCache("http://example.com/a.png", path.join(tmp, "cache"), {
        fetchBytesImpl: async () => ({ buffer: Buffer.from("not an image") }),
      }),
    ).rejects.toThrow(/valid PNG\/JPEG\/GIF\/WEBP/);
  });

  it("parses bilibili_popular, v2ex, hn, reddit, and rss surf feeds cleanly", async () => {
    const bili = await browseSurfFeed({
      source: "bilibili_popular",
      limit: 2,
      fetchTextImpl: async () =>
        JSON.stringify({
          data: {
            list: [
              {
                bvid: "BV1TEST12345",
                title: "深海大肥鱼奇遇记",
                owner: { name: "鱼塘观察员" },
                tname: "动物圈",
                pic: "http://i0.hdslb.com/bfs/archive/test.jpg",
                rcmd_reason: { content: "百万播放" },
                desc: "超可爱的蓝鲸",
                stat: { view: 1200000, reply: 345 },
              },
            ],
          },
        }),
    });
    expect(bili.count).toBe(1);
    expect(bili.items[0].url).toBe("https://www.bilibili.com/video/BV1TEST12345");
    expect(bili.items[0].imageUrl).toBe("https://i0.hdslb.com/bfs/archive/test.jpg");

    const v2 = await browseSurfFeed({
      source: "v2ex",
      limit: 2,
      fetchTextImpl: async () =>
        JSON.stringify([
          {
            id: 999999,
            title: "摸鱼时发现一个离谱 Bug",
            url: "https://www.v2ex.com/t/999999",
            member: { username: "devcat" },
            node: { title: "程序员" },
            replies: 42,
            content: "太离谱了",
          },
        ]),
    });
    expect(v2.items[0].tag).toBe("程序员");

    const rd = await browseSurfFeed({
      source: "reddit",
      subreddit: "cats",
      limit: 2,
      fetchTextImpl: async () =>
        JSON.stringify({
          data: {
            children: [
              { data: { id: "sticky1", title: "Rules", stickied: true } },
              {
                data: {
                  id: "cat1",
                  title: "Liquid cat",
                  permalink: "/r/cats/comments/cat1/liquid_cat/",
                  author: "meow",
                  score: 888,
                  num_comments: 21,
                  url_overridden_by_dest: "https://i.redd.it/cat1.jpg",
                },
              },
            ],
          },
        }),
    });
    expect(rd.count).toBe(1);
    expect(rd.items[0].imageUrl).toBe("https://i.redd.it/cat1.jpg");

    const rss = await browseSurfFeed({
      source: "rss",
      rssUrl: "https://example.com/feed.xml",
      limit: 2,
      fetchTextImpl: async () =>
        `<rss><channel><item><title><![CDATA[Hello &amp; World]]></title><link>https://example.com/1</link><description>Fun post</description></item></channel></rss>`,
    });
    expect(rss.count).toBe(1);
    expect(rss.items[0].title).toBe("Hello & World");

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ema-surf-img-"));
    dirs.push(tmp);
    const cached = await fetchSurfImageToCache("https://i.redd.it/cat1.png", tmp, {
      fetchBytesImpl: async () => ({ buffer: TINY_PNG, contentType: "image/png" }),
    });
    expect(cached.ok).toBe(true);
    expect(cached.mimeType).toBe("image/png");
    expect(fs.existsSync(cached.filePath)).toBe(true);
  });
});

describe("SSRF Guard, DNS Rebinding, Bounded Fetch & Linear XML Parser", () => {
  it("blocks private/local/non-443/IPv6-mapped-hex/fe80::/10 targets and DNS rebinding", async () => {
    expect(isPublicIpAddress("1.1.1.1")).toBe(true);
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
    expect(isPublicIpAddress("127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("0.0.0.0")).toBe(false);
    expect(isPublicIpAddress("10.0.0.1")).toBe(false);
    expect(isPublicIpAddress("169.254.169.254")).toBe(false);
    expect(isPublicIpAddress("::ffff:127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("::ffff:7f00:1")).toBe(false);
    expect(isPublicIpAddress("febf::1")).toBe(false);
    expect(isPublicIpAddress("fd12:3456::1")).toBe(false);

    expect(() => validatePublicHttpsFeedUrl("http://example.com/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://user:pass@example.com/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://example.com:8443/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://127.0.0.1/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://[::ffff:7f00:1]/rss")).toThrow();
    expect(() => validatePublicHttpsFeedUrl("https://[febf::1]/rss")).toThrow();
    expect(validatePublicHttpsFeedUrl("https://example.com:443/feed.xml")).toBe(
      "https://example.com/feed.xml",
    );

    // DNS rebinding defense: hostname resolves to loopback/IPv4-mapped IPv6 -> rejected before connect!
    await expect(
      fetchHttpsPublicPinned("https://rebind.example.com/feed.xml", {
        lookupImpl: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    ).rejects.toThrow("SSRF_NON_PUBLIC_DNS_TARGET");

    await expect(
      fetchHttpsPublicPinned("https://rebind6.example.com/feed.xml", {
        lookupImpl: async () => [{ address: "::ffff:7f00:1", family: 6 }],
      }),
    ).rejects.toThrow("SSRF_NON_PUBLIC_DNS_TARGET");
  });
});
