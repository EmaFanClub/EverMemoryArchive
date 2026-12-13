/**
 * @prism-shadow/ema - Autonomous Activities, Open Loops, Quiet Policy & Dream Journal Types
 *
 * Aligns with `ema-specs/specs/extensions.vil` (`UseEmaPlugin.activities`, `EmaActivityRegistry`,
 * `ProactiveIntent`, `QuietPolicy`, `onSuppressed = "record as diary only"`).
 */

import type { LlmCallMetrics } from "../cognition/types.js";

export type OpenLoopStatus = "open" | "followed_up" | "resolved" | "expired";

export type SelfScheduleKind = "thought" | "commitment" | "self_activity";

export type SelfScheduleStatus =
  | "failed"
  | "pending"
  | "fired"
  | "cancelled"
  | "superseded_by_inbound"
  | "expired";

export interface SelfScheduleRecord {
  /** Reconsideration count, not evidence of delivery. */
  reviewCount?: number;
  id: string;
  personaId: string;
  world: string;
  channelId: string;
  scope: string;
  kind: SelfScheduleKind;
  fireAtMs: number;
  note: string;
  cancelOnUserReply: boolean;
  status: SelfScheduleStatus;
  createdAtMs: number;
  updatedAtMs: number;
  firedAtMs: number | null;
}

export interface OpenLoopRecord {
  id: string;
  title: string;
  summary: string;
  scope: string;
  world: string;
  channelId: string;
  status: OpenLoopStatus;
  dueAtMs: number | null;
  sourceRef: string;
  createdAtMs: number;
  updatedAtMs: number;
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

export type ProactiveMomentKind =
  | "care_checkin"
  | "memory_callback"
  | "life_snippet"
  | "seeking_input"
  | "world_discovery";

export interface ProactiveMomentSelection {
  kind: ProactiveMomentKind;
  reason: string;
  /** Only true on `world_discovery` moments; other moments are 0-link warm companionship. */
  allowExternalBrowse: boolean;
  /** True when waking via cross-day graceful decay / nightlight for a quiet user. */
  isNightlightCheckin: boolean;
  focusLoop?: OpenLoopRecord;
  focusThread?: { topic: string; context: string; updatedAt?: string };
  focusCommonGroundDimension?: string;
}

export interface ProactiveDeliveryRecord {
  id: string;
  sentAtMs: number;
  world: string;
  channelId: string;
  scope: string;
  activityId: string;
  loopId: string | null;
  momentKind?: ProactiveMomentKind | null;
  messagePreview: string;
  adapterMessageId: string | null;
}

export interface QuietPolicyConfig {
  /**
   * Enforcement mode:
   * - `"advisory"`: mechanism-only mode (default in live runtime) — exposes factual counts/time to the
   *   companion without blocking her speech or self-schedules (still enforces hard cross-scope isolation).
   * - `"enforce"`: legacy hard-gating mode (used when user explicitly configures hard quiet/cap limits).
   */
  mode?: "advisory" | "enforce";
  /** Local minute-of-day when quiet hours begin (default: 23*60+30 = 23:30). */
  quietHoursStartMinute: number;
  /** Local minute-of-day when quiet hours end (default: 8*60+30 = 08:30). */
  quietHoursEndMinute: number;
  /** If user sent a message in the SAME scope within this many minutes, allow follow-up even in quiet hours (default: 30). */
  recentUserGraceMinutes: number;
  /** Maximum proactive deliveries per local calendar day across the persona (default: 3). */
  dailyProactiveCap: number;
  /** Minimum minutes between proactive deliveries on the target route before exponential backoff (default: 90). */
  minCooldownMinutes: number;
  /** Suppress proactive delivery for the current day once this many consecutive deliveries go unanswered (default: 2). */
  maxConsecutiveUnanswered: number;
  /**
   * Hours after the 2nd unanswered proactive delivery before unlocking a gentle next-day check-in
   * instead of permanently silencing the companion (default: 24).
   */
  unansweredDecayHours?: number;
  /**
   * Base hours between ultra-gentle "nightlight" check-ins when a quiet user stays unanswered for
   * 3+ consecutive proactive turns (48h at 3, capped at 72h at 4+; default: 48).
   */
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

export type ProactiveIntentKind = "proactive_message" | "diary_only" | "noop";

export interface ProactiveIntent {
  id: string;
  activityId: string;
  kind: ProactiveIntentKind;
  scope: string;
  world: string;
  channelId: string;
  relatedLoopId?: string;
  relatedLoopScope?: string;
  mood: string;
  title: string;
  message: string;
  diaryNote: string;
  reason: string;
  /** True when delivering an explicit companion/user commitment (bypasses soft cooldown/quiet hours). */
  commitment?: boolean;
  /** Optional organic self-paced delay (minutes) before glancing at the channel next. */
  nextCheckMinutes?: number;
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

export interface AmbientSenseSnapshot {
  nowMs: number;
  nowIso: string;
  localTimeText: string;
  dayOfWeek: string;
  hoursSinceLastUserMessage: number | null;
  targetWorld: string;
  targetChannelId: string;
  targetScope: string;
  dueOpenLoops: ReadonlyArray<OpenLoopRecord>;
  upcomingOpenLoops: ReadonlyArray<OpenLoopRecord>;
  recentJournalEntries: ReadonlyArray<DreamJournalEntry>;
  /** Strictly scope-filtered recent memory excerpt (never unscoped global DM content). */
  recentScopedMemoryExcerpt: string;
  /** When true, activities MUST NOT write any side effects or trigger external calls. */
  dryRun?: boolean;
  /** When true, preview mode may run read-only fetches/evaluation without writing DB state or delivering. */
  preview?: boolean;
}

export interface ActivityEvaluationResult {
  intent: ProactiveIntent;
  metrics: LlmCallMetrics;
}

export interface EmaActivityContribution {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  evaluate(context: AmbientSenseSnapshot): Promise<ActivityEvaluationResult>;
}

export type DeliverIntentOutcome =
  | { status: "delivered"; adapterMessageId?: string }
  | { status: "skipped_busy"; reason: string }
  | { status: "abstained"; reason: string }
  | { status: "failed"; reason: string };
