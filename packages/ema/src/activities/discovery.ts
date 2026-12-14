import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { EmaPersonaActivityConfig as Pin } from "../config-types.js";
import type { EmaActivityStore } from "./store.js";
import { placePlan, type Provider } from "./places.js";
import { browseSurfFeed } from "./surf-feeds.js";

/** A passive suggestion must not displace a scheduled action, preview or quiet check. */
export function isDiscoveryWindow(event: {
  canPostProactive: boolean;
  preview?: boolean;
  dueSelfSchedule?: unknown;
  upcomingSelfSchedules?: readonly unknown[];
  isNightlightCheckin?: boolean;
  pursuits?: readonly unknown[];
}): boolean {
  return (
    event.canPostProactive &&
    !event.preview &&
    !event.isNightlightCheckin &&
    !event.dueSelfSchedule &&
    !event.upcomingSelfSchedules?.length &&
    !event.pursuits?.length
  );
}

// A public reading shelf is deliberately not a memo store or activity log.
// No channel IDs, persona facts, personal searches or conversation text leave the machine.
export interface DiscoveryCard {
  source: string;
  url: string;
  title: string;
  excerpt: string;
  fetchedAt: number;
  /** Bound to a single live reading window, never populated from a feed. */
  page?: string;
  revisit?: boolean;
  author?: string;
  tag?: string;
  relatedBy?: "byline" | "section";
}
const hourly = 3600000;
const readJson = (file: string, limit: number) => {
  try {
    const st = fs.lstatSync(file);
    if (st.isFile() && st.size <= limit) return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  return undefined;
};
function activeProviders(dir: string, pin: Pin) {
  try {
    const { providers, status } = placePlan(dir, pin);
    return { providers, preferred: status.preferred };
  } catch {
    // A locked or damaged preference store must not silently unpause a source.
    return { providers: [], preferred: [] };
  }
}
function cacheFile(dir: string, src: Provider) {
  return path.join(dir, "public-shelf-" + src.key + ".json");
}
function clean(v: unknown, limit: number) {
  return typeof v === "string"
    ? v
        .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, limit)
    : "";
}
function card(raw: Partial<DiscoveryCard>, src: Provider, now: number): DiscoveryCard | null {
  try {
    const url = new URL(String(raw.url));
    // Only keep canonical links on the publication's own host. Never follow links in excerpts.
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.hostname !== (src.key === "bili" ? "www.bilibili.com" : src.label)
    )
      return null;
    url.hash = "";
    url.search = "";
    if (src.key === "bili" && !/^\/video\/BV[a-zA-Z0-9]{10}$/.test(url.pathname)) return null;
    if (url.href.length > 320 || url.pathname === "/") return null;
    const title = clean(raw.title, 100),
      fetchedAt = Number(raw.fetchedAt);
    if (!title || !Number.isFinite(fetchedAt) || fetchedAt > now || now - fetchedAt > 72 * hourly)
      return null;
    const author = clean(raw.author, 48), tag = clean(raw.tag, 32);
    return { source: src.label, title, url: url.href, excerpt: clean(raw.excerpt, 140), fetchedAt,
      ...(author ? { author } : {}), ...(tag ? { tag } : {}) };
  } catch {
    return null;
  }
}
function state(dir: string, src: Provider, now: number) {
  const doc = readJson(cacheFile(dir, src), 128 * 1024);
  const items: DiscoveryCard[] = [];
  if (Array.isArray(doc?.items))
    for (const item of doc.items.slice(0, 24)) {
      const c = card(item, src, now);
      if (c) items.push(c);
    }
  const checked = Number(doc?.checked);
  return { items, checked: Number.isFinite(checked) && checked <= now ? checked : 0 };
}
const pending = new Set<string>();
/** One least-recently checked provider per eligible wake; usable cache on partial failure. */
export async function refreshDiscoveryShelf(
  dir: string,
  pin: Pin,
  now = Date.now(),
  browse: typeof browseSurfFeed = browseSurfFeed,
) {
  if (pending.has(dir)) return;
  const next = activeProviders(dir, pin)
    .providers.map((src) => ({ src, ...state(dir, src, now) }))
    .filter((x) => !x.checked || now - x.checked >= 2 * hourly)
    .sort((a, b) => a.checked - b.checked)[0];
  if (!next) return;
  pending.add(dir);
  const file = cacheFile(dir, next.src),
    tmp = file + "." + randomUUID() + ".tmp";
  try {
    const items = new Map<string, DiscoveryCard>();
    let fresh = 0;
    try {
      const res = await browse({
        ...next.src.options,
        limit: pin.interests?.maxItemsPerBrowse ?? 5,
        timeoutMs: 5500,
      });
      for (const item of res.items) {
        const c = card(
          { url: item.url, title: item.title, excerpt: item.summary, fetchedAt: now, author: item.author, tag: item.tag },
          next.src,
          now,
        );
        if (c) items.set(c.url, c);
      }
      fresh = items.size;
    } catch {
      /* a failed feed does not invalidate other providers or the previous cache */
    }
    for (const item of next.items) if (!items.has(item.url)) items.set(item.url, item);
    const data = { checked: now, items: [...items.values()].slice(0, 24) };
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
    return { source: next.src.label, fresh, retained: data.items.length };
  } finally {
    pending.delete(dir);
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
export function readDiscoveryShelf(dir: string, pin: Pin, now = Date.now()): DiscoveryCard[] {
  return readProviders(dir, activeProviders(dir, pin).providers, now);
}
function readProviders(dir: string, providers: Provider[], now: number) {
  const sets = providers.map((src) => state(dir, src, now).items);
  // Round robin so one prolific publisher cannot fill the front page.
  const out: DiscoveryCard[] = [];
  for (let i = 0; i < 24; i++) for (const list of sets) if (list[i]) out.push(list[i]);
  return out;
}

type Seen = Pick<EmaActivityStore, "filterUnseenSocialUrls">;
export function chooseDiscoveries(dir: string, pin: Pin, store: Seen, now = Date.now(), limit = 2) {
  const { providers, preferred: guide } = activeProviders(dir, pin);
  const items = readProviders(dir, providers, now).slice(0, 96);
  const byUrl = new Map(items.map((c) => [c.url, c]));
  const fresh = store.filterUnseenSocialUrls([...byUrl.keys()], now).map((u) => byUrl.get(u)!);
  const interests = [...(pin.interests?.topics ?? []), ...(pin.interests?.bilibiliKeywords ?? [])]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const score = (c: DiscoveryCard) => {
    const text = (c.title + " " + c.excerpt).toLowerCase();
    const choice = guide.find((g) => g.source === c.source);
    if (choice) return choice.topic && text.includes(choice.topic.toLowerCase()) ? 3 : 2;
    return interests.some((t) => text.includes(t)) ? 1 : 0;
  };
  const selected: DiscoveryCard[] = [];
  const hour = Math.floor(now / hourly);
  while (selected.length < limit && fresh.length) {
    const different = fresh.filter((c) => !selected.some((s) => s.source === c.source));
    const pool = different.length ? different : fresh;
    // Only one spot is guided; leave room for curiosity outside the suggestions.
    const high = Math.max(...pool.map(score));
    const row = selected.length === 0 ? pool.filter((c) => score(c) === high) : pool;
    const item = row[hour % row.length];
    selected.push(item);
    fresh.splice(fresh.indexOf(item), 1);
  }
  return selected;
}
