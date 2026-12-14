import { currentOrigin } from "./origin-store.js";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DiscoveryCard } from "@prism-shadow/EverMemoryArchive";

export type Route = { world: string; channelId: string; scope: string };
export type Shelf = Route & { publicShelf?: boolean; initiative?: string };
type Prior = { key: string; at: number; link: "byline" | "section" | "revisit" };
export type Choice = DiscoveryCard & { prior?: Prior };
type Offer = {
  dir: string;
  route: string;
  item: string;
  start: number;
  opened: boolean;
  originRevision?: number;
  prior?: Prior;
};
const active = new Map<string, Offer>();
const hour = 3_600_000;
const key = (...parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const readingRoute = (pin: Route) => key(pin.world, pin.channelId, pin.scope);
const pageId = (card: DiscoveryCard) => key(card.source, card.url, card.title, card.excerpt);
const enabled = (pin: Shelf) =>
  pin.initiative === "outgoing" && pin.publicShelf && !!pin.scope?.trim();
const file = (dir: string) => join(dir, "reading.sqlite");

// A receipt records the hub serving one selected excerpt, not a feed refresh,
// a prompt impression, a whole article, a preference or a message delivery.
function remember(dir: string, offer: Offer, now: number) {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file(dir));
    db.exec(`PRAGMA busy_timeout=120;
      CREATE TABLE IF NOT EXISTS pages(
        route TEXT NOT NULL, item TEXT NOT NULL, at INTEGER NOT NULL, offered INTEGER NOT NULL,
        via TEXT, prior INTEGER, PRIMARY KEY(route, item, at));
      CREATE INDEX IF NOT EXISTS pages_time ON pages(at);
      BEGIN IMMEDIATE`);
    // One hop. A follow-up cannot itself start a recommendation chain.
    db.prepare(
      `INSERT OR IGNORE INTO pages VALUES (?,?,?,
      ? OR EXISTS(SELECT 1 FROM pages WHERE route=? AND item=? AND at BETWEEN ? AND ?),?,?)`,
    ).run(
      offer.route,
      offer.item,
      now,
      Number(!!offer.prior),
      offer.route,
      offer.item,
      now - 72 * hour,
      now,
      offer.prior?.link ?? null,
      offer.prior?.at ?? null,
    );
    db.prepare("DELETE FROM pages WHERE at < ?").run(now - 90 * 24 * hour);
    db.exec(
      "DELETE FROM pages WHERE rowid IN (SELECT rowid FROM pages ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 6000); COMMIT",
    );
  } catch {
    // Reading still works if local history is unavailable.
  } finally {
    db?.close();
  }
}

// A previous choice can occupy just one slot, once. Never resurrect an old
// URL from storage: both the offer and the open must match the current shelf.
export function readingLeads(
  dir: string,
  pin: Shelf,
  allowed: DiscoveryCard[],
  now: number,
  unseen: (urls: string[]) => string[],
): Choice[] {
  if (!enabled(pin)) return [];
  if (!existsSync(file(dir))) return [];
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file(dir), { readOnly: true });
    const last = db
      .prepare(
        "SELECT item,at,offered FROM pages WHERE route=? AND at BETWEEN ? AND ? ORDER BY at DESC,rowid DESC LIMIT 1",
      )
      .get(readingRoute(pin), now - 48 * hour, now);
    if (!last || last.offered || Number(last.at) > now - 2 * hour) return [];
    const card = allowed.find((c) => pageId(c) === last.item && c.excerpt);
    if (!card) return [];
    // Prefer a genuinely different, unseen work in the same publication.
    // Public labels are just a trail to try, never a learned preference.
    const other = allowed.filter(
      (c) => c.source === card.source && c.url !== card.url && c.excerpt,
    );
    const eligible = new Set(unseen(other.map((c) => c.url)));
    const candidates = other.filter((c) => eligible.has(c.url));
    const leads: Choice[] = [];
    for (const candidate of candidates) {
      const link =
        card.author && candidate.author === card.author
          ? "byline"
          : card.tag && candidate.tag === card.tag
            ? "section"
            : undefined;
      if (link)
        leads.push({
          ...candidate,
          relatedBy: link,
          prior: { key: pageId(card), at: Number(last.at), link },
        });
    }
    leads.push({
      ...card,
      revisit: true,
      prior: { key: pageId(card), at: Number(last.at), link: "revisit" },
    });
    return leads;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

