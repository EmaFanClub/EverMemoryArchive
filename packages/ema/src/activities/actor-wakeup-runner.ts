/**
 * @prism-shadow/ema - Single-Actor Self-Schedule & Safety-Net Wakeup Execution
 *
 * Executes `<Event type="self_schedule">` (companion-owned intent) or `<Event type="ambient_check">`
 * (long-horizon safety-net wake when no self-schedule exists) directly inside the companion's
 * ONE persistent `actor.session`, guarded by `QuietPolicy` physical brakes.
 */

import type { CommonGroundMap } from "../cognition/types.js";
import { evaluateQuietPolicy, getLocalTimeParts } from "./quiet-policy.js";
import type { EmaActivityStore, RouteKey } from "./store.js";
import type {
  DeliverIntentOutcome,
  DreamJournalEntry,
  OpenLoopRecord,
  ProactiveIntent,
  ProactiveMomentSelection,
  QuietPolicyConfig,
  QuietPolicyDecision,
  SelfScheduleRecord,
} from "./types.js";
import { findNextQuietHoursExitMs } from "./wake-planner.js";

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
  /** @deprecated Legacy roulette field kept optional for harness backwards compatibility. */
  moment?: ProactiveMomentSelection;
  /** Recent soft conversational threads from cognitive state (Model 5). */
  softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
  /** Shared Common Ground map from cognitive state (Model 3). */
  commonGround?: CommonGroundMap;
  preview: boolean;
}

export interface IdleWakeupActorSessionOutcome {
  acted: boolean;
  postedProactive: boolean;
  adapterMessageId?: string | null;
  messagePreview?: string;
  summary?: string;
  toolCallsCount?: number;
  resolvedLoopId?: string | null;
  nextCheckMinutes?: number;
  error?: string;
}

