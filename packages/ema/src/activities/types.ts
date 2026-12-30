export type OpenLoopStatus = "open" | "followed_up" | "resolved" | "expired";

export type SelfScheduleKind = "thought" | "commitment" | "self_activity";

export type SelfScheduleStatus =
  | "failed"
  | "pending"
  | "fired"
  | "cancelled"
  | "superseded_by_inbound"
  | "expired";

export interface RouteKey {
  world: string;
  channelId: string;
  scope: string;
}

interface ScheduledItem extends RouteKey {
  id: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SelfScheduleRecord extends ScheduledItem {
  /** Reconsideration count, not evidence of delivery. */
  reviewCount?: number;
  personaId: string;
  kind: SelfScheduleKind;
  fireAtMs: number;
  note: string;
  cancelOnUserReply: boolean;
  status: SelfScheduleStatus;
  firedAtMs: number | null;
}

export interface OpenLoopRecord extends ScheduledItem {
  title: string;
  summary: string;
  status: OpenLoopStatus;
  dueAtMs: number | null;
  sourceRef: string;
  followUpCount: number;
  lastFollowedUpAtMs: number | null;
}

export type DreamJournalKind =
  | "activity_diary"
  | "suppressed_proactive"
  | "reflection"
  | "open_loop_note";

export interface DreamJournalEntry {
  id: string;
  createdAtMs: number;
  kind: DreamJournalKind;
  scope: string;
  mood: string;
  title: string;
  content: string;
  relatedLoopId: string | null;
  delivered: boolean;
  surfacedAtMs: number | null;
}

export interface ProactiveDeliveryRecord extends RouteKey {
  id: string;
  sentAtMs: number;
  activityId: string;
  loopId: string | null;
  /** Historical tag, never selected for new deliveries. */
  momentKind?: string | null;
  messagePreview: string;
  adapterMessageId: string | null;
}

export interface QuietPolicyConfig {
  /** Live advisory mode reports timing and counts; explicit enforcement gates delivery.
   * Scope isolation applies in both modes. */
  mode?: "advisory" | "enforce";
  /** Local minute-of-day when quiet hours begin (default: 23*60+30 = 23:30). */
  quietHoursStartMinute: number;
  /** Local minute-of-day when quiet hours end (default: 7*60+30 = 07:30). */
  quietHoursEndMinute: number;
  /** If user sent a message in the SAME scope within this many minutes, allow follow-up even in quiet hours (default: 30). */
  recentUserGraceMinutes: number;
  /** Optional proactive turn cap per persona-local calendar day, not a message quota. */
  dailyProactiveCap?: number;
  /** Opt in to a per-route cooldown with exponential backoff. */
  minCooldownMinutes?: number;
  /** Opt in to suppression / decay after this many unanswered deliveries. */
  maxConsecutiveUnanswered?: number;
  /** Hours before retry after reaching the unanswered limit (default 24). */
  unansweredDecayHours?: number;
  /** Base interval beyond that limit (default 48h, capped at 72h). */
  nightlightIntervalHours?: number;
  /** Optional explicit IANA timezone (default: system local timezone). */
  timeZone?: string;
}

export interface QuietPolicyDecision {
  allow: boolean;
  action: "deliver" | "record_as_diary_only" | "drop";
  reason: string;
  nextAllowedAtMs?: number;
}

export interface EmaPersonaInterestConfig {
  /** Combined companion & owner-cultivated interest topics (e.g. ["可爱动物", "深海生物", "AI Agent"]). */
  readonly topics: ReadonlyArray<string>;
  /** Browse public Bilibili popular feed (read-only, zero cookies required; explicit opt-in). */
  readonly bilibiliEnabled?: boolean;
  /** Optional keywords for ranking Bilibili items. */
  readonly bilibiliKeywords?: ReadonlyArray<string>;
  /** Browse Hacker News public top stories (read-only Firebase JSON API; explicit opt-in). */
  readonly hnEnabled?: boolean;
  /** Optional owner-configured HTTPS RSS/Atom feed URLs (standard port 443, public IPs only). */
  readonly rssFeeds?: ReadonlyArray<string>;
  /** Maximum fresh items evaluated per browse session (1..10, default 5). */
  readonly maxItemsPerBrowse?: number;
}
