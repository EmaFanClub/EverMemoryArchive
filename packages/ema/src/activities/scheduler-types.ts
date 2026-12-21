/**
 * @prism-shadow/ema - Activity Scheduler Configuration, Result & Status Types
 */

import type { CommonGroundMap } from "../cognition/types.js";
import type { EmaActivityStore, RouteKey } from "./store.js";
import type {
  DreamJournalEntry,
  OpenLoopRecord,
  QuietPolicyConfig,
  QuietPolicyDecision,
  SelfScheduleRecord,
} from "./types.js";
import type { OrganicWakePlan } from "./wake-planner.js";

export interface IdleWakeupActorSessionInput {
  discoveries?: ReadonlyArray<import("./discovery.js").DiscoveryCard>;
  sample?: import("../personal/public-reactions.js").PublicReaction & { image: string };
  nowMs: number;
  localTimeText: string;
  dayOfWeek: string;
  targetWorld: string;
  targetChannelId: string;
  targetScope: string;
  hoursSinceLastUserMessage: number | null;
  canPostProactive: boolean;
  policyReason: string;
  /** Companion's own due self-schedule (null/undefined on long-horizon safety-net check). */
  dueSelfSchedule?: SelfScheduleRecord | null;
  /** Companion's remaining pending self-schedules on this route (factual context). */
  upcomingSelfSchedules?: SelfScheduleRecord[];
  /** Pure factual telemetry for the companion's own judgment (never a hard policy block). */
  sentTodayCount?: number;
  unansweredSinceUserCount?: number;
  /** True when waking via cross-day graceful decay / nightlight for a quiet user. */
  isNightlightCheckin?: boolean;
  dueOpenLoops: OpenLoopRecord[];
  upcomingOpenLoops: OpenLoopRecord[];
  /** Recent soft conversational threads from cognitive state (Model 5). */
  softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
  /** Shared Common Ground map from cognitive state (Model 3). */
  commonGround?: CommonGroundMap;
  preview: boolean;
}

export interface IdleWakeupActorSessionOutcome {
  acted: boolean;
  adapterMessageId?: string | null;
  messagePreview?: string;
  summary?: string;
  toolCallsCount?: number;
  resolvedLoopId?: string | null;
  nextCheckMinutes?: number;
  error?: string;
}

export interface ActivityTickResult {
  skipped: boolean;
  reason?: string;
  evaluatedAtMs: number;
  policyDecision?: QuietPolicyDecision;
  deliveryStatus?: "delivered" | "abstained" | "failed";
  nextCheckMinutes?: number;
  delivered: boolean;
  journalEntry?: DreamJournalEntry;
  expiredLoopsCount: number;
  firedSelfScheduleId?: string;
}

export interface ActivitySchedulerOptions {
  /** A distant intention need not consume the entire day. */
  allowInterimWakes?: boolean;
  store: EmaActivityStore;
  policy?: Partial<QuietPolicyConfig>;
  /** The same actor handles received messages and its own wakeups. */
  runIdleWakeupInActorSession: (
    input: IdleWakeupActorSessionInput,
  ) => Promise<IdleWakeupActorSessionOutcome>;
  /** Explicitly configured pinned delivery route (`{ world, channelId, scope }`). */
  pinnedRoute?: RouteKey;
  /** Optional display label for `pinnedRoute` (e.g. group name). */
  pinnedLabel?: string;
  /** Whether to fall back to `lastActiveRoute` when `pinnedRoute` is unset. */
  allowRouteDrift?: boolean;
  /** Minimum safety-net wake interval in minutes when no self-schedule is pending (default: 480 = 8h). */
  minWakeMinutes?: number;
  /** Maximum safety-net wake interval in minutes when no self-schedule is pending (default: 720 = 12h). */
  maxWakeMinutes?: number;
  /** Legacy fallback if caller passed fixed heartbeatIntervalMs. */
  heartbeatIntervalMs?: number;
  /** Optional RNG override for deterministic testing. */
  random?: () => number;
  /** Supplies live `softThreads` (Model 5) & `commonGround` (Model 3) from `cognitive-state.json`. */
  getCognitiveSocialContext?: () => {
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
  };
  /** Clock override for deterministic unit testing. */
  now?: () => number;
}

export interface ActivitySchedulerStatus {
  running: boolean;
  timerActive: boolean;
  rhythmMode: "self_schedule";
  nextWakeAtMs: number | null;
  nextWakeReason: OrganicWakePlan["reason"] | null;
  minWakeMinutes: number;
  maxWakeMinutes: number;
  tickCount: number;
  openLoopsCount: number;
  pendingSelfSchedulesCount: number;
  upcomingSelfSchedules: SelfScheduleRecord[];
  journalCount: number;
  personaSentTodayCount: number;
  targetUnansweredStreak: number;
  targetLastInboundAtMs: number | null;
  pinnedRoute: (RouteKey & { label?: string }) | null;
  allowRouteDrift: boolean;
  lastActiveRoute: RouteKey | null;
  quietPolicy: QuietPolicyConfig;
  lastTick: {
    at: string;
    kind: string;
    delivered: boolean;
    deliveryStatus?: string;
    policyReason?: string;
  } | null;
  recentTicks: Array<{
    id: string;
    evaluatedAtMs: number;
    at: string;
    activityId: string;
    intentKind: string;
    intentReason: string;
    policyAction: string;
    policyReason: string;
    deliveryStatus: string | null;
    deliveryReason: string | null;
    title: string;
    messagePreview: string;
  }>;
}
