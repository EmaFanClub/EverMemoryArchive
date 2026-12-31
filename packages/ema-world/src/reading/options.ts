import { validatePublicHttpsFeedUrl } from "../public-url.js";
import { requireStringArray } from "@prism-shadow/ema-core/config.js";
import type { RouteKey } from "@prism-shadow/ema-core/config.js";

export interface EmaPersonaInterestConfig {
  /** Combined companion & owner-cultivated interest topics (e.g. ["可爱动物", "深海生物", "AI Agent"]). */
  readonly topics: ReadonlyArray<string>;
  /** Browse public Bilibili popular feed (read-only, zero cookies required; explicit opt-in). */
  readonly bilibiliEnabled?: boolean;
  /** Optional owner-configured HTTPS RSS/Atom feed URLs (standard port 443, public IPs only). */
  readonly rssFeeds?: ReadonlyArray<string>;
  /** Maximum fresh items evaluated per browse session (1..10, default 5). */
  readonly maxItemsPerBrowse?: number;
}

export interface ReadingOptions {
  /** Public reading is opt-in for this route and does not enable posting. */
  publicShelf?: boolean;
  /** Exact transport / conversation / sender triples, never nickname based. */
  placeGuides?: Array<{ world: string; channelId: string; senderId: string }>;
  /** Operator names for already-configured source hosts; not additional URLs. */
  placeAliases?: Record<string, string>;
  placeFeeds?: boolean;
  placeAddress?: string;
  /** Optional interest profile for autonomous social media browsing. */
  interests?: EmaPersonaInterestConfig;
}

export type ReadingPin = RouteKey & ReadingOptions;

export const placeLabel = /^[\p{L}\p{N}][\p{L}\p{N}\x20_.-]{0,39}$/u;
export const normalizePlaceName = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

export function parsePlaceOptions(entry: Record<string, unknown>) {
  const raw = entry.place_guides,
    aliases = entry.place_aliases;
  const opts: Pick<ReadingOptions, "placeGuides" | "placeAliases" | "placeFeeds" | "placeAddress"> = {};
  const invalid = () => new Error("[EMA Config Panic] Invalid place_guides or place_aliases.");
  const id = (s: unknown): s is string =>
    typeof s === "string" &&
    s.length > 0 &&
    s.length <= 200 &&
    s.trim() === s &&
    !/[\p{Cc}\p{Cf}]/u.test(s);
  if (entry.place_feeds !== undefined) {
    if (typeof entry.place_feeds !== "boolean") throw invalid();
    opts.placeFeeds = entry.place_feeds;
  }
  if (entry.place_address !== undefined) {
    if (typeof entry.place_address !== "string" || !placeLabel.test(entry.place_address))
      throw invalid();
    opts.placeAddress = entry.place_address.normalize("NFKC");
  }
  if (raw !== undefined) {
    if (!Array.isArray(raw) || raw.length > 16) throw invalid();
    opts.placeGuides = raw.map((g) => {
      if (!g || !id(g.world) || !id(g.channel_id) || !id(g.sender_id)) throw invalid();
      return { world: g.world, channelId: g.channel_id, senderId: g.sender_id };
    });
  }
  if (aliases !== undefined) {
    if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) throw invalid();
    const used = new Set(["b站", "bilibili"]);
    opts.placeAliases = {};
    for (const [host, name] of Object.entries(aliases)) {
      if (
        !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ||
        typeof name !== "string" ||
        !placeLabel.test(name) ||
        name.includes(".") ||
        used.has(normalizePlaceName(name))
      )
        throw invalid();
      used.add(normalizePlaceName(name));
      opts.placeAliases[host] = name;
    }
  }
  return opts;
}

// Public reading subscriptions do not require an account or an installed social World.
export function parseReadingInterests(
  rawInt: Record<string, unknown>,
  personaId: string,
  sourcePath: string,
): EmaPersonaInterestConfig {
  const topics =
    rawInt.topics !== undefined
      ? requireStringArray(
          rawInt.topics,
          `activities.personas.${personaId}.interests.topics`,
          sourcePath,
        ).filter(Boolean)
      : [];
  if (
    rawInt.bilibili_enabled !== undefined &&
    typeof rawInt.bilibili_enabled !== "boolean"
  ) {
    throw new Error(
      `[EMA Config Panic] activities.personas.${personaId}.interests.bilibili_enabled must be boolean in ${sourcePath}`,
    );
  }
  if (
    rawInt.max_items_per_browse !== undefined &&
    (typeof rawInt.max_items_per_browse !== "number" ||
      !Number.isInteger(rawInt.max_items_per_browse) ||
      rawInt.max_items_per_browse < 1 ||
      rawInt.max_items_per_browse > 10)
  ) {
    throw new Error(
      `[EMA Config Panic] Invalid max_items_per_browse in ${sourcePath} (expected integer 1..10)`,
    );
  }
  let rssFeeds: string[] | undefined;
  if (rawInt.rss_feeds !== undefined) {
    const rawFeeds = requireStringArray(
      rawInt.rss_feeds,
      `activities.personas.${personaId}.interests.rss_feeds`,
      sourcePath,
    ).filter(Boolean);
    rssFeeds = rawFeeds.map((u) => validatePublicHttpsFeedUrl(u));
  }
  return {
    topics,
    ...(rawInt.bilibili_enabled !== undefined
      ? { bilibiliEnabled: rawInt.bilibili_enabled }
      : {}),
    ...(rssFeeds ? { rssFeeds } : {}),
    ...(typeof rawInt.max_items_per_browse === "number"
      ? { maxItemsPerBrowse: rawInt.max_items_per_browse }
      : {}),
  };
}

export function parseReadingOptions(
  entry: Record<string, unknown>, personaId: string, sourcePath: string,
): ReadingOptions {
  if (entry.public_shelf !== undefined && typeof entry.public_shelf !== "boolean") {
    throw new Error(`[EMA Config Panic] Expected boolean activities.personas.${personaId}.public_shelf`);
  }
  const raw = entry.interests;
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw))) {
    throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.interests in ${sourcePath}`);
  }
  const interests = raw ? parseReadingInterests(raw as Record<string, unknown>, personaId, sourcePath) : undefined;
  return {
    ...parsePlaceOptions(entry),
    ...(entry.public_shelf === true ? { publicShelf: true } : {}),
    ...(interests ? { interests } : {}),
  };
}