export interface ActorWakeupTickResult {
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

export async function runSingleActorIdleWakeupTick(params: {
  startMs: number;
  dryRun: boolean;
  preview: boolean;
  readOnly: boolean;
  expiredLoopsCount: number;
  targetRoute: RouteKey;
  timeParts: { localTimeText: string; dayOfWeek: string };
  initialStats: {
    personaSentTodayCount: number;
    targetLastSentAtMs: number | null;
    targetUnansweredStreak: number;
    targetLastInboundAtMs: number | null;
  };
  dueSelfSchedule?: SelfScheduleRecord | null;
  upcomingSelfSchedules?: SelfScheduleRecord[];
  dueOpenLoops: OpenLoopRecord[];
  upcomingOpenLoops: OpenLoopRecord[];
  hoursSinceLastUserMessage: number | null;
  policy: QuietPolicyConfig;
  store: EmaActivityStore;
  getCognitiveSocialContext?: () => {
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
  };
  runIdleWakeupInActorSession: (
    input: IdleWakeupActorSessionInput,
  ) => Promise<IdleWakeupActorSessionOutcome>;
  isDisposed: () => boolean;
  now: () => number;
  random?: () => number;
  recordLastTick: (tick: {
    at: string;
    kind: ProactiveIntent["kind"];
    delivered: boolean;
    deliveryStatus?: string;
    policyReason: string;
  }) => void;
}): Promise<ActorWakeupTickResult> {
  const {
    startMs,
    dryRun,
    preview,
    readOnly,
    expiredLoopsCount,
    targetRoute,
    timeParts,
    initialStats,
    dueSelfSchedule = null,
    upcomingSelfSchedules = [],
    dueOpenLoops,
    upcomingOpenLoops,
    hoursSinceLastUserMessage,
    policy,
    store,
    getCognitiveSocialContext,
    runIdleWakeupInActorSession,
    isDisposed,
    now,
    random,
    recordLastTick,
  } = params;

  const isCommitment = dueSelfSchedule?.kind === "commitment";
  const activityId = dueSelfSchedule
    ? `self-schedule:${dueSelfSchedule.kind}`
    : "ambient-safety-net";

  const probeIntent: ProactiveIntent = {
    id: dueSelfSchedule ? `wakeup_${dueSelfSchedule.id}_${startMs}` : `wakeup_${startMs}`,
    activityId,
    kind: "proactive_message",
    scope: targetRoute.scope,
    world: targetRoute.world,
    channelId: targetRoute.channelId,
    ...(isCommitment ? { commitment: true } : {}),
    ...(dueOpenLoops[0]
      ? { relatedLoopId: dueOpenLoops[0].id, relatedLoopScope: dueOpenLoops[0].scope }
      : {}),
    mood: "calm",
    title: dueSelfSchedule ? `self_schedule_${dueSelfSchedule.kind}` : "ambient_safety_net",
    message: "",
    diaryNote: dueSelfSchedule?.note || "",
    reason: dueSelfSchedule ? `self_schedule:${dueSelfSchedule.id}` : "ambient_safety_net",
  };

  const policyDecision = evaluateQuietPolicy({
    intent: probeIntent,
    nowMs: startMs,
    sentTodayCount: initialStats.personaSentTodayCount,
    lastSentAtMs: initialStats.targetLastSentAtMs,
    consecutiveUnansweredCount: initialStats.targetUnansweredStreak,
    lastUserInboundAtMs: initialStats.targetLastInboundAtMs,
    policy,
  });

  if (dryRun) {
    return {
      skipped: false,
      reason: "dry_run_local_plan_only",
      evaluatedAtMs: startMs,
      intent: { ...probeIntent, kind: "noop", message: "" },
      policyDecision,
      delivered: false,
      expiredLoopsCount: 0,
    };
  }

  // Physical hard brakes: 0 LLM calls when blocked, with clean postponement for companion self-schedules.
  if (!preview && !policyDecision.allow) {
    if (dueSelfSchedule) {
      if (policyDecision.reason === "quiet_hours") {
        if (!readOnly) {
          const exitMs = findNextQuietHoursExitMs(startMs, policy);
          const u = random ? Math.max(0, Math.min(0.999999, random())) : Math.random();
          const jitterMs = (15 + Math.round(u * 75)) * 60_000;
          const nextMs = exitMs !== null ? exitMs + jitterMs : startMs + 6 * 3600_000;
          store.postponeSelfSchedule(dueSelfSchedule.id, nextMs, startMs);
        }
        return {
          skipped: true,
          reason: "self_schedule_postponed_quiet_hours",
          evaluatedAtMs: startMs,
          policyDecision,
          delivered: false,
          expiredLoopsCount,
        };
      }
      // `self_activity` (e.g. browsing/listening on Bilibili) may still run quietly outside quiet_hours
      // with `canPostProactive: false` so she can have her own life without bothering the user.
      if (dueSelfSchedule.kind !== "self_activity") {
        if (!readOnly) {
          // A full-day cap has no explicit nextAllowedAtMs; avoid a five-second busy loop.
          const next = policyDecision.nextAllowedAtMs ?? getLocalTimeParts(startMs, policy.timeZone).dayEndMs;
          store.postponeSelfSchedule(
            dueSelfSchedule.id,
            Math.max(startMs + 60_000, next + 60_000),
            startMs,
          );
        }
        return {
          skipped: true,
          reason: `self_schedule_deferred:${policyDecision.reason}`,
          evaluatedAtMs: startMs,
          policyDecision,
          delivered: false,
          expiredLoopsCount,
        };
      }
    } else {
      return {
        skipped: true,
        reason: policyDecision.reason,
        evaluatedAtMs: startMs,
        policyDecision,
        delivered: false,
        expiredLoopsCount,
      };
    }
  }

  const socialCtx = getCognitiveSocialContext?.() ?? {};
  const isNightlightCheckin =
    !dueSelfSchedule &&
    policy.mode !== "advisory" &&
    (policyDecision.reason === "allowed_graceful_decay_checkin" ||
      policyDecision.reason === "allowed_nightlight_checkin");

  const outcome = await runIdleWakeupInActorSession({
    nowMs: startMs,
    localTimeText: timeParts.localTimeText,
    dayOfWeek: timeParts.dayOfWeek,
    targetWorld: targetRoute.world,
    targetChannelId: targetRoute.channelId,
    targetScope: targetRoute.scope,
    hoursSinceLastUserMessage,
    canPostProactive: policyDecision.allow,
    policyReason: policyDecision.reason,
    dueSelfSchedule,
    upcomingSelfSchedules,
    sentTodayCount: initialStats.personaSentTodayCount,
    unansweredSinceUserCount: initialStats.targetUnansweredStreak,
    isNightlightCheckin,
    dueOpenLoops,
    upcomingOpenLoops,
    softThreads: socialCtx.softThreads,
    commonGround: socialCtx.commonGround,
    preview,
  }).catch((err): IdleWakeupActorSessionOutcome => ({
    acted: false,
    postedProactive: false,
    error: err instanceof Error ? err.message : String(err),
  }));

  if (isDisposed()) {
    return {
      skipped: true,
      reason: "disposed_after_actor_wakeup",
      evaluatedAtMs: now(),
      policyDecision,
      delivered: Boolean(outcome.postedProactive),
      expiredLoopsCount,
    };
  }

  const finishedAtMs = now();
  const delivered = Boolean(outcome.postedProactive);
  const resultIntent: ProactiveIntent = {
    ...probeIntent,
    kind: delivered ? "proactive_message" : "noop",
    message: outcome.messagePreview || "",
    diaryNote: outcome.summary || dueSelfSchedule?.note || "",
    ...(typeof outcome.nextCheckMinutes === "number"
      ? { nextCheckMinutes: outcome.nextCheckMinutes }
      : {}),
    reason: outcome.error
      ? `actor_wakeup_error:${outcome.error}`
      : delivered
        ? dueSelfSchedule
          ? `self_schedule_posted:${dueSelfSchedule.kind}`
          : "ambient_check_posted"
        : outcome.acted
          ? "actor_session_quiet_activity"
          : "actor_session_idle_noop",
  };

  let journalEntry: DreamJournalEntry | undefined;
  let firedSelfScheduleId: string | undefined;
  if (!readOnly) {
    if (dueSelfSchedule && isCommitment && !delivered) {
      store.reviewMissedCommitment(dueSelfSchedule.id, finishedAtMs);
    } else if (dueSelfSchedule && store.markSelfScheduleFired(dueSelfSchedule.id, finishedAtMs)) {
      firedSelfScheduleId = dueSelfSchedule.id;
    }
    if (delivered) {
      const committed = store.commitProactiveDelivery({
        intentId: resultIntent.id,
        world: targetRoute.world,
        channelId: targetRoute.channelId,
        scope: targetRoute.scope,
        activityId,
        loopId: outcome.resolvedLoopId ?? dueOpenLoops[0]?.id ?? null,
        mood: "calm",
        title: dueSelfSchedule ? `自排期 · ${dueSelfSchedule.kind}` : "自主陪伴",
        messagePreview: outcome.messagePreview || outcome.summary || "(proactive message)",
        diaryNote:
          outcome.summary ||
          dueSelfSchedule?.note ||
          outcome.messagePreview ||
          "主动过来聊了一句。",
        adapterMessageId: outcome.adapterMessageId ?? null,
        nowMs: finishedAtMs,
      });
      journalEntry = committed.journalEntry;
    }
    recordLastTick({
      at: new Date(finishedAtMs).toISOString(),
      kind: resultIntent.kind,
      delivered,
      deliveryStatus: outcome.error ? "failed" : delivered ? "delivered" : "abstained",
      policyReason: policyDecision.reason,
    });
    try {
      store.appendActivityTick({
        evaluatedAtMs: finishedAtMs,
        activityId,
        intentKind: resultIntent.kind,
        intentReason: resultIntent.reason,
        policyAction: policyDecision.action,
        policyReason: policyDecision.reason,
        deliveryStatus: outcome.error ? "failed" : delivered ? "delivered" : "abstained",
        deliveryReason: outcome.error ?? null,
        title: dueSelfSchedule ? `self_schedule:${dueSelfSchedule.kind}` : "ambient_check",
        messagePreview: outcome.messagePreview || outcome.summary || dueSelfSchedule?.note || "",
      });
    } catch {
      // Non-fatal observability log failure
    }
  }

  return {
    skipped: false,
    evaluatedAtMs: finishedAtMs,
    intent: resultIntent,
    policyDecision,
    deliveryOutcome: outcome.error
      ? { status: "failed", reason: outcome.error }
      : delivered
        ? { status: "delivered", adapterMessageId: outcome.adapterMessageId ?? undefined }
        : { status: "abstained", reason: resultIntent.reason },
    delivered,
    journalEntry,
    expiredLoopsCount,
    ...(firedSelfScheduleId ? { firedSelfScheduleId } : {}),
  };
}
