/**
 * @prism-shadow/ema - Autonomous Activity Registry, Built-in Open-Loop Activity & Scheduler
 *
 * Hardening guarantees:
 * - Scheduler binds a single immutable target route `{ world, channelId, scope }`; any intent
 *   mismatched on route or referencing a missing/cross-scope loop is strictly DROPPED (never
 *   downgraded into target diary!).
 * - Re-evaluates `evaluateQuietPolicy` with fresh clock & fresh inbound sequence RIGHT BEFORE
 *   outbound delivery, and commits delivery + loop + journal in ONE SQLite transaction only upon
 *   explicit adapter ACK (`status: "delivered"`).
 * - `previewTick` / `dryRun` is 100% side-effect-free (no DB expiry, no counter/tick mutation,
 *   no journal writes, no deliveries).
 * - `dispose()` waits for any in-flight tick to finish cleanly before closing SQLite.
 */

import { emptyMetrics } from "../cognition/llm-client.js";
import type { CommonGroundMap } from "../cognition/types.js";
import {
  runSingleActorIdleWakeupTick,
  type IdleWakeupActorSessionInput,
  type IdleWakeupActorSessionOutcome,
} from "./actor-wakeup-runner.js";
import { EmaActivityRegistry } from "./open-loop-activity.js";
import {
  evaluateQuietPolicy,
  getLocalTimeParts,
  isMinuteInQuietHours,
  validateQuietPolicyConfig,
} from "./quiet-policy.js";
import { validateProactiveOutboundMessage } from "./net-guard.js";
import { EmaActivityStore, type RouteKey } from "./store.js";
import type {
  AmbientSenseSnapshot,
  DeliverIntentOutcome,
  DreamJournalEntry,
  ProactiveIntent,
  QuietPolicyConfig,
  QuietPolicyDecision,
  SelfScheduleKind,
} from "./types.js";
import {
  computeNextOrganicWakeDelayMs,
  resolveEffectiveWakeBand,
  type OrganicWakePlan,
} from "./wake-planner.js";
import type {
  ActivitySchedulerOptions,
  ActivitySchedulerStatus,
  ActivityTickResult,
} from "./scheduler-types.js";

export {
  EmaActivityRegistry,
  OpenLoopAmbientActivity,
  type OpenLoopAmbientActivityOptions,
} from "./open-loop-activity.js";
export {
  computeNextOrganicWakeDelayMs,
  resolveEffectiveWakeBand,
  type OrganicWakePlan,
  type ResolvedWakeBand,
} from "./wake-planner.js";
export type {
  IdleWakeupActorSessionInput,
  IdleWakeupActorSessionOutcome,
} from "./actor-wakeup-runner.js";
export type {
  ActivitySchedulerOptions,
  ActivitySchedulerStatus,
  ActivityTickResult,
} from "./scheduler-types.js";

export class EmaActivityScheduler {
  public readonly store: EmaActivityStore;
  public readonly registry: EmaActivityRegistry;
  public readonly policy: QuietPolicyConfig;

  private readonly allowInterimWakes: boolean;
  private readonly minWakeMinutes: number;
  private readonly maxWakeMinutes: number;
  private readonly pinnedRoute?: RouteKey;
  private readonly pinnedLabel?: string;
  private readonly allowRouteDrift: boolean;
  private readonly getScopedMemoryExcerpt?: (scope: string) => string;
  private readonly getCognitiveSocialContext?: () => {
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
  };
  private readonly deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  private readonly runIdleWakeupInActorSession?: (
    input: IdleWakeupActorSessionInput,
  ) => Promise<IdleWakeupActorSessionOutcome>;
  private readonly now: () => number;
  private readonly random?: () => number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private nextWakeAtMs: number | null = null;
  private nextWakeReason: OrganicWakePlan["reason"] | null = null;
  private running = false;
  private activeWakeupKind: SelfScheduleKind | "ambient" | null = null;
  private inFlightPromise: Promise<ActivityTickResult> | null = null;
  private disposed = false;
  private tickCount = 0;
  private lastTick: ActivitySchedulerStatus["lastTick"] = null;

