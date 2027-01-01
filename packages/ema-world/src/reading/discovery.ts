import { createHash } from "node:crypto";
import type { World } from "@prism-shadow/ema-action";
import { readPageReceipts, readShelfSources, recordPageReceipt, saveShelfSource } from "./shelf-store.js";
import type { ReadingPin as Pin } from "./options.js";
import { placePlan, readingRoute, type Provider } from "./places.js";
import { browseSurfFeed } from "./surf-feeds.js";

// A public reading shelf is deliberately not a memo store or activity log.
// No channel IDs, persona facts, personal searches or conversation text leave the machine.
export interface DiscoveryCard {
  source: string;
  url: string;
  title: string;
  excerpt: string;
  fetchedAt: number;
  author?: string;
  tag?: string;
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
type Source = { src: Provider; checked: number; items: readonly unknown[] };
function* cards(sources: Source[], now: number) {
  for (const { src, items } of sources) {
    for (let i = 0; i < items.length && i < 24; i++) {
      const entry = card(items[i] as Partial<DiscoveryCard>, src, now);
      if (entry) yield entry;
    }
  }
}
function snapshot(dir: string, pin: Pin, now: number) {
  const sources: Source[] = [];
  try {
    const { providers, status } = placePlan(dir, pin);
    const cached = readShelfSources(dir, providers.map(src => src.key));
    for (const src of providers) {
      const doc = cached.get(src.key);
      const checked = Number(doc?.checked);
      sources.push({ src, checked: Number.isFinite(checked) && checked <= now ? checked : -Infinity,
        items: Array.isArray(doc?.items) ? doc.items : [],
      });
    }
    const guidance = status.preferred.filter(g => !status.paused.includes(g.source));
    return { sources, guidance };
  } catch {
    // An unreadable pause or check time is not permission to fetch.
    return { sources: [], guidance: [] };
  }
}

type Current = () => Pin | undefined;
const pending = new Map<string, { owner?: DiscoveryShelf; binding?: string; key: string; controller: AbortController }>();

/** Update one due source, without granting a second request to a competing observer. */
async function refresh(dir: string, pin: Pin, now: number, sources: Source[], browse: typeof browseSurfFeed,
  current: Current, owner?: DiscoveryShelf, binding?: string) {
  if (pending.has(dir)) return;
  const next = sources.filter(s => now - s.checked >= 2 * hourly).sort((a, b) => a.checked - b.checked)[0];
  if (!next) return;
  const controller = new AbortController();
  pending.set(dir, { owner, binding, key: next.src.key, controller });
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
    for (const item of cards([next], now)) if (!items.has(item.url)) items.set(item.url, item);
    const data = { checked: now, items: [...items.values()].slice(0, 24) };
    saveShelfSource(dir, next.src.key, data);
    return { source: next.src.label, fresh, retained: data.items.length };
  } finally {
    if (pending.get(dir)?.controller === controller) pending.delete(dir);
  }
}

export function refreshDiscoveryShelf<P extends Pin>(dir: string, pin: P, now = Date.now(), browse = browseSurfFeed) {
  return refresh(dir, pin, now, snapshot(dir, pin, now).sources, browse, () => pin);
}
export function readDiscoveryShelf<P extends Pin>(dir: string, pin: P, now = Date.now()): DiscoveryCard[] {
  return [...cards(snapshot(dir, pin, now).sources, now)];
}

export const pageId = (card: DiscoveryCard) => createHash("sha256")
  .update(JSON.stringify([card.source, card.url, card.title, card.excerpt]))
  .digest("hex");

const shelfActions = {
  list: "{q?, offset?} 按原序查书架标题。q 可查来源、标题、作者或标签，翻页用 nextOffset。",
  open: "{item} 打开指定在架摘录。item 取自目录。",
};

/** Discover only in the background. The owner channel delivers a catalogue or an excerpt on demand. */
export function shelfWorld(send: (command: object) => Promise<unknown>, online: boolean,
  facts?: string[], signal?: AbortSignal): World {
  const rejected = { stage: "rejected", reason: "unavailable" };
  if (online) void send({ refreshOnly: true }).then(result => {
    if (result && typeof result === "object" && "ok" in result && result.ok === true &&
        "readable" in result && result.readable === true && !signal?.aborted) facts?.push("公共书架有可读摘录。");
  }).catch(() => {});
  return async (action, args, check) => {
    check();
    if (action === undefined && !Object.keys(args).length) return { stage: "completed", actions: shelfActions };
    if (!action || !Object.hasOwn(shelfActions, action)) return rejected;
    const receipt = await send({ action, args }).catch(() => undefined) as Record<string, unknown> | undefined;
    check();
    if (receipt?.stage !== "completed" || receipt.externalData !== true || !Array.isArray(receipt.items)) return rejected;
    if (action === "open" && (receipt.excerptOnly !== true || typeof receipt.items[0]?.excerpt !== "string" ||
        !receipt.items[0].excerpt.trim())) return rejected;
    return receipt;
  };
}

