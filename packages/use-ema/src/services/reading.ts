import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  consumePageLead, DiscoveryShelf, readDiscoveryShelf, readingRoute, readPageReceipts, recordPageReceipt,
  type DiscoveryCard, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { affinity, shortlist, type Taste } from "../origin-taste.js";
import { SAFE_SEGMENT_RE } from "../shared.js";
import { currentOrigin } from "./origin-store.js";
import { publishedInstance } from "./persona-store.js";

type Prior = { key: string; at: number; link: "byline" | "section" | "revisit" };
type Choice = DiscoveryCard & { prior?: Prior };
type Receipt = ReturnType<typeof readPageReceipts>[number];
export const pageId = (card: DiscoveryCard) => createHash("sha256")
  .update(JSON.stringify([card.source, card.url, card.title, card.excerpt]))
  .digest("hex");

// A public feed can suggest a title, never a handle, a previous visit or a preference.
function publicCard({ source, url, title, excerpt, fetchedAt, author, tag }: DiscoveryCard): DiscoveryCard {
  return { source, url, title, excerpt, fetchedAt, ...(author && { author }), ...(tag && { tag }) };
}

export function nextReading(
  shelf: DiscoveryCard[], now: number, taste?: Taste, last?: Receipt,
  recommend?: ReturnType<DiscoveryShelf["read"]>["recommend"],
): Choice[] {
  const pool = new Map<string, DiscoveryCard>();
  for (const card of shelf) {
    if (card.excerpt && !pool.has(card.url) && (!taste || affinity(card, taste) !== "pass"))
      pool.set(card.url, publicCard(card));
  }
  // At most one trail from a real opening. Leave a free choice; do not chain follow-ups.
  const cards = [...pool.values()];
  const previous = last && !last.offered && now - last.at >= 2 * 3600_000
    ? cards.find(c => pageId(c) === last.item) : undefined;
  const pick = (items: DiscoveryCard[]) => {
    const guided = recommend?.(items);
    const picks = taste ? shortlist(items, taste) : items.slice(0, 2);
    return guided ? [guided, ...picks.filter(c => c !== guided).slice(0, 1)] : picks;
  };
  if (!previous || !last) return pick(cards);
  pool.delete(previous.url);
  const others = [...pool.values()];
  const works = others.filter(c => c.source === previous.source);
  const byline = previous.author && works.find(c => c.author === previous.author);
  const section = previous.tag && works.find(c => c.tag === previous.tag);
  const link = byline ? "byline" : section ? "section" : "revisit";
  const lead: Choice = {
    ...(byline || section || previous),
    ...(link === "revisit" ? { revisit: true } : { relatedBy: link }),
    prior: { key: last.item, at: last.at, link },
  };
  const picks = pick(others);
  return picks[0]?.url === lead.url ? [lead, ...picks.slice(1)] : [...picks.slice(0, 1), lead];
}

type Window = {
  turn: string; route: string; revision: number; start: number;
  pages: Map<string, { item: string; prior?: Prior }>;
  recent?: string; lead?: string;
};
type Reader = { dir: string; instance: string; window?: Window };

function history(dir: string, route: string, now: number) {
  try { return readPageReceipts(dir, route, now); }
  catch { return []; } // A damaged trail cannot manufacture a previous opening.
}

function excerpt({ source, title, excerpt }: DiscoveryCard) {
  return { source, title, excerpt };
}

// Owned by one World process. The Actor receives headlines and local actions, not
// the cache or a way to request an arbitrary URL. Only an actual open is a read.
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
    const { persona, turn, world, channel, page, recent, close } = input;
    if (typeof persona !== "string" || !SAFE_SEGMENT_RE.test(persona) || typeof turn !== "string" || !turn) return;
    const reader = this.readers.get(persona);
    const active = reader?.window;
    const opening = !close && page === undefined && recent === undefined;
    if (!opening && active?.turn !== turn) return;
    if (close && reader) reader.window = undefined;
    const cfg = this.config();
    const pin = cfg.activities?.personas[persona];
    if (!pin?.publicShelf || !pin.scope?.trim()) return;
    const dir = join(cfg.personasDir, persona);
    const instance = publishedInstance(cfg.personasDir, persona);
    const origin = currentOrigin(dir);
    if (!instance || !origin || (input.instance !== undefined && input.instance !== instance)) return;
    const route = readingRoute(pin);
    const revision = origin.revision;
    const taste = origin.editions[0]?.taste ?? undefined;

    if (!opening) {
      if (!active || reader?.dir !== dir || reader.instance !== instance || active.route !== route ||
          active.revision !== revision || now < active.start || now - active.start > 10 * 60_000) return;
      if (close) {
        if (active.lead && input.presented === true) {
          try { consumePageLead(dir, route, active.lead); }
          catch { /* A broken trail cannot abort the Actor's turn. */ }
        }
        return { ok: true };
      }

      // Re-check live source permissions and content. A refresh can remove or
      // replace a page, but cannot substitute another excerpt for the one chosen.
      const allowed = readDiscoveryShelf(dir, pin, now)
        .filter(c => c.excerpt && (!taste || affinity(c, taste) !== "pass"));
      if (recent !== undefined) {
        if (recent !== active.recent) return;
        active.recent = undefined;
        const items = history(dir, route, now).flatMap(({ item, at }) => {
          const c = allowed.find(card => pageId(card) === item);
          return c ? [{ ...excerpt(c), openedAt: new Date(at).toISOString() }] : [];
        }).slice(0, 3);
        return { ok: true, externalData: true, excerptOnly: true, items };
      }
      if (typeof page !== "string") return;
      const choice = active.pages.get(page);
      if (!choice) return;
      const card = allowed.find(c => pageId(c) === choice.item);
      if (!card) return;
      active.pages.delete(page);
      try { recordPageReceipt(dir, route, choice.item, now, choice.prior); }
      catch { /* The excerpt is still available without a trail. */ }
      return { ok: true, externalData: true, excerptOnly: true, item: excerpt(card) };
    }

    const online = input.online === true;
    if (world !== undefined || channel !== undefined) {
      if (world !== pin.world || channel !== pin.channelId) return;
    } else if (!online) return;
    if (reader && (reader.dir !== dir || reader.instance !== instance)) this.releaseActor(persona, reader.instance);
    const { cards, recommend } = this.shelf.read(dir, pin, !online ? undefined : () => {
      const current = this.config();
      const live = current.activities?.personas[persona];
      if (live?.publicShelf && readingRoute(live) === route && join(current.personasDir, persona) === dir &&
          publishedInstance(current.personasDir, persona) === instance) return live;
      return undefined;
    }, now);
    const receipts = history(dir, route, now);
    const picks = nextReading(cards, now, taste, receipts[0], recommend);
    const pages: Window["pages"] = new Map();
    const items = picks.map(card => {
      const page = randomUUID();
      pages.set(page, { item: pageId(card), prior: card.prior });
      return { page, source: card.source, title: card.title, relatedBy: card.relatedBy, revisit: card.revisit };
    });
    const lookup = receipts.some(row => cards.some(c => pageId(c) === row.item && (!taste || affinity(c, taste) !== "pass")))
      ? randomUUID() : undefined;
    this.readers.set(persona, { dir, instance, window: { turn, route, revision, start: now, pages,
      recent: lookup, lead: picks.find(c => c.prior)?.prior?.key } });
    return { ok: true, items, recent: lookup };
  }
}
