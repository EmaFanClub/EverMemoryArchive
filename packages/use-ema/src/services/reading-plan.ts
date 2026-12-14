import { basename } from "node:path";
import {
  conveneReading,
  isDiscoveryWindow,
  type DiscoveryCard,
  type ReadingAgents,
} from "@prism-shadow/EverMemoryArchive";
import { affinity, type OriginState, type Taste } from "../origin-taste.js";
import { currentOrigin } from "./origin-store.js";
import { readingLeads, readingRoute, readingWindow, type Choice, type Shelf } from "./reading.js";

type WindowEvent = Parameters<typeof isDiscoveryWindow>[0] & {
  targetWorld: string;
  targetChannelId: string;
  targetScope: string;
};

export type ReadingPlan = {
  take: (dir: string, event: WindowEvent, origin: OriginState | undefined) => DiscoveryCard[];
  close: (presented: boolean) => string[];
};

type Unseen = (urls: string[]) => string[];

// Neither specialist receives the slot table. The Actor derives relation metadata
// from a local opening receipt, never from a proposer or a feed.
export async function nextReading(
  dir: string,
  pin: Shelf,
  fresh: DiscoveryCard[],
  allowed: DiscoveryCard[],
  now: number,
  unseen: Unseen = () => fresh.map((c) => c.url),
  taste?: Taste,
  agents?: ReadingAgents,
): Promise<Choice[]> {
  if (!pin.publicShelf || pin.initiative !== "outgoing" || !pin.scope.trim()) return [];
  const rank = (card: DiscoveryCard) => (taste ? affinity(card, taste) : "open");
  const clean = ({
    source,
    url,
    title,
    excerpt,
    fetchedAt,
    author,
    tag,
  }: DiscoveryCard): DiscoveryCard => ({
    source,
    url,
    title,
    excerpt,
    fetchedAt,
    ...(author ? { author } : {}),
    ...(tag ? { tag } : {}),
  });
  const shelf = allowed.filter((c) => rank(c) !== "pass").map(clean);
  const leads = readingLeads(dir, pin, shelf, now, unseen);
  const slots = new Map<string, number>();
  const slot = (card: DiscoveryCard) => {
    if (!slots.has(card.url)) slots.set(card.url, slots.size);
    return slots.get(card.url)!;
  };
  const newCards = new Map<number, DiscoveryCard>();
  const related = new Map<number, Choice>();
  const previous = leads.find((c) => c.revisit);
  for (const c of fresh) {
    if (c.url !== previous?.url && rank(c) !== "pass" && !newCards.has(slot(c)))
      newCards.set(slot(c), clean(c));
  }
  for (const c of leads) if (!related.has(slot(c))) related.set(slot(c), c);
  const decision = await conveneReading(
    {
      fresh: Array.from(newCards, ([slot, c]) => ({ slot, draw: rank(c) === "draw" })),
      trail: Array.from(related, ([slot, c]) => ({ slot, link: c.prior!.link })),
      wander: !taste || taste.facets.includes("wander"),
    },
    agents,
  );
  return decision.slots.map((k) => (k === decision.trailSlot ? related.get(k)! : newCards.get(k)!));
}

// Keep the original Actor as the only consumer. No handles, "seen" marks or
// consumption of the one-hop trail until the host actually admits this offer.
export async function prepareReading(
  dir: string,
  pin: Shelf,
  fresh: DiscoveryCard[],
  allowed: DiscoveryCard[],
  now: number,
  unseen: Unseen,
  agents?: ReadingAgents,
): Promise<ReadingPlan | undefined> {
  const source = currentOrigin(dir);
  if (!source) return;
  const bound = {
    world: pin.world,
    channelId: pin.channelId,
    scope: pin.scope,
    initiative: pin.initiative,
    publicShelf: pin.publicShelf,
  };
  const route = readingRoute(bound);
  const choices = await nextReading(
    dir,
    bound,
    fresh,
    allowed,
    now,
    unseen,
    source.editions[0]?.taste ?? undefined,
    agents,
  );
  if (!choices.length) return;
  let pending = true,
    window: ReturnType<typeof readingWindow> | undefined;
  return {
    take(currentDir, event, origin) {
      if (!pending) return [];
      pending = false;
      if (
        currentDir !== dir ||
        !origin ||
        origin.id !== basename(dir) ||
        origin.revision !== source.revision ||
        !isDiscoveryWindow(event) ||
        !pin.publicShelf ||
        pin.initiative !== "outgoing" ||
        readingRoute(pin) !== route ||
        readingRoute({
          world: event.targetWorld,
          channelId: event.targetChannelId,
          scope: event.targetScope,
        }) !== route
      )
        return [];
      window = readingWindow(dir, bound, choices, now, source.revision);
      return window.cards;
    },
    close(presented) {
      pending = false;
      if (!window) return [];
      const shown = presented ? window.cards.map((c) => c.url) : [];
      window.close(presented);
      window = undefined;
      return shown;
    },
  };
}
