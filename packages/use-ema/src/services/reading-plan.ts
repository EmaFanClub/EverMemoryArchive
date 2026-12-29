import { readDiscoveryShelf, type DiscoveryCard, type EmaPersonaActivityConfig } from "@prism-shadow/EverMemoryArchive";
import { affinity, shortlist, type Taste } from "../origin-taste.js";
import { currentOrigin } from "./origin-store.js";
import { readingEnabled, readingLeads, readingWindow, type Choice, type Shelf } from "./reading.js";

// Only a local opening receipt can add a prior, link or handle to a public card.
function publicCard({ source, url, title, excerpt, fetchedAt, author, tag }: DiscoveryCard): DiscoveryCard {
  return { source, url, title, excerpt, fetchedAt, ...(author && { author }), ...(tag && { tag }) };
}

export function nextReading(
  dir: string, pin: Shelf, shelf: DiscoveryCard[], now: number, taste?: Taste,
): Choice[] {
  if (!readingEnabled(pin)) return [];
  const pool = new Map<string, DiscoveryCard>();
  for (const card of shelf) {
    if (card.excerpt && !pool.has(card.url) && (!taste || affinity(card, taste) !== "pass"))
      pool.set(card.url, publicCard(card));
  }
  const leads = readingLeads(dir, pin, [...pool.values()], now);
  const previous = leads.find(c => c.revisit)?.url;
  const lead = leads.find(c => c.relatedBy === "byline") ?? leads[0];
  if (previous) pool.delete(previous);
  const cards = [...pool.values()];
  const picks = taste ? shortlist(cards, taste) : cards.slice(0, 2);
  if (!lead) return picks;
  return picks[0]?.url === lead.url ? [lead, ...picks.slice(1)] : [...picks.slice(0, 1), lead];
}

// The existing conversation owns these local handles. No wakeup, feed refresh or model call.
export function openReading(dir: string, pin: EmaPersonaActivityConfig, world: string, channel: string, now: number) {
  if (!readingEnabled(pin) || pin.world !== world || pin.channelId !== channel) return;
  const shelf = readDiscoveryShelf(dir, pin, now);
  if (!shelf.length) return;
  const origin = currentOrigin(dir);
  if (!origin) return;
  const choices = nextReading(dir, pin, shelf, now, origin.editions[0]?.taste ?? undefined);
  return choices.length ? readingWindow(dir, pin, choices, now, origin.revision) : undefined;
}
