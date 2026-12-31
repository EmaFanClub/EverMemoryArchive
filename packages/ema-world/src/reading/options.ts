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

export interface ReadingPin {
  /** Pinned target world. */
  world: string;
  /** Pinned target channel ID. */
  channelId: string;
  /** Scope tag for reading isolation (defaults to `channelId`). */
  scope: string;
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

export const placeLabel = /^[\p{L}\p{N}][\p{L}\p{N}\x20_.-]{0,39}$/u;
export const normalizePlaceName = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
