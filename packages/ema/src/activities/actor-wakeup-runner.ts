/**
 * @prism-shadow/ema - Single-Actor Idle Wakeup Tick Execution
 *
 * Executes `<Event type="idle_wakeup">` directly inside the companion's ONE persistent
 * `actor.session` (specs/ARCHITECTURE.md G-1) with quiet-hours guard, multi-moment
 * selection, and atomic SQLite delivery commit.
 */

import type { CommonGroundMap } from "../cognition/types.js";
import { selectProactiveMoment } from "./proactive-moments.js";
import { evaluateQuietPolicy } from "./quiet-policy.js";
import type { EmaActivityStore, RouteKey } from "./store.js";
import type {
  DeliverIntentOutcome,
  DreamJournalEntry,
  OpenLoopRecord,
  ProactiveIntent,
  ProactiveMomentSelection,
  QuietPolicyConfig,
  QuietPolicyDecision,
} from "./types.js";

export interface IdleWakeupActorSessionInput {
  nowMs: number;
  localTimeText: string;
  dayOfWeek: string;
  targetWorld: string;
  targetChannelId: string;
  targetScope: string;
  hoursSinceLastUserMessage: number | null;
  canPostProactive: boolean;
  policyReason: string;
  dueOpenLoops: OpenLoopRecord[];
  upcomingOpenLoops: OpenLoopRecord[];
  /** Selected multi-moment companionship slot (Models 3/4/5/6). */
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
    dueOpenLoops,
    upcomingOpenLoops,
    hoursSinceLastUserMessage,
    policy,
    store,
    getCognitiveSocialContext,
    runIdleWakeupInActorSession,
    isDisposed,
    now,
    recordLastTick,
  } = params;

  const probeIntent: ProactiveIntent = {
    id: `wakeup_${startMs}`,
    activityId: "actor-session-idle-wakeup",
    kind: "proactive_message",
    scope: targetRoute.scope,
    world: targetRoute.world,
    channelId: targetRoute.channelId,
    ...(dueOpenLoops[0]
      ? { relatedLoopId: dueOpenLoops[0].id, relatedLoopScope: dueOpenLoops[0].scope }
      : {}),
    mood: "calm",
    title: "actor_session_idle_wakeup",
    message: "",
    diaryNote: "",
    reason: "actor_session_idle_wakeup",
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

  if (!preview && policyDecision.reason === "quiet_hours") {
    return {
      skipped: true,
      reason: "quiet_hours",
      evaluatedAtMs: startMs,
      policyDecision,
      delivered: false,
      expiredLoopsCount,
    };
  }

  const socialCtx = getCognitiveSocialContext?.() ?? {};
  const recentDeliveries = store.listRecentProactiveDeliveries(6, targetRoute);
  const selectedMoment = selectProactiveMoment({
    nowMs: startMs,
    timeZone: policy.timeZone,
    hoursSinceLastUserMessage,
    consecutiveUnansweredCount: initialStats.targetUnansweredStreak,
    policyReason: policyDecision.reason,
    dueOpenLoops,
    softThreads: socialCtx.softThreads,
    commonGround: socialCtx.commonGround,
    recentDeliveries,
  });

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
    dueOpenLoops,
    upcomingOpenLoops,
    moment: selectedMoment,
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
    diaryNote: outcome.summary || "",
    ...(typeof outcome.nextCheckMinutes === "number"
      ? { nextCheckMinutes: outcome.nextCheckMinutes }
      : {}),
    reason: outcome.error
      ? `actor_wakeup_error:${outcome.error}`
      : delivered
        ? "actor_session_posted_proactive"
        : outcome.acted
          ? "actor_session_browsed_quietly"
          : "actor_session_idle_noop",
  };

  let journalEntry: DreamJournalEntry | undefined;
  if (!readOnly) {
    if (delivered) {
      const committed = store.commitProactiveDelivery({
        intentId: resultIntent.id,
        world: targetRoute.world,
        channelId: targetRoute.channelId,
        scope: targetRoute.scope,
        activityId: "actor-session-idle-wakeup",
        loopId: outcome.resolvedLoopId ?? dueOpenLoops[0]?.id ?? null,
        momentKind: selectedMoment.kind,
        mood: "calm",
        title: `自主陪伴 · ${selectedMoment.kind}`,
        messagePreview: outcome.messagePreview || outcome.summary || "(proactive message)",
        diaryNote: outcome.summary || outcome.messagePreview || "在空闲唤醒时主动在群里聊了一句。",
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
        activityId: "actor-session-idle-wakeup",
        intentKind: resultIntent.kind,
        intentReason: resultIntent.reason,
        policyAction: policyDecision.action,
        policyReason: policyDecision.reason,
        deliveryStatus: outcome.error ? "failed" : delivered ? "delivered" : "abstained",
        deliveryReason: outcome.error ?? null,
        title: delivered ? "actor_session_proactive" : "actor_session_idle",
        messagePreview: outcome.messagePreview || outcome.summary || "",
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
  };
}