  constructor(options: ActivitySchedulerOptions) {
    this.allowInterimWakes = options.allowInterimWakes === true;
    this.store = options.store;
    this.registry = options.registry;
    this.policy = validateQuietPolicyConfig(options.policy);
    const wakeBand = resolveEffectiveWakeBand({
      minWakeMinutes: options.minWakeMinutes,
      maxWakeMinutes: options.maxWakeMinutes,
      heartbeatIntervalMinutes:
        typeof options.heartbeatIntervalMs === "number" &&
        Number.isFinite(options.heartbeatIntervalMs) &&
        options.heartbeatIntervalMs > 0
          ? Math.round(options.heartbeatIntervalMs / 60_000)
          : undefined,
    });
    this.minWakeMinutes = wakeBand.minWakeMinutes;
    this.maxWakeMinutes = wakeBand.maxWakeMinutes;
    this.pinnedRoute = options.pinnedRoute
      ? {
          world: options.pinnedRoute.world.trim(),
          channelId: options.pinnedRoute.channelId.trim(),
          scope: options.pinnedRoute.scope.trim(),
        }
      : undefined;
    this.pinnedLabel = options.pinnedLabel?.trim() || undefined;
    this.allowRouteDrift = this.pinnedRoute ? false : (options.allowRouteDrift ?? true);
    this.getScopedMemoryExcerpt = options.getScopedMemoryExcerpt;
    this.getCognitiveSocialContext = options.getCognitiveSocialContext;
    this.deliverIntent = options.deliverIntent;
    this.runIdleWakeupInActorSession = options.runIdleWakeupInActorSession;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random;
  }

