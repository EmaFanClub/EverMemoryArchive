import { basename } from "node:path";
import { conveneReading, isDiscoveryWindow, type DiscoveryCard, type ReadingAgents } from "@prism-shadow/EverMemoryArchive";
import { affinity, type OriginState, type Taste } from "../origin-taste.js";
import { currentOrigin } from "./origin-store.js";
import { readingLeads, readingRoute, readingWindow, type Choice, type Shelf } from "./reading.js";

type WindowEvent = Parameters<typeof isDiscoveryWindow>[0] & {
  targetWorld: string;
  targetChannelId: string;
  targetScope: string;
};
export type ReadingPlan = {
  take(dir: string, event: WindowEvent, origin: OriginState | undefined): DiscoveryCard[];
  close(presented: boolean): string[];
};
type Unseen = (urls: string[]) => string[];

// Only a local opening receipt can add a prior, link or handle to a public card.
function publicCard({ source, url, title, excerpt, fetchedAt, author, tag }: DiscoveryCard): DiscoveryCard {
  return { source, url, title, excerpt, fetchedAt, ...(author && { author }), ...(tag && { tag }) };
}

export async function nextReading(
  dir: string, pin: Shelf, fresh: DiscoveryCard[], allowed: DiscoveryCard[], now: number,
  unseen: Unseen = () => fresh.map(c => c.url), taste?: Taste, agents?: ReadingAgents,
  history: typeof readingLeads | null = readingLeads,
): Promise<Choice[]> {
  if (!pin.publicShelf || pin.initiative !== "outgoing" || !pin.scope.trim()) return [];
  const rank = (card: DiscoveryCard) => taste ? affinity(card, taste) : "open";
  const eligible = (card: DiscoveryCard) => rank(card) !== "pass";
  const leads = history?.(dir, pin, allowed.filter(eligible).map(publicCard), now, unseen) ?? [];
  const previous = leads.find(c => c.revisit)?.url;
  // Neither adviser gets the cards. One URL keeps one slot across both ballots.
  const slots = new Map<string, number>();
  function ballot(cards: Choice[]) {
    const bySlot = new Map<number, Choice>();
    for (const card of cards) {
      const slot = slots.get(card.url) ?? slots.size;
      slots.set(card.url, slot);
      if (!bySlot.has(slot)) bySlot.set(slot, card);
    }
    return bySlot;
  }
  const pool = ballot(fresh.filter(c => c.url !== previous && eligible(c)).map(publicCard));
  const related = ballot(leads);
  const decision = await conveneReading({
    fresh: Array.from(pool, ([slot, c]) => ({ slot, draw: rank(c) === "draw" })),
    trail: Array.from(related, ([slot, c]) => ({ slot, link: c.prior!.link })),
    wander: !taste || taste.facets.includes("wander"),
  }, agents);
  return decision.slots.map(slot => (slot === decision.trailSlot ? related : pool).get(slot)!);
}

// Booking a slot does not consume a trail. Issue handles only after admission.
export async function prepareReading(
  dir: string, pin: Shelf, fresh: DiscoveryCard[], allowed: DiscoveryCard[], now: number,
  unseen: Unseen, agents?: ReadingAgents, history: typeof readingLeads | null = readingLeads,
): Promise<ReadingPlan | undefined> {
  const source = currentOrigin(dir);
  if (!source) return;
  const { world, channelId, scope, initiative, publicShelf } = pin;
  const bound = { world, channelId, scope, initiative, publicShelf };
  const route = readingRoute(bound);
  const choices = await nextReading(dir, bound, fresh, allowed, now, unseen,
    source.editions[0]?.taste ?? undefined, agents, history);
  if (!choices.length) return;
  let pending = true;
  let window: ReturnType<typeof readingWindow> | undefined;
  return {
    take(currentDir, event, origin) {
      if (!pending) return [];
      pending = false;
      if (currentDir !== dir || origin?.id !== basename(dir) || origin.revision !== source.revision ||
          !isDiscoveryWindow(event) || !pin.publicShelf || pin.initiative !== "outgoing" ||
          readingRoute(pin) !== route || event.targetWorld !== bound.world ||
          event.targetChannelId !== bound.channelId || event.targetScope !== bound.scope) return [];
      window = readingWindow(dir, bound, choices, now, source.revision);
      return window.cards;
    },
    close(presented) {
      pending = false;
      if (!window) return [];
      window.close(presented);
      const shown = presented ? window.cards.map(c => c.url) : [];
      window = undefined;
      return shown;
    },
  };
}
