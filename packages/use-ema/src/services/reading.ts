import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  DiscoveryShelf, readDiscoveryShelf, readingRoute, readPageReceipts, recordPageReceipt,
  type DiscoveryCard, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { SAFE_SEGMENT_RE } from "../shared.js";
import { publishedInstance } from "./persona-store.js";

export const pageId = (card: DiscoveryCard) => createHash("sha256")
  .update(JSON.stringify([card.source, card.url, card.title, card.excerpt]))
  .digest("hex");

type Window = { turn: string; route: string; start: number; pages: Map<string, string> };
type Reader = { dir: string; instance: string; window?: Window };

// World offers the authorized catalogue in source order. No title or suggestion is a read.
export class ReadingDesk {
  private readonly readers = new Map<string, Reader>();

  constructor(private config: () => EmaGlobalConfig, private shelf = new DiscoveryShelf()) {}

  dispose() {
    this.readers.clear();
    this.shelf.dispose();
  }

  releaseActor(persona: string, instance: string) {
    const reader = this.readers.get(persona);
    if (reader?.instance !== instance) return;
    this.readers.delete(persona);
    this.shelf.stop(reader.dir);
  }

  request(input: Record<string, unknown>, now = Date.now()) {
    const { persona, turn, world, channel, page, close } = input;
    if (typeof persona !== "string" || !SAFE_SEGMENT_RE.test(persona) || typeof turn !== "string" || !turn) return;
    const reader = this.readers.get(persona);
    if (close === true) {
      if (reader?.window?.turn !== turn) return;
      reader.window = undefined;
      return { ok: true };
    }

    const cfg = this.config();
    const pin = cfg.activities?.personas[persona];
    if (!pin?.publicShelf || !pin.scope?.trim()) return;
    const dir = join(cfg.personasDir, persona);
    const instance = publishedInstance(cfg.personasDir, persona);
    if (!instance || (input.instance !== undefined && input.instance !== instance)) return;
    const route = readingRoute(pin);

    if (page !== undefined) {
      const active = reader?.window;
      if (typeof page !== "string" || !active || active.turn !== turn || reader.dir !== dir ||
          reader.instance !== instance || active.route !== route || now < active.start || now - active.start > 10 * 60_000) return;
      const item = active.pages.get(page);
      if (!item) return;
      // Never substitute a refreshed excerpt or reopen a source after it was paused.
      const card = readDiscoveryShelf(dir, pin, now).find(c => c.excerpt && pageId(c) === item);
      if (!card) return;
      active.pages.delete(page);
      try { recordPageReceipt(dir, route, item, now); }
      catch { /* A broken trail cannot suppress a real excerpt. */ }
      const { source, title, excerpt } = card;
      return { ok: true, externalData: true, excerptOnly: true, item: { source, title, excerpt } };
    }

    const online = input.online === true;
    if (world !== undefined || channel !== undefined) {
      if (world !== pin.world || channel !== pin.channelId) return;
    } else if (!online) return;
    if (reader && (reader.dir !== dir || reader.instance !== instance)) this.releaseActor(persona, reader.instance);
    const { cards, guidance } = this.shelf.read(dir, pin, !online ? undefined : () => {
      const current = this.config();
      const live = current.activities?.personas[persona];
      if (live?.publicShelf && readingRoute(live) === route && join(current.personasDir, persona) === dir &&
          publishedInstance(current.personasDir, persona) === instance) return live;
      return undefined;
    }, now);
    const readable = cards.filter(card => card.excerpt);
    const keys = readable.map(pageId);
    let opened: Map<string, number> | undefined;
    if (keys.length) {
      try {
        opened = new Map(readPageReceipts(dir, route, now, keys).map(({ item, at }) => [item, at]));
      } catch { /* The catalogue is still readable without a trail. */ }
    }
    const pages = new Map<string, string>();
    const items = readable.map(({ source, title, author, tag }, i) => {
      const page = randomUUID(), at = opened?.get(keys[i]);
      pages.set(page, keys[i]);
      return { source, title, page, author, tag, openedAt: at === undefined ? undefined : new Date(at).toISOString() };
    });
    this.readers.set(persona, { dir, instance, window: { turn, route, start: now, pages } });
    return { ok: true, items, guidance };
  }
}
