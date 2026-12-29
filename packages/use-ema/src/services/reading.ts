import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  DiscoveryShelf, readingRoute, readPageReceipts, recordPageReceipt,
  type DiscoveryCard, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { SAFE_SEGMENT_RE } from "../shared.js";
import { publishedInstance } from "./persona-store.js";

export const pageId = (card: DiscoveryCard) => createHash("sha256")
  .update(JSON.stringify([card.source, card.url, card.title, card.excerpt]))
  .digest("hex");

// An item names an exact excerpt, not permission to open it. Recheck the live shelf on every request.
export class ReadingDesk {
  constructor(private config: () => EmaGlobalConfig, private shelf = new DiscoveryShelf()) {}

  dispose() {
    this.shelf.dispose();
  }

  releaseActor(persona: string, instance: string) {
    this.shelf.release(JSON.stringify([persona, instance]));
  }

  request(input: Record<string, unknown>, now = Date.now()) {
    const { persona, instance, online, world, channel, ...args } = input;
    if (typeof persona !== "string" || !SAFE_SEGMENT_RE.test(persona) ||
        typeof instance !== "string" || !instance || typeof online !== "boolean") return;
    const { item, q = "", offset = 0, refreshOnly } = args;
    const fields = refreshOnly === true ? ["refreshOnly"] : item !== undefined ? ["item"] : ["q", "offset"];
    if (Object.keys(args).some(key => !fields.includes(key)) || (item !== undefined && typeof item !== "string") ||
        typeof q !== "string" || q.length > 64 ||
        typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) return;

    const cfg = this.config();
    const pin = cfg.activities?.personas[persona];
    if (!pin?.publicShelf || !pin.scope?.trim() || publishedInstance(cfg.personasDir, persona) !== instance) return;
    if (world !== undefined || channel !== undefined) {
      if (world !== pin.world || channel !== pin.channelId) return;
    } else if (!online) return;
    if (refreshOnly && !online) return;
    const dir = join(cfg.personasDir, persona);
    const route = readingRoute(pin);
    const binding = JSON.stringify([persona, instance]);
    const view = this.shelf.read(dir, pin, !refreshOnly ? undefined : () => {
      const current = this.config();
      const live = current.activities?.personas[persona];
      if (live?.publicShelf && readingRoute(live) === route && join(current.personasDir, persona) === dir &&
          publishedInstance(current.personasDir, persona) === instance) return live;
      return undefined;
    }, now, binding);
    if (refreshOnly) return view.readable ? { ok: true, readable: true } : { ok: true };

    const key = (id: string) => createHash("sha256").update(binding).update(route).update(id)
      .digest().subarray(0, 12).toString("base64url");
    const { cards, guidance } = view;
    if (item !== undefined) {
      const card = cards.find(c => c.excerpt && key(pageId(c)) === item);
      if (!card) return;
      try { recordPageReceipt(dir, route, pageId(card), now); }
      catch { /* A broken trail cannot suppress a real excerpt. */ }
      const { source, title, excerpt } = card;
      return { ok: true, externalData: true, excerptOnly: true, item: { source, title, excerpt } };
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
    let size = JSON.stringify({ ok: true, count, guidance, items: [], nextOffset: count }).length;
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
    return { ok: true, count, items, guidance, nextOffset: next < count ? next : undefined };
  }
}