/** Owned by World. Observations see the current shelf; refresh never wakes or waits for an Actor. */
export class DiscoveryShelf {
  private closed = false;
  private readonly browse: typeof browseSurfFeed;
  constructor(browse = browseSurfFeed) { this.browse = browse; }

  read<P extends Pin>(dir: string, pin: P, current?: Current, now = Date.now(), binding?: string) {
    if (this.closed) return { cards: [], guidance: [], readable: false };
    const view = snapshot(dir, pin, now);
    const running = pending.get(dir);
    if (running && (binding !== running.binding || !view.sources.some(s => s.src.key === running.key))) this.stop(dir);
    if (current) void refresh(dir, pin, now, view.sources, this.browse, current, this, binding)
      .catch(() => { /* A missing grant or unavailable store cannot interrupt observation. */ });
    return {
      get cards() { return [...cards(view.sources, now)]; },
      get readable() {
        for (const entry of cards(view.sources, now)) if (entry.excerpt) return true;
        return false;
      },
      guidance: view.guidance,
    };
  }

  // An item names one excerpt, not permission to open it. Resolve the current grant on every request.
  request(input: Record<string, unknown>,
    resolve: (persona: string, instance: string) => { dir: string; pin: Pin } | undefined, now = Date.now()) {
    const { persona, instance, online, world, channel, ...command } = input;
    if (typeof persona !== "string" ||
        typeof instance !== "string" || !instance || typeof online !== "boolean") return;
    // Refresh is private maintenance, never an action or an argument to one.
    const { action, args, refreshOnly } = command;
    if (refreshOnly === true) {
      if (!online || Object.keys(command).length !== 1) return;
    } else if (Object.keys(command).length !== 2 || typeof action !== "string" ||
        !Object.hasOwn(shelfActions, action) || !args || typeof args !== "object" || Array.isArray(args)) return;
    const fields = (args ?? {}) as Record<string, unknown>;
    const { item, q = "", offset = 0 } = fields;
    if (action === "open" && (typeof item !== "string" || !item || Object.keys(fields).length !== 1)) return;
    if (action === "list" && Object.keys(fields).some(k => k !== "q" && k !== "offset")) return;
    if (typeof q !== "string" || q.length > 64 || typeof offset !== "number" ||
        !Number.isSafeInteger(offset) || offset < 0) return;

    const access = resolve(persona, instance);
    if (!access?.pin.publicShelf || !access.pin.scope?.trim()) return;
    const { pin, dir } = access;
    if (world !== undefined || channel !== undefined) {
      if (world !== pin.world || channel !== pin.channelId) return;
    } else if (!online) return;
    const route = readingRoute(pin);
    const binding = JSON.stringify([persona, instance]);
    const view = this.read(dir, pin, !refreshOnly ? undefined : () => {
      const live = resolve(persona, instance);
      if (live?.pin.publicShelf && readingRoute(live.pin) === route && live.dir === dir) return live.pin;
      return undefined;
    }, now, binding);
    if (refreshOnly) return view.readable ? { ok: true, readable: true } : { ok: true };

    const key = (id: string) => createHash("sha256").update(binding).update(route).update(id)
      .digest().subarray(0, 12).toString("base64url");
    const { cards, guidance } = view;
    if (action === "open") {
      const card = cards.find(c => c.excerpt && key(pageId(c)) === item);
      if (!card) return;
      try { recordPageReceipt(dir, route, pageId(card), now); }
      catch { /* A broken trail cannot suppress a real excerpt. */ }
      const { source, title, excerpt } = card;
      return { stage: "completed", externalData: true, excerptOnly: true, items: [{ source, title, excerpt }] };
    }

    const query = q.trim().toLowerCase();
    const matches = cards.filter(c => c.excerpt &&
      (!query || [c.source, c.title, c.author, c.tag].some(s => s?.toLowerCase().includes(query))));
    const count = matches.length, readable = matches.slice(offset);
    const keys = readable.map(pageId);
    let opened: Map<string, number> | undefined;
    if (keys.length) {
      try {
        opened = new Map(readPageReceipts(dir, route, now, keys).map(({ item, at }) => [item, at]));
      } catch { /* The catalogue is still readable without a trail. */ }
    }
    // Leave room for the tool envelope in the existing 16k reply budget.
    const receipt = { stage: "completed", externalData: true, count, guidance };
    let size = JSON.stringify({ ...receipt, items: [], nextOffset: count }).length;
    const items = [];
    for (const [i, { source, title, author, tag }] of readable.entries()) {
      const at = opened?.get(keys[i]);
      const row = { item: key(keys[i]), source, title, author, tag,
        openedAt: at === undefined ? undefined : new Date(at).toISOString() };
      size += JSON.stringify(row).length + 1;
      if (size > 15_000) break;
      items.push(row);
    }
    const next = offset + items.length;
    return { ...receipt, items, nextOffset: next < count ? next : undefined };
  }

  release(binding: string) {
    for (const [dir, job] of pending) if (job.binding === binding) this.stop(dir);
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
