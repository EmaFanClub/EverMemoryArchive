import type { DefaultLocationId, Season, WorldEvent } from "./base";
import { createWorldTimeSnapshot } from "./time";

interface EventTemplate {
  readonly key: string;
  readonly season: Season;
  readonly locationId?: DefaultLocationId;
  readonly type: string;
  readonly title: string;
  readonly facts: Readonly<Record<string, unknown>>;
}
const TEMPLATES: readonly EventTemplate[] = [
  {
    key: "blossom",
    season: "spring",
    locationId: "nearby-park",
    type: "seasonal-bloom",
    title: "Spring flowers are blooming",
    facts: { subject: "spring flowers" },
  },
  {
    key: "iced-menu",
    season: "summer",
    locationId: "nearby-cafe",
    type: "seasonal-menu",
    title: "The cafe has a summer menu",
    facts: { item: "seasonal cold drinks" },
  },
  {
    key: "reading-exhibit",
    season: "autumn",
    locationId: "nearby-library",
    type: "exhibition",
    title: "Autumn reading exhibition",
    facts: { theme: "autumn reading" },
  },
  {
    key: "winter-flowers",
    season: "winter",
    locationId: "nearby-florist",
    type: "seasonal-stock",
    title: "Winter flowers have arrived",
    facts: { subject: "winter flowers" },
  },
];
function hash(input: string): number {
  let value = 2166136261;
  for (const character of input) {
    value ^= character.charCodeAt(0);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

/** Returns at most one deterministic seasonal event per week (roughly 20%). */
export function createSeasonalWorldEvents(options: {
  readonly worldId: string;
  readonly timestamp: number | Date;
  readonly timezone: string;
  readonly seed?: string | number;
  readonly hemisphere?: "northern" | "southern";
}): readonly WorldEvent[] {
  const timestamp =
    options.timestamp instanceof Date
      ? options.timestamp.getTime()
      : options.timestamp;
  const time = createWorldTimeSnapshot(
    timestamp,
    options.timezone,
    options.hemisphere,
  );
  const localNoonUtc = Date.UTC(time.year, time.month - 1, time.day, 12);
  const mondayUtc = localNoonUtc - (time.weekday - 1) * 86_400_000;
  const weekKey = new Date(mondayUtc).toISOString().slice(0, 10);
  const eventSeed = `${options.seed ?? options.worldId}|${options.worldId}|${weekKey}`;
  if (hash(eventSeed) / 0x1_0000_0000 >= 0.2) return [];
  const eligible = TEMPLATES.filter(
    (template) => template.season === time.season,
  );
  const template = eligible[hash(`${eventSeed}:template`) % eligible.length];
  if (!template) return [];
  const startsAt =
    timestamp -
    ((time.weekday - 1) * 24 * 60 + time.hour * 60 + time.minute) * 60_000 -
    (timestamp % 60_000);
  return [
    {
      id: `${options.worldId}:${template.key}:${weekKey}`,
      worldId: options.worldId,
      locationId: template.locationId,
      type: template.type,
      title: template.title,
      facts: template.facts,
      startsAt,
      endsAt: startsAt + 7 * 86_400_000,
      source: "world",
    },
  ];
}
