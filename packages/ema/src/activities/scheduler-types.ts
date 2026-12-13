/**
 * @prism-shadow/ema - Activity Scheduler Configuration, Result & Status Types
 */

import type { CommonGroundMap } from "../cognition/types.js";
import type {
  IdleWakeupActorSessionInput,
  IdleWakeupActorSessionOutcome,
} from "./actor-wakeup-runner.js";
import type { EmaActivityRegistry } from "./open-loop-activity.js";
import type { EmaActivityStore, RouteKey } from "./store.js";
import type {
  DeliverIntentOutcome,
  DreamJournalEntry,
  ProactiveIntent,
  QuietPolicyConfig,
  QuietPolicyDecision,
  SelfScheduleRecord,
} from "./types.js";
import type { OrganicWakePlan } from "./wake-planner.js";

export interface ActivityTickResult {
  skipped: boolean;
  reason?: string;
  evaluatedAtMs: number;
  intent?: ProactiveIntent;
  policyDecision?: QuietPolicyDecision;
  deliveryOutcome?: DeliverIntentOutcome;
  delivered: boolean;
  journalEntry?: DreamJournalEntry;
  expiredLoopsCount: number;
  firedSelfScheduleId?: string;
}

export interface ActivitySchedulerOptions {
  /** A distant intention need not consume the entire day. */
  allowInterimWakes?: boolean;
  store: EmaActivityStore;
  registry: EmaActivityRegistry;
  policy?: Partial<QuietPolicyConfig>;
  /**
   * Single-Actor Execution Invariant (RFC-0001 / cognition.vil):
   * When provided, wakeups run directly inside the companion's ONE persistent `actor.session`.
   */
  runIdleWakeupInActorSession?: (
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
  /** Supplies a strictly scope-filtered recent memory excerpt. */
  getScopedMemoryExcerpt?: (scope: string) => string;
  /** Supplies live `softThreads` (Model 5) & `commonGround` (Model 3) from `cognitive-state.json`. */
  getCognitiveSocialContext?: () => {
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
  };
  /** Controlled outbound dispatcher for legacy surrogate activities. */
  deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  /** Clock override for deterministic unit testing. */
  now?: () => number;
}

export interface ActivitySchedulerStatus {
  running: boolean;
  timerActive: boolean;
  rhythmMode: "self_schedule" | "organic";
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
  registeredActivities: string[];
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