  private scheduleNextOrganicWake(
    suggestedDelayMinutes?: number | null,
    isInitialStart = false,
  ): void {
    if (this.disposed || !this.started) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const nowMs = this.now();
    const nextSelfSchedule = this.store.getNextPendingSelfSchedule(this.pinnedRoute);
    let earliestDueAtMs: number | null = null;
    if (this.pinnedRoute) {
      const upcoming = this.store.listUpcomingOpenLoops({
        ...this.pinnedRoute,
        dueAfterMs: nowMs,
        limit: 1,
      });
      if (upcoming[0]?.dueAtMs) {
        earliestDueAtMs = upcoming[0].dueAtMs;
      }
    }

    const startupHints = isInitialStart
      ? this.store.getStartupPacingHints(this.pinnedRoute)
      : undefined;

    const plan = computeNextOrganicWakeDelayMs({
      nowMs,
      allowInterimWakes: this.allowInterimWakes,
      policy: this.policy,
      minWakeMinutes: this.minWakeMinutes,
      maxWakeMinutes: this.maxWakeMinutes,
      earliestSelfScheduleAtMs: nextSelfSchedule?.fireAtMs ?? null,
      earliestSelfScheduleIsCommitment: nextSelfSchedule?.kind === "commitment",
      earliestOpenLoopDueAtMs: earliestDueAtMs,
      suggestedDelayMinutes,
      ...(startupHints
        ? {
            startupContext: {
              isInitialStart: true,
              totalProactiveDeliveries: startupHints.totalProactiveDeliveries,
              lastTickAtMs: startupHints.lastTickAtMs,
              lastInboundAtMs: startupHints.lastInboundAtMs,
            },
          }
        : {}),
      random: this.random,
    });
    this.nextWakeAtMs = plan.wakeAtMs;
    this.nextWakeReason = plan.reason;

    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextWakeAtMs = null;
      this.nextWakeReason = null;
      void this.runTick()
        .then((res) => {
          this.scheduleNextOrganicWake(res.intent?.nextCheckMinutes ?? null, false);
        })
        .catch((err) => {
          console.error("[EMA ActivityScheduler] Organic wake error:", err);
          this.scheduleNextOrganicWake(null, false);
        });
    }, plan.delayMs);
    this.timer.unref?.();
  }

  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.scheduleNextOrganicWake(null, true);
  }

  /**
   * Dynamically pulls the active wake timer forward whenever D_0 extracts a new due/upcoming
   * `open_loop` (e.g. a 5-minute promise) whose `dueAtMs` is earlier than the current scheduled wake.
   */
  rescheduleIfEarlierOpenLoop(): boolean {
    if (this.disposed || !this.started || !this.pinnedRoute) return false;
    const nowMs = this.now();
    const dueNow = this.store.listDueOpenLoops({
      ...this.pinnedRoute,
      dueBeforeMs: nowMs,
      limit: 1,
    });
    const upcoming = this.store.listUpcomingOpenLoops({
      ...this.pinnedRoute,
      dueAfterMs: nowMs,
      limit: 1,
    });
    const targetDueAtMs = dueNow[0]
      ? nowMs + 45_000
      : typeof upcoming[0]?.dueAtMs === "number"
        ? upcoming[0].dueAtMs
        : null;
    if (targetDueAtMs === null) return false;
    if (this.nextWakeAtMs !== null && targetDueAtMs >= this.nextWakeAtMs - 30_000) {
      return false;
    }

    const { minuteOfDay } = getLocalTimeParts(targetDueAtMs, this.policy.timeZone);
    const inQuiet = isMinuteInQuietHours(
      minuteOfDay,
      this.policy.quietHoursStartMinute,
      this.policy.quietHoursEndMinute,
    );
    const stats = this.store.getDeliveryStats(nowMs - 86_400_000, nowMs + 86_400_000, this.pinnedRoute);
    const withinGrace =
      stats.targetLastInboundAtMs !== null &&
      targetDueAtMs >= stats.targetLastInboundAtMs &&
      targetDueAtMs - stats.targetLastInboundAtMs <= this.policy.recentUserGraceMinutes * 60_000;

    // Allow waking right after a user just chatted (within grace) even near quiet hours, so explicit promises aren't stranded until morning!
    if (inQuiet && !withinGrace) {
      return false;
    }

    // Cap at ~23.1 days to prevent 32-bit signed setTimeout overflow (~24.85 days -> 1ms immediate fire).
    const delayMs = Math.min(2_000_000_000, Math.max(30_000, targetDueAtMs - nowMs + 2_000));
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextWakeAtMs = nowMs + delayMs;
    this.nextWakeReason = "open_loop_due";
    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextWakeAtMs = null;
      this.nextWakeReason = null;
      void this.runTick()
        .then((res) => {
          this.scheduleNextOrganicWake(res.intent?.nextCheckMinutes ?? null, false);
        })
        .catch((err) => {
          console.error("[EMA ActivityScheduler] Open-loop wakeup error:", err);
          this.scheduleNextOrganicWake(null, false);
        });
    }, delayMs);
    this.timer.unref?.();
    return true;
  }

  /**
   * Recomputes the active wakeup timer whenever companion self-schedules are added, cancelled,
   * or superseded so the next wake always matches the earliest valid self-schedule or safety net.
   */
  rescheduleForSelfSchedules(): void {
    if (this.disposed || !this.started) return;
    this.scheduleNextOrganicWake(null, false);
  }

  recordUserInbound(input: RouteKey & { nowMs?: number }): void {
    if (this.disposed) return;
    this.store.recordUserInbound({ ...input, nowMs: input.nowMs ?? this.now() });
    if (this.started && this.nextWakeReason === "self_schedule_due") {
      this.scheduleNextOrganicWake(null, false);
    }
  }

  /**
   * Executes one activity tick:
   * - `dryRun: true` (default for manual inspection): 100% local read-only planning (zero network
   *   fetches, zero LLM calls, zero DB writes, zero delivery, zero timer mutation).
   * - `preview: true`: runs activity evaluation (e.g. feeds/LLM) read-only without DB writes or delivery.
   * - Default (`dryRun: false, preview: false`): real autonomous tick with full guards & delivery.
   */
  runTick(options?: {
    dryRun?: boolean;
    preview?: boolean;
    targetRoute?: RouteKey;
  }): Promise<ActivityTickResult> {
    const startMs = this.now();
    if (this.disposed) {
      return Promise.resolve({
        skipped: true,
        reason: "disposed",
        evaluatedAtMs: startMs,
        delivered: false,
        expiredLoopsCount: 0,
      });
    }
    if (this.running) {
      return Promise.resolve({
        skipped: true,
        reason: "already_running",
        evaluatedAtMs: startMs,
        delivered: false,
        expiredLoopsCount: 0,
      });
    }

    const promise = this.executeTick(options);
    this.inFlightPromise = promise;
    return promise.finally(() => {
      if (this.inFlightPromise === promise) {
        this.inFlightPromise = null;
      }
    });
  }

  private async executeTick(options?: {
    dryRun?: boolean;
    preview?: boolean;
    targetRoute?: RouteKey;
  }): Promise<ActivityTickResult> {
    const preview = options?.preview === true;
    const dryRun = options?.dryRun === true && !preview;
    const readOnly = dryRun || preview;
    const startMs = this.now();
    this.running = true;

    try {
      // P0-6: Enforce pinned route BEFORE any DB read, memory read, activity evaluation, or write!
      if (this.pinnedRoute && options?.targetRoute) {
        const reqRoute = options.targetRoute;
        if (
          reqRoute.world.trim() !== this.pinnedRoute.world ||
          reqRoute.channelId.trim() !== this.pinnedRoute.channelId ||
          reqRoute.scope.trim() !== this.pinnedRoute.scope
        ) {
          return {
            skipped: true,
            reason: `target_route_does_not_match_pinned_route:${reqRoute.world}/${reqRoute.channelId}/${reqRoute.scope}`,
            evaluatedAtMs: startMs,
            delivered: false,
            expiredLoopsCount: 0,
          };
        }
      }

      // Read-only ticks (`dryRun` / `preview`) MUST NOT mutate DB (`expireStaleOpenLoops`, counters, journal, deliveries).
      const expiredLoopsCount = readOnly ? 0 : this.store.expireStaleOpenLoops(startMs);
      if (!readOnly) {
        this.store.expireStaleSelfSchedules(startMs);
      }
      const timeParts = getLocalTimeParts(startMs, this.policy.timeZone);
      const configuredRoute = this.pinnedRoute || options?.targetRoute;
      const initialStats = this.store.getDeliveryStats(
        timeParts.dayStartMs,
        timeParts.dayEndMs,
        configuredRoute,
      );

      const targetRoute =
        configuredRoute || (this.allowRouteDrift ? initialStats.lastActiveRoute : null);
      if (!targetRoute || !targetRoute.channelId || !targetRoute.scope || !targetRoute.world) {
        return {
          skipped: true,
          reason: this.allowRouteDrift ? "no_active_target_route" : "no_pinned_target_route",
          evaluatedAtMs: startMs,
          delivered: false,
          expiredLoopsCount,
        };
      }

      const capturedInboundSeq = initialStats.targetInboundSeq;
      const activities = this.registry.list();
      if (!this.runIdleWakeupInActorSession && activities.length === 0) {
        return {
          skipped: true,
          reason: "no_registered_activities",
          evaluatedAtMs: startMs,
          delivered: false,
          expiredLoopsCount,
        };
      }

      // Separate due vs upcoming queries so old undated loops never crowd out genuinely due hooks.
      const dueOpenLoops = this.store.listDueOpenLoops({
        ...targetRoute,
        dueBeforeMs: startMs,
        limit: 10,
      });
      const upcomingOpenLoops = this.store.listUpcomingOpenLoops({
        ...targetRoute,
        dueAfterMs: startMs,
        limit: 10,
      });

      const hoursSinceLastUserMessage =
        initialStats.targetLastInboundAtMs !== null && startMs >= initialStats.targetLastInboundAtMs
          ? (startMs - initialStats.targetLastInboundAtMs) / 3600_000
          : null;

      // Single-Actor Execution Path: inject `<Event type="self_schedule">` or `<Event type="ambient_check">`
      // directly into the companion's ONE persistent `actor.session`.
      if (this.runIdleWakeupInActorSession) {
        const dueSelfSchedules = this.store.listDueSelfSchedules(targetRoute, startMs, 3);
        const dueSelfSchedule = dueSelfSchedules[0] ?? null;
        this.activeWakeupKind = dueSelfSchedule ? dueSelfSchedule.kind : "ambient";
        const upcomingSelfSchedules = this.store
          .listSelfSchedules({
            ...targetRoute,
            statuses: ["pending"],
            limit: 6,
          })
          .filter((s) => s.id !== dueSelfSchedule?.id);
        return await runSingleActorIdleWakeupTick({
          startMs,
          dryRun,
          preview,
          readOnly,
          expiredLoopsCount,
          targetRoute,
          timeParts,
          initialStats,
          dueSelfSchedule,
          upcomingSelfSchedules,
          dueOpenLoops,
          upcomingOpenLoops,
          hoursSinceLastUserMessage,
          policy: this.policy,
          store: this.store,
          getCognitiveSocialContext: this.getCognitiveSocialContext,
          runIdleWakeupInActorSession: this.runIdleWakeupInActorSession,
          isDisposed: () => this.disposed,
          now: this.now,
          random: this.random,
          recordLastTick: (tick) => {
            this.tickCount += 1;
            this.lastTick = tick;
          },
        });
      }

      // P0-5: Strict zero-side-effect dryRun — local read-only planning ONLY (zero fetches, zero LLM calls, zero writes).
      if (dryRun) {
        const probeIntent: ProactiveIntent = {
          id: `dryrun_${startMs}`,
          activityId: activities[0].id,
          kind: "proactive_message",
          scope: targetRoute.scope,
          world: targetRoute.world,
          channelId: targetRoute.channelId,
          ...(dueOpenLoops[0]
            ? { relatedLoopId: dueOpenLoops[0].id, relatedLoopScope: dueOpenLoops[0].scope }
            : {}),
          mood: "calm",
          title: "dry_run_plan",
          message: "dry_run_probe",
          diaryNote: "",
          reason: "dry_run_local_plan_only",
        };
        const policyDecision = evaluateQuietPolicy({
          intent: probeIntent,
          nowMs: startMs,
          sentTodayCount: initialStats.personaSentTodayCount,
          lastSentAtMs: initialStats.targetLastSentAtMs,
          consecutiveUnansweredCount: initialStats.targetUnansweredStreak,
          lastUserInboundAtMs: initialStats.targetLastInboundAtMs,
          policy: this.policy,
        });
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

      const recentJournalEntries = this.store.listJournalEntries({
        scope: targetRoute.scope,
        limit: 5,
      });

      const context: AmbientSenseSnapshot = {
        nowMs: startMs,
        nowIso: new Date(startMs).toISOString(),
        localTimeText: timeParts.localTimeText,
        dayOfWeek: timeParts.dayOfWeek,
        hoursSinceLastUserMessage,
        targetWorld: targetRoute.world,
        targetChannelId: targetRoute.channelId,
        targetScope: targetRoute.scope,
        dueOpenLoops,
        upcomingOpenLoops,
        recentJournalEntries,
        recentScopedMemoryExcerpt: (
          this.getScopedMemoryExcerpt?.(targetRoute.scope) || ""
        ).slice(0, 1200),
        dryRun: false,
        preview,
      };

      const orderedActivities = activities;

      let chosenIntent: ProactiveIntent | null = null;
      for (const act of orderedActivities) {
        if (this.disposed) {
          return {
            skipped: true,
            reason: "disposed_during_eval",
            evaluatedAtMs: this.now(),
            delivered: false,
            expiredLoopsCount,
          };
        }
        const evaluated = await act.evaluate(context);
        if (evaluated.intent.kind !== "noop") {
          chosenIntent = evaluated.intent;
          break;
        }
      }

      if (this.disposed) {
        return {
          skipped: true,
          reason: "disposed_after_eval",
          evaluatedAtMs: this.now(),
          delivered: false,
          expiredLoopsCount,
        };
      }

      if (!chosenIntent) {
        if (!readOnly) {
          this.tickCount += 1;
          this.lastTick = {
            at: new Date(this.now()).toISOString(),
            kind: "noop",
            delivered: false,
            policyReason: "noop",
          };
        }
        return {
          skipped: false,
          evaluatedAtMs: this.now(),
          delivered: false,
          expiredLoopsCount,
        };
      }

      // Strict route binding check: contributor MUST NOT redirect intent away from targetRoute or pinnedRoute.
      const routeMismatch =
        chosenIntent.world !== targetRoute.world ||
        chosenIntent.channelId !== targetRoute.channelId ||
        chosenIntent.scope !== targetRoute.scope ||
        (this.pinnedRoute
          ? chosenIntent.world !== this.pinnedRoute.world ||
            chosenIntent.channelId !== this.pinnedRoute.channelId ||
            chosenIntent.scope !== this.pinnedRoute.scope
          : false);
      if (routeMismatch) {
        const dropDecision: QuietPolicyDecision = {
          allow: false,
          action: "drop",
          reason: `route_binding_mismatch:${chosenIntent.world}/${chosenIntent.channelId}/${chosenIntent.scope}`,
        };
        if (!readOnly) {
          this.tickCount += 1;
          this.lastTick = {
            at: new Date(this.now()).toISOString(),
            kind: chosenIntent.kind,
            delivered: false,
            policyReason: dropDecision.reason,
          };
        }
        return {
          skipped: false,
          evaluatedAtMs: this.now(),
          intent: chosenIntent,
          policyDecision: dropDecision,
          delivered: false,
          expiredLoopsCount,
        };
      }

      // P0-4: Public delivery style guard — enforce concise single-line message & forbid ellipsis across ALL activities.
      if (chosenIntent.kind === "proactive_message") {
        const styleCheck = validateProactiveOutboundMessage(chosenIntent.message, {
          minVisibleChars: 2,
          maxVisibleChars: 60,
          forbidEllipsis: true,
        });
        if (!styleCheck.ok) {
          const fallbackDiary = (chosenIntent.diaryNote || "").trim();
          chosenIntent = fallbackDiary
            ? {
                ...chosenIntent,
                kind: "diary_only",
                message: "",
                reason: `style_guard_downgraded:${styleCheck.reason}`,
              }
            : {
                ...chosenIntent,
                kind: "noop",
                message: "",
                reason: `style_guard_rejected:${styleCheck.reason}`,
              };
        }
      }

      // Validate referenced Open Loop strictly against SQLite (existence, active status, exact route).
      if (chosenIntent.relatedLoopId) {
        const storedLoop = this.store.getOpenLoop(chosenIntent.relatedLoopId);
        if (
          !storedLoop ||
          (storedLoop.status !== "open" && storedLoop.status !== "followed_up") ||
          storedLoop.world !== targetRoute.world ||
          storedLoop.channelId !== targetRoute.channelId ||
          storedLoop.scope !== targetRoute.scope
        ) {
          const dropDecision: QuietPolicyDecision = {
            allow: false,
            action: "drop",
            reason: !storedLoop
              ? `unknown_loop_id:${chosenIntent.relatedLoopId}`
              : storedLoop.scope !== targetRoute.scope ||
                  storedLoop.channelId !== targetRoute.channelId ||
                  storedLoop.world !== targetRoute.world
                ? `scope_mismatch:${storedLoop.scope}->${targetRoute.scope}`
                : `inactive_loop:${storedLoop.status}`,
          };
          if (!readOnly) {
            this.tickCount += 1;
            this.lastTick = {
              at: new Date(this.now()).toISOString(),
              kind: chosenIntent.kind,
              delivered: false,
              policyReason: dropDecision.reason,
            };
          }
          return {
            skipped: false,
            evaluatedAtMs: this.now(),
            intent: chosenIntent,
            policyDecision: dropDecision,
            delivered: false,
            expiredLoopsCount,
          };
        }
        chosenIntent = { ...chosenIntent, relatedLoopScope: storedLoop.scope };
      }

      // Fresh re-evaluation RIGHT BEFORE outbound delivery with fresh clock & inbound sequence!
      const preSendNowMs = this.now();
      const freshTimeParts = getLocalTimeParts(preSendNowMs, this.policy.timeZone);
      const freshStats = this.store.getDeliveryStats(
        freshTimeParts.dayStartMs,
        freshTimeParts.dayEndMs,
        targetRoute,
      );

      // Abort proactive send if a new user inbound arrived on this route while evaluating.
      if (
        chosenIntent.kind === "proactive_message" &&
        freshStats.targetInboundSeq !== capturedInboundSeq
      ) {
        const busyDecision: QuietPolicyDecision = {
          allow: false,
          action: "drop",
          reason: "inbound_arrived_during_evaluation",
        };
        if (!readOnly) {
          this.tickCount += 1;
          this.lastTick = {
            at: new Date(preSendNowMs).toISOString(),
            kind: chosenIntent.kind,
            delivered: false,
            policyReason: busyDecision.reason,
          };
        }
        return {
          skipped: false,
          evaluatedAtMs: preSendNowMs,
          intent: chosenIntent,
          policyDecision: busyDecision,
          delivered: false,
          expiredLoopsCount,
        };
      }

      const decision = evaluateQuietPolicy({
        intent: chosenIntent,
        nowMs: preSendNowMs,
        sentTodayCount: freshStats.personaSentTodayCount,
        lastSentAtMs: freshStats.targetLastSentAtMs,
        consecutiveUnansweredCount: freshStats.targetUnansweredStreak,
        lastUserInboundAtMs: freshStats.targetLastInboundAtMs,
        policy: this.policy,
      });

      if (readOnly) {
        return {
          skipped: false,
          evaluatedAtMs: preSendNowMs,
          intent: chosenIntent,
          policyDecision: decision,
          delivered: false,
          expiredLoopsCount: 0,
        };
      }

      // Dropped by policy (e.g. scope violation): NEVER write to target diary.
      if (decision.action === "drop") {
        this.tickCount += 1;
        this.lastTick = {
          at: new Date(preSendNowMs).toISOString(),
          kind: chosenIntent.kind,
          delivered: false,
          policyReason: decision.reason,
        };
        return {
          skipped: false,
          evaluatedAtMs: preSendNowMs,
          intent: chosenIntent,
          policyDecision: decision,
          delivered: false,
          expiredLoopsCount,
        };
      }

      let delivered = false;
      let deliveryOutcome: DeliverIntentOutcome | undefined;
      let journalEntry: DreamJournalEntry | undefined;

      if (decision.allow && this.deliverIntent) {
        deliveryOutcome = await this.deliverIntent(chosenIntent).catch((err) => ({
          status: "failed" as const,
          reason: err instanceof Error ? err.message : String(err),
        }));

        if (this.disposed) {
          return {
            skipped: true,
            reason: "disposed_after_delivery",
            evaluatedAtMs: this.now(),
            intent: chosenIntent,
            policyDecision: decision,
            deliveryOutcome,
            delivered: deliveryOutcome.status === "delivered",
            expiredLoopsCount,
          };
        }

        if (deliveryOutcome.status === "delivered") {
          delivered = true;
          const committed = this.store.commitProactiveDelivery({
            intentId: chosenIntent.id,
            world: chosenIntent.world,
            channelId: chosenIntent.channelId,
            scope: chosenIntent.scope,
            activityId: chosenIntent.activityId,
            loopId: chosenIntent.relatedLoopId ?? null,
            mood: chosenIntent.mood,
            title: chosenIntent.title,
            messagePreview: chosenIntent.message,
            diaryNote: chosenIntent.diaryNote || chosenIntent.message,
            adapterMessageId: deliveryOutcome.adapterMessageId ?? null,
            nowMs: this.now(),
          });
          journalEntry = committed.journalEntry;
        }
        // Note: `skipped_busy`, `abstained`, or `failed` are NOT misclassified as `suppressed_proactive`!
      } else if (decision.action === "record_as_diary_only") {
        // Policy suppression OR explicit `diary_only` intent -> record silently in Dream Journal.
        journalEntry = this.store.appendJournalEntry({
          kind:
            chosenIntent.kind === "proactive_message"
              ? "suppressed_proactive"
              : "activity_diary",
          scope: chosenIntent.scope,
          mood: chosenIntent.mood,
          title: chosenIntent.title,
          content: chosenIntent.diaryNote || chosenIntent.message,
          relatedLoopId: chosenIntent.relatedLoopId ?? null,
          delivered: false,
          nowMs: preSendNowMs,
        });
      }

      const finishedAtMs = this.now();
      this.tickCount += 1;
      this.lastTick = {
        at: new Date(finishedAtMs).toISOString(),
        kind: chosenIntent.kind,
        delivered,
        ...(deliveryOutcome ? { deliveryStatus: deliveryOutcome.status } : {}),
        policyReason: decision.reason,
      };
      try {
        this.store.appendActivityTick({
          evaluatedAtMs: finishedAtMs,
          activityId: chosenIntent.activityId,
          intentKind: chosenIntent.kind,
          intentReason: chosenIntent.reason,
          policyAction: decision.action,
          policyReason: decision.reason,
          deliveryStatus: deliveryOutcome?.status ?? null,
          deliveryReason:
            deliveryOutcome && "reason" in deliveryOutcome && typeof deliveryOutcome.reason === "string"
              ? deliveryOutcome.reason
              : null,
          title: chosenIntent.title,
          messagePreview: chosenIntent.message || chosenIntent.diaryNote,
        });
      } catch {
        // Non-fatal observability log failure
      }

      return {
        skipped: false,
        evaluatedAtMs: finishedAtMs,
        intent: chosenIntent,
        policyDecision: decision,
        deliveryOutcome,
        delivered,
        journalEntry,
        expiredLoopsCount,
      };
    } finally {
      this.running = false;
      this.activeWakeupKind = null;
    }
  }

  /**
   * Evaluates the physical `QuietPolicy` brake for an outbound `--proactive` message on `route`.
   * Used by the World Hub HTTP boundary so even out-of-band or disobedient LLM `--proactive` posts
   * cannot violate quiet hours, daily caps, or cooldowns.
   */
  evaluateProactiveOutbound(
    route: RouteKey,
    nowMs = this.now(),
  ): {
    allow: boolean;
    reason: string;
    nextAllowedAtMs?: number;
    managedByActiveTick: boolean;
  } {
    const timeParts = getLocalTimeParts(nowMs, this.policy.timeZone);
    const stats = this.store.getDeliveryStats(timeParts.dayStartMs, timeParts.dayEndMs, route);
    const decision = evaluateQuietPolicy({
      intent: {
        id: `outbound_probe_${nowMs}`,
        activityId: "outbound-proactive-guard",
        kind: "proactive_message",
        scope: route.scope,
        world: route.world,
        channelId: route.channelId,
        ...(this.activeWakeupKind === "commitment" ? { commitment: true } : {}),
        mood: "calm",
        title: "outbound_proactive_guard",
        message: "",
        diaryNote: "",
        reason: "outbound_proactive_guard",
      },
      nowMs,
      sentTodayCount: stats.personaSentTodayCount,
      lastSentAtMs: stats.targetLastSentAtMs,
      consecutiveUnansweredCount: stats.targetUnansweredStreak,
      lastUserInboundAtMs: stats.targetLastInboundAtMs,
      policy: this.policy,
    });
    return {
      allow: decision.allow,
      reason: decision.reason,
      ...(decision.nextAllowedAtMs !== undefined
        ? { nextAllowedAtMs: decision.nextAllowedAtMs }
        : {}),
      managedByActiveTick: this.running,
    };
  }

  getStatus(): ActivitySchedulerStatus {
    const nowMs = this.now();
    const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, this.policy.timeZone);
    const stats = this.store.getDeliveryStats(dayStartMs, dayEndMs, this.pinnedRoute);
    const upcomingSelfSchedules = this.store.listSelfSchedules({
      ...(this.pinnedRoute ? this.pinnedRoute : {}),
      statuses: ["pending"],
      limit: 8,
    });
    return {
      running: this.running,
      timerActive: Boolean(this.timer),
      rhythmMode: this.runIdleWakeupInActorSession ? "self_schedule" : "organic",
      nextWakeAtMs: this.nextWakeAtMs,
      nextWakeReason: this.nextWakeReason,
      minWakeMinutes: this.minWakeMinutes,
      maxWakeMinutes: this.maxWakeMinutes,
      tickCount: this.tickCount,
      openLoopsCount: this.store.countOpenLoops(),
      pendingSelfSchedulesCount: this.store.countPendingSelfSchedules(this.pinnedRoute),
      upcomingSelfSchedules,
      journalCount: this.store.countJournalEntries(),
      personaSentTodayCount: stats.personaSentTodayCount,
      targetUnansweredStreak: stats.targetUnansweredStreak,
      targetLastInboundAtMs: stats.targetLastInboundAtMs,
      pinnedRoute: this.pinnedRoute
        ? { ...this.pinnedRoute, ...(this.pinnedLabel ? { label: this.pinnedLabel } : {}) }
        : null,
      allowRouteDrift: this.allowRouteDrift,
      lastActiveRoute: stats.lastActiveRoute,
      quietPolicy: this.policy,
      registeredActivities: this.runIdleWakeupInActorSession
        ? ["actor-session-idle-wakeup"]
        : this.registry.list().map((a) => a.id),
      lastTick: this.lastTick,
      recentTicks: this.store.listRecentActivityTicks(15),
    };
  }

  async disposeAsync(): Promise<void> {
    this.disposed = true;
    this.started = false;
    this.nextWakeAtMs = null;
    this.nextWakeReason = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlightPromise) {
      await this.inFlightPromise.catch(() => {});
    }
    this.store.dispose();
  }

  dispose(): void {
    this.disposed = true;
    this.started = false;
    this.nextWakeAtMs = null;
    this.nextWakeReason = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlightPromise) {
      void this.inFlightPromise
        .catch(() => {})
        .finally(() => {
          this.store.dispose();
        });
    } else {
      this.store.dispose();
    }
  }
}

export { emptyMetrics };