function consume(dir: string, route: string, item: string) {
  let db: DatabaseSync | undefined;
  try {
    if (!existsSync(file(dir))) return;
    db = new DatabaseSync(file(dir));
    db.prepare("UPDATE pages SET offered=1 WHERE route=? AND item=? AND offered=0").run(
      route,
      item,
    );
  } catch {
    // A missing history must not abort the actor.
  } finally {
    db?.close();
  }
}

/** Only an eligible actor turn can offer a page. Handles are not recorded in the reading history. */
export function readingWindow(
  dir: string,
  pin: Shelf,
  items: Choice[],
  now = Date.now(),
  originRevision?: number,
) {
  const route = readingRoute(pin);
  const cards = (enabled(pin) ? items : []).slice(0, 2).map(({ prior, ...card }) => {
    if (!card.excerpt) return card;
    const page = randomBytes(12).toString("hex");
    active.set(page, {
      dir,
      route,
      item: pageId(card),
      start: now,
      opened: false,
      prior,
      originRevision,
    });
    return { ...card, page };
  });
  return {
    cards,
    close(presented: boolean) {
      for (const card of cards) {
        if (!card.page) continue;
        const offer = active.get(card.page);
        active.delete(card.page);
        if (offer?.prior && presented) consume(dir, route, offer.prior.key);
      }
    },
  };
}

export function readOfferedPage(
  dir: string,
  pin: Shelf,
  page: string,
  allowed: DiscoveryCard[],
  now = Date.now(),
): DiscoveryCard | undefined {
  const offer = active.get(page);
  if (
    !offer ||
    !enabled(pin) ||
    offer.route !== readingRoute(pin) ||
    offer.dir !== dir ||
    (offer.originRevision !== undefined && currentOrigin(dir)?.revision !== offer.originRevision) ||
    now < offer.start ||
    now - offer.start > 10 * 60_000
  )
    return;
  const card = allowed.find((c) => c.excerpt && pageId(c) === offer.item);
  if (!card) return;
  if (!offer.opened) {
    offer.opened = true;
    remember(dir, offer, now);
  }
  return card;
}

// Conversation lookup is opt-in at use time. It does not inject stories or
// headline text into the incoming message, and cannot create exploration events.
const recalls = new Map<string, { dir: string; route: string; start: number }>();
function recent(dir: string, pin: Shelf, now: number) {
  if (!enabled(pin) || !existsSync(file(dir))) return [];
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file(dir), { readOnly: true });
    return db
      .prepare(
        "SELECT item,max(at) AS opened FROM pages WHERE route=? AND at BETWEEN ? AND ? GROUP BY item ORDER BY opened DESC LIMIT 8",
      )
      .all(readingRoute(pin), now - 48 * hour, now);
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export function recallWindow(
  dir: string,
  pin: Shelf,
  world: string,
  channel: string,
  now = Date.now(),
) {
  if (pin.world !== world || pin.channelId !== channel || !recent(dir, pin, now).length) return;
  const id = randomBytes(12).toString("hex");
  recalls.set(id, { dir, route: readingRoute(pin), start: now });
  return { id, close: () => recalls.delete(id) };
}

export function recalledPages(
  dir: string,
  pin: Shelf,
  id: string,
  allowed: DiscoveryCard[],
  now = Date.now(),
) {
  const ticket = recalls.get(id);
  if (
    !ticket ||
    ticket.dir !== dir ||
    ticket.route !== readingRoute(pin) ||
    !enabled(pin) ||
    now < ticket.start ||
    now - ticket.start > 10 * 60_000
  )
    return;
  const byId = new Map(allowed.map((card) => [pageId(card), card]));
  return recent(dir, pin, now)
    .flatMap((row) => {
      const c = byId.get(String(row.item));
      if (!c || !c.excerpt || typeof row.opened !== "number") return [];
      return [{ ...c, openedAt: new Date(row.opened).toISOString() }];
    })
    .slice(0, 3);
}
