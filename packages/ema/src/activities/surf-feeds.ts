/**
 * @prism-shadow/EverMemoryArchive - Multi-Source Public Surfing & Safe Image Caching
 *
 * Pure mechanism for discovering interesting content across public feeds (Bilibili popular,
 * V2EX hot, Hacker News top, Reddit subreddit hot, and custom public RSS/Atom feeds) and
 * caching public images locally (SSRF-hardened via `net-guard.ts`) for `ema world post --image`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  fetchHttpsPublicPinned,
  fetchHttpsPublicPinnedBytes,
  type PublicDnsLookupFn,
} from "./net-guard.js";

export type SurfFeedSource = "bilibili_popular" | "v2ex" | "hn" | "reddit" | "rss";

export interface SurfFeedItem {
  id: string;
  source: SurfFeedSource;
  title: string;
  url: string;
  author?: string;
  tag?: string;
  score?: number;
  commentsCount?: number;
  summary?: string;
  imageUrl?: string;
}

export interface BrowseSurfFeedOptions {
  source?: SurfFeedSource;
  limit?: number;
  subreddit?: string;
  rssUrl?: string;
  timeoutMs?: number;
  fetchTextImpl?: (url: string, headers?: Record<string, string>) => Promise<string>;
  lookupImpl?: PublicDnsLookupFn;
}

export interface BrowseSurfFeedResult {
  ok: true;
  source: SurfFeedSource;
  subreddit?: string;
  rssUrl?: string;
  count: number;
  items: SurfFeedItem[];
}

export interface CachedSurfImageResult {
  ok: true;
  filePath: string;
  mimeType: string;
  bytes: number;
  sha256: string;
  sourceUrl: string;
}

const MAX_SURF_IMAGE_BYTES = 5 * 1024 * 1024;
const SUBREDDIT_RE = /^[A-Za-z0-9_]{1,40}$/;

function normalizeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("http://")) return `https://${trimmed.slice("http://".length)}`;
  if (trimmed.startsWith("https://")) return trimmed;
  return undefined;
}

function truncateText(raw: unknown, maxChars: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1)}…` : cleaned;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m?.[1] ? decodeXmlEntities(m[1]) : "";
}

function extractAtomLink(block: string): string {
  const m = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (m?.[1]) return m[1].trim();
  return extractXmlTag(block, "link");
}

function detectImageFormat(buf: Buffer): { mimeType: string; ext: string } | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mimeType: "image/png", ext: ".png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: "image/jpeg", ext: ".jpg" };
  }
  if (
    buf.length >= 6 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { mimeType: "image/gif", ext: ".gif" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: ".webp" };
  }
  return null;
}

export async function browseSurfFeed(
  options: BrowseSurfFeedOptions = {},
): Promise<BrowseSurfFeedResult> {
  const source: SurfFeedSource = options.source || "bilibili_popular";
  const limit = Math.max(1, Math.min(20, Math.round(options.limit ?? 8)));
  const timeoutMs = options.timeoutMs ?? 10_000;

  const fetchText =
    options.fetchTextImpl ??
    ((url: string, headers?: Record<string, string>) =>
      fetchHttpsPublicPinned(url, {
        headers,
        timeoutMs,
        maxBytes: 1024 * 1024,
        lookupImpl: options.lookupImpl,
      }));

  if (source === "bilibili_popular") {
    const raw = await fetchText(
      `https://api.bilibili.com/x/web-interface/popular?ps=${limit}&pn=1`,
      {
        Accept: "application/json",
        Referer: "https://www.bilibili.com/",
      },
    );
    const parsed = JSON.parse(raw) as {
      data?: { list?: Array<Record<string, any>> };
    };
    const list = Array.isArray(parsed?.data?.list) ? parsed.data.list : [];
    const items: SurfFeedItem[] = [];
    for (const v of list.slice(0, limit)) {
      const bvid = typeof v.bvid === "string" ? v.bvid.trim() : "";
      const title = truncateText(v.title, 160);
      if (!bvid || !title) continue;
      const reason = truncateText(v.rcmd_reason?.content, 80);
      const desc = truncateText(v.desc, 140);
      items.push({
        id: bvid,
        source,
        title,
        url: `https://www.bilibili.com/video/${bvid}`,
        author: truncateText(v.owner?.name, 48),
        tag: truncateText(v.tname, 32),
        score: typeof v.stat?.view === "number" ? v.stat.view : undefined,
        commentsCount: typeof v.stat?.reply === "number" ? v.stat.reply : undefined,
        summary: reason && desc ? `[${reason}] ${desc}` : reason || desc,
        imageUrl: normalizeHttpsUrl(v.pic),
      });
    }
    return { ok: true, source, count: items.length, items };
  }

  if (source === "v2ex") {
    const raw = await fetchText("https://www.v2ex.com/api/topics/hot.json", {
      Accept: "application/json",
    });
    const list = JSON.parse(raw);
    const arr = Array.isArray(list) ? list : [];
    const items: SurfFeedItem[] = [];
    for (const t of arr.slice(0, limit)) {
      const title = truncateText(t?.title, 160);
      const url = normalizeHttpsUrl(t?.url) || (t?.id ? `https://www.v2ex.com/t/${t.id}` : "");
      if (!title || !url) continue;
      items.push({
        id: String(t?.id ?? items.length + 1),
        source,
        title,
        url,
        author: truncateText(t?.member?.username, 48),
        tag: truncateText(t?.node?.title || t?.node?.name, 32),
        commentsCount: typeof t?.replies === "number" ? t.replies : undefined,
        summary: truncateText(t?.content, 160),
      });
    }
    return { ok: true, source, count: items.length, items };
  }

  if (source === "hn") {
    const idsRaw = await fetchText("https://hacker-news.firebaseio.com/v0/topstories.json", {
      Accept: "application/json",
    });
    const allIds = JSON.parse(idsRaw);
    const topIds = Array.isArray(allIds) ? allIds.slice(0, limit) : [];
    const fetched = await Promise.all(
      topIds.map(async (id: number) => {
        try {
          const itemRaw = await fetchText(
            `https://hacker-news.firebaseio.com/v0/item/${encodeURIComponent(String(id))}.json`,
            { Accept: "application/json" },
          );
          return JSON.parse(itemRaw) as Record<string, any>;
        } catch {
          return null;
        }
      }),
    );
    const items: SurfFeedItem[] = [];
    for (const it of fetched) {
      if (!it || typeof it.title !== "string") continue;
      const idStr = String(it.id ?? "");
      items.push({
        id: idStr,
        source,
        title: truncateText(it.title, 160) || it.title,
        url: normalizeHttpsUrl(it.url) || `https://news.ycombinator.com/item?id=${idStr}`,
        author: truncateText(it.by, 48),
        score: typeof it.score === "number" ? it.score : undefined,
        commentsCount: typeof it.descendants === "number" ? it.descendants : undefined,
      });
    }
    return { ok: true, source, count: items.length, items };
  }

  if (source === "reddit") {
    const sub = (options.subreddit || "memes").trim().replace(/^r\//i, "");
    if (!SUBREDDIT_RE.test(sub)) {
      throw new Error(`Invalid subreddit name "${sub}".`);
    }
    const raw = await fetchText(
      `https://www.reddit.com/r/${encodeURIComponent(sub)}/hot.json?limit=${Math.min(25, limit + 4)}&raw_json=1`,
      {
        Accept: "application/json",
        "User-Agent": "EverMemoryArchive/1.0 (CompanionSurf; +https://github.com/EmaFanClub/EverMemoryArchive)",
      },
    );
    const parsed = JSON.parse(raw) as {
      data?: { children?: Array<{ data?: Record<string, any> }> };
    };
    const children = Array.isArray(parsed?.data?.children) ? parsed.data.children : [];
    const items: SurfFeedItem[] = [];
    for (const child of children) {
      const d = child?.data;
      if (!d || d.stickied === true || d.over_18 === true) continue;
      const title = truncateText(d.title, 160);
      if (!title) continue;
      const permalink =
        typeof d.permalink === "string" && d.permalink.startsWith("/")
          ? `https://www.reddit.com${d.permalink}`
          : normalizeHttpsUrl(d.url) || "";
      const directUrl = normalizeHttpsUrl(d.url_overridden_by_dest || d.url);
      const isDirectImg =
        directUrl && /\.(?:png|jpe?g|gif|webp)(?:\?|$)/i.test(directUrl) ? directUrl : undefined;
      const previewImg = normalizeHttpsUrl(d.preview?.images?.[0]?.source?.url);
      items.push({
        id: String(d.id ?? items.length + 1),
        source,
        title,
        url: permalink,
        author: truncateText(d.author, 48),
        tag: `r/${sub}`,
        score: typeof d.score === "number" ? d.score : undefined,
        commentsCount: typeof d.num_comments === "number" ? d.num_comments : undefined,
        summary: truncateText(d.selftext, 160),
        imageUrl: isDirectImg || previewImg,
      });
      if (items.length >= limit) break;
    }
    return { ok: true, source, subreddit: sub, count: items.length, items };
  }

  if (source === "rss") {
    const rssUrl = (options.rssUrl || "").trim();
    if (!rssUrl) {
      throw new Error("rssUrl is required when source is 'rss'.");
    }
    const raw = await fetchText(rssUrl, {
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
    });
    const blocks = [
      ...Array.from(raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)).map((m) => ({
        kind: "rss" as const,
        body: m[1],
      })),
      ...Array.from(raw.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)).map((m) => ({
        kind: "atom" as const,
        body: m[1],
      })),
    ];
    const items: SurfFeedItem[] = [];
    for (const blk of blocks.slice(0, limit)) {
      const title = truncateText(extractXmlTag(blk.body, "title"), 160);
      const link = blk.kind === "atom" ? extractAtomLink(blk.body) : extractXmlTag(blk.body, "link");
      if (!title || !link) continue;
      const desc = truncateText(
        extractXmlTag(blk.body, "description") || extractXmlTag(blk.body, "summary"),
        160,
      );
      items.push({
        id: crypto.createHash("sha256").update(`${title}:${link}`).digest("hex").slice(0, 12),
        source,
        title,
        url: link,
        summary: desc,
      });
    }
    return { ok: true, source, rssUrl, count: items.length, items };
  }

  throw new Error(`Unsupported surf source "${String(source)}".`);
}

export async function fetchSurfImageToCache(
  rawUrl: string,
  cacheDir: string,
  options?: {
    timeoutMs?: number;
    maxBytes?: number;
    lookupImpl?: PublicDnsLookupFn;
    fetchBytesImpl?: (url: string) => Promise<{ buffer: Buffer; contentType?: string }>;
  },
): Promise<CachedSurfImageResult> {
  const normalized = normalizeHttpsUrl(rawUrl);
  if (!normalized) {
    throw new Error("A valid public https:// image URL is required.");
  }
  const { buffer } = options?.fetchBytesImpl
    ? await options.fetchBytesImpl(normalized)
    : await fetchHttpsPublicPinnedBytes(normalized, {
        timeoutMs: options?.timeoutMs ?? 12_000,
        maxBytes: Math.min(MAX_SURF_IMAGE_BYTES, options?.maxBytes ?? MAX_SURF_IMAGE_BYTES),
        headers: {
          Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.8",
          ...(normalized.includes("hdslb.com") ? { Referer: "https://www.bilibili.com/" } : {}),
        },
        lookupImpl: options?.lookupImpl,
      });

  const detected = detectImageFormat(buffer);
  if (!detected) {
    throw new Error("Fetched payload is not a valid PNG/JPEG/GIF/WEBP image.");
  }
  if (buffer.byteLength > MAX_SURF_IMAGE_BYTES) {
    throw new Error(`Fetched image exceeds 5 MiB limit (${buffer.byteLength} bytes).`);
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const resolvedDir = path.resolve(cacheDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  const filePath = path.join(resolvedDir, `surf_${sha256.slice(0, 16)}${detected.ext}`);
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, buffer, { mode: 0o600 });
  }
  return {
    ok: true,
    filePath,
    mimeType: detected.mimeType,
    bytes: buffer.byteLength,
    sha256,
    sourceUrl: normalized,
  };
}
