import { readShelfSources, saveShelfSource } from "./shelf-store.js";
import type { EmaPersonaActivityConfig as Pin } from "../config-types.js";
import type { EmaActivityStore } from "./store.js";
import { placePlan, type Provider } from "./places.js";
import { browseSurfFeed } from "./surf-feeds.js";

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
function clean(v: unknown, limit: number) {
  if (typeof v !== "string") return "";
  return v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, limit);
}
function card(raw: Partial<DiscoveryCard>, src: Provider, now: number): DiscoveryCard | null {
  try {
    const url = new URL(String(raw.url));
    // Only keep canonical links on the publication's own host. Never follow links in excerpts.
    const host = src.key === "bili" ? "www.bilibili.com" : src.label;
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hostname !== host) return null;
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
type Source = { src: Provider; checked: number; items: DiscoveryCard[] };
function snapshot(dir: string, pin: Pin, now: number) {
  const sources: Source[] = [];
  const cards: DiscoveryCard[] = [];
  try {
    const { providers, status } = placePlan(dir, pin);
    const cached = readShelfSources(dir, providers.map(src => src.key));
    for (const src of providers) {
      const doc = cached.get(src.key);
      const raw: unknown[] = Array.isArray(doc?.items) ? doc.items.slice(0, 24) : [];
      const items = raw.map(item => card(item as Partial<DiscoveryCard>, src, now)).filter(c => c !== null);
      const checked = Number(doc?.checked);
      sources.push({ src, items, checked: Number.isFinite(checked) && checked <= now ? checked : -Infinity });
    }
    // Round robin so one prolific publisher cannot fill the front page.
    for (let i = 0; i < 24; i++) for (const { items } of sources) if (items[i]) cards.push(items[i]);
    return { sources, preferred: status.preferred, cards };
  } catch {
    // An unreadable pause or check time is not permission to fetch.
    return { sources: [], preferred: [], cards: [] };
  }
}

type Current = () => Pin | undefined;
const pending = new Map<string, { owner?: DiscoveryShelf; key: string; controller: AbortController }>();

/** Update one due source, without granting a second request to a competing observer. */
async function refresh(dir: string, pin: Pin, now: number, sources: Source[], browse: typeof browseSurfFeed,
  current: Current, owner?: DiscoveryShelf) {
  if (pending.has(dir)) return;
  const next = sources.filter(s => now - s.checked >= 2 * hourly).sort((a, b) => a.checked - b.checked)[0];
  if (!next) return;
  const controller = new AbortController();
  pending.set(dir, { owner, key: next.src.key, controller });
  try {
    const items = new Map<string, DiscoveryCard>();
    let fresh = 0;
    const limit = pin.interests?.maxItemsPerBrowse ?? 5;
    try {
      const res = await browse({
        ...next.src.options,
        signal: controller.signal,
        limit,
        timeoutMs: 5500,
      });
      for (const { url, title, summary, author, tag } of res.items.slice(0, limit)) {
        const c = card({ url, title, excerpt: summary, fetchedAt: now, author, tag }, next.src, now);
        if (c) items.set(c.url, c);
      }
      fresh = items.size;
    } catch {
      /* a failed feed does not invalidate other providers or the previous cache */
    }
    if (controller.signal.aborted) return;
    const live = current();
    if (!live || !placePlan(dir, live).providers.some(p => p.key === next.src.key)) return;
    for (const item of next.items) if (!items.has(item.url)) items.set(item.url, item);
    const data = { checked: now, items: [...items.values()].slice(0, 24) };
    saveShelfSource(dir, next.src.key, data);
    return { source: next.src.label, fresh, retained: data.items.length };
  } finally {
    if (pending.get(dir)?.controller === controller) pending.delete(dir);
  }
}

export function refreshDiscoveryShelf(dir: string, pin: Pin, now = Date.now(), browse = browseSurfFeed) {
  return refresh(dir, pin, now, snapshot(dir, pin, now).sources, browse, () => pin);
}
export function readDiscoveryShelf(dir: string, pin: Pin, now = Date.now()): DiscoveryCard[] {
  return snapshot(dir, pin, now).cards;
}

/** Owned by World. Observations see the current shelf; refresh never wakes or waits for an Actor. */
export class DiscoveryShelf {
  private closed = false;
  private readonly browse: typeof browseSurfFeed;
  constructor(browse = browseSurfFeed) { this.browse = browse; }

  read(dir: string, pin: Pin, current?: Current, now = Date.now()) {
    if (this.closed) return { cards: [] as DiscoveryCard[] };
    const { sources, cards, preferred } = snapshot(dir, pin, now);
    const running = pending.get(dir);
    if (running && !sources.some(s => s.src.key === running.key)) this.stop(dir);
    if (current) void refresh(dir, pin, now, sources, this.browse, current, this)
      .catch(() => { /* A missing grant or unavailable store cannot interrupt observation. */ });
    // The caller first removes unreadable or declined pages and reserves the real reading trail.
    return { cards, recommend: (eligible: DiscoveryCard[]) => recommend(eligible, preferred, pin, now) };
  }

  stop(dir: string) {
    const running = pending.get(dir);
    if (running?.owner !== this) return;
    pending.delete(dir);
    running.controller.abort();
  }

  dispose() {
    this.closed = true;
    for (const dir of pending.keys()) this.stop(dir);
  }
}

function recommend(cards: DiscoveryCard[], guide: ReturnType<typeof snapshot>["preferred"], pin: Pin, now: number) {
  const interests = [...(pin.interests?.topics ?? []), ...(pin.interests?.bilibiliKeywords ?? [])]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const score = (c: DiscoveryCard) => {
    const text = (c.title + " " + c.excerpt).toLowerCase();
    const choice = guide.find((g) => g.source === c.source);
    if (choice) return choice.topic && text.includes(choice.topic.toLowerCase()) ? 3 : 2;
    return interests.some((t) => text.includes(t)) ? 1 : 0;
  };
  const ranks = cards.map(score);
  const high = Math.max(0, ...ranks);
  if (!high) return undefined;
  const best = cards.filter((_, i) => ranks[i] === high);
  return best[Math.floor(now / hourly) % best.length];
}

type Seen = Pick<EmaActivityStore, "filterUnseenSocialUrls">;
export function chooseDiscoveries(dir: string, pin: Pin, store: Seen, now = Date.now(), limit = 2) {
  const { cards, preferred } = snapshot(dir, pin, now);
  const byUrl = new Map(cards.slice(0, 96).map(c => [c.url, c]));
  const fresh = store.filterUnseenSocialUrls([...byUrl.keys()], now).map(u => byUrl.get(u)!);
  const selected: DiscoveryCard[] = [];
  // Only the first slot is guided. Later slots prefer new sources.
  const first = recommend(fresh, preferred, pin, now);
  let pool = first ? [first] : [];
  const used = new Set<string>();
  const hour = Math.floor(now / hourly);
  while (selected.length < limit && fresh.length) {
    const row = pool.length ? pool : fresh;
    const item = row[hour % row.length];
    selected.push(item);
    used.add(item.source);
    fresh.splice(fresh.indexOf(item), 1);
    pool = fresh.filter(c => !used.has(c.source));
  }
  return selected;
}
