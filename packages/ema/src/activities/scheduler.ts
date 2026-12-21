/** Schedule one actor. Only the World can confirm that a message went out. */
import {
  evaluateQuietPolicy,
  getLocalTimeParts,
  isMinuteInQuietHours,
  validateQuietPolicyConfig,
} from "./quiet-policy.js";
import { EmaActivityStore, type RouteKey } from "./store.js";
import type { DreamJournalEntry, QuietPolicyConfig } from "./types.js";
import {
  findNextQuietHoursExitMs,
  computeNextOrganicWakeDelayMs,
  resolveEffectiveWakeBand,
  type OrganicWakePlan,
} from "./wake-planner.js";
import type {
  IdleWakeupActorSessionOutcome,
  ActivitySchedulerOptions,
  ActivitySchedulerStatus,
  ActivityTickResult,
} from "./scheduler-types.js";

export {
  computeNextOrganicWakeDelayMs,
  resolveEffectiveWakeBand,
  type OrganicWakePlan,
  type ResolvedWakeBand,
} from "./wake-planner.js";
function sameRoute(a: RouteKey, b: RouteKey) {
  return a.world === b.world && a.channelId === b.channelId && a.scope === b.scope;
}

export class EmaActivityScheduler {
  public readonly store: EmaActivityStore;
  public readonly policy: QuietPolicyConfig;

  private readonly allowInterimWakes: boolean;
  private readonly minWakeMinutes: number;
  private readonly maxWakeMinutes: number;
  private readonly pinnedRoute?: RouteKey;
  private readonly pinnedLabel?: string;
  private readonly allowRouteDrift: boolean;
  private readonly getCognitiveSocialContext: ActivitySchedulerOptions["getCognitiveSocialContext"];
  private readonly runIdleWakeupInActorSession: ActivitySchedulerOptions["runIdleWakeupInActorSession"];
  private readonly now: () => number;
  private readonly random?: () => number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private nextWakeAtMs: number | null = null;
  private nextWakeReason: OrganicWakePlan["reason"] | null = null;
  private running = false;
  private wake?: { route: RouteKey; inboundSeq: number; commitment: boolean; canPost: boolean };
  private inFlightPromise: Promise<ActivityTickResult> | null = null;
  private disposed = false;
  private tickCount = 0;
  private lastTick: ActivitySchedulerStatus["lastTick"] = null;

  constructor(options: ActivitySchedulerOptions) {
    this.allowInterimWakes = options.allowInterimWakes === true;
    this.store = options.store;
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
    this.getCognitiveSocialContext = options.getCognitiveSocialContext;
    this.runIdleWakeupInActorSession = options.runIdleWakeupInActorSession;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random;
  }

  private scheduleNextOrganicWake(
    suggestedDelayMinutes?: number | null,
    isInitialStart = false,
  ): void {
    if (this.disposed || !this.started) return;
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
    this.arm(plan);
  }

  private arm(plan: Pick<OrganicWakePlan, "wakeAtMs" | "reason" | "delayMs">): void {
    if (this.timer) clearTimeout(this.timer);
    this.nextWakeAtMs = plan.wakeAtMs;
    this.nextWakeReason = plan.reason;

    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextWakeAtMs = null;
      this.nextWakeReason = null;
      void this.runTick()
        .then((res) => {
          this.scheduleNextOrganicWake(res.nextCheckMinutes ?? null, false);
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
    this.arm({ wakeAtMs: nowMs + delayMs, reason: "open_loop_due", delayMs });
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

  routeFor(world: string, channelId: string): RouteKey {
    const pin = this.pinnedRoute;
    const scope = pin && pin.world === world && pin.channelId === channelId ? pin.scope : channelId;
    return { world, channelId, scope };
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
   * - `preview: true`: ask the actor for a preview without committing a tick.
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

      const dueSelfSchedules = this.store.listDueSelfSchedules(targetRoute, startMs, 3);
      const dueSelfSchedule = dueSelfSchedules[0] ?? null;
      const upcomingSelfSchedules = this.store
        .listSelfSchedules({
          ...targetRoute,
          statuses: ["pending"],
          limit: 6,
        })
        .filter((s) => s.id !== dueSelfSchedule?.id);

      const { store, policy, random, now } = this;
      const isCommitment = dueSelfSchedule?.kind === "commitment";
      const activityId = dueSelfSchedule
        ? `self-schedule:${dueSelfSchedule.kind}`
        : "ambient-safety-net";

      const policyDecision = evaluateQuietPolicy({
        scope: targetRoute.scope,
        commitment: isCommitment,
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
          policyDecision,
          delivered: false,
          expiredLoopsCount: 0,
        };
      }

      if (!preview && !policyDecision.allow) {
        let reason = policyDecision.reason;
        if (dueSelfSchedule && reason === "quiet_hours") {
          const exit = findNextQuietHoursExitMs(startMs, policy);
          const unit = Math.max(0, Math.min(0.999999, (random ?? Math.random)()));
          const next = exit === null ? startMs + 6 * 3600_000 : exit + (15 + Math.round(unit * 75)) * 60_000;
          store.postponeSelfSchedule(dueSelfSchedule.id, next, startMs);
          reason = "self_schedule_postponed_quiet_hours";
        } else if (dueSelfSchedule && dueSelfSchedule.kind !== "self_activity") {
          const next = policyDecision.nextAllowedAtMs ?? timeParts.dayEndMs;
          store.postponeSelfSchedule(dueSelfSchedule.id, Math.max(startMs, next) + 60_000, startMs);
          reason = `self_schedule_deferred:${reason}`;
        }
        // A private activity can continue without sending, except during quiet hours.
        if (dueSelfSchedule?.kind !== "self_activity" || policyDecision.reason === "quiet_hours") {
          return { skipped: true, reason, evaluatedAtMs: startMs, policyDecision, delivered: false, expiredLoopsCount };
        }
      }

      const canPostProactive = !preview && policyDecision.allow;
      this.wake = { route: targetRoute, inboundSeq: initialStats.targetInboundSeq, commitment: isCommitment, canPost: canPostProactive };
      const socialCtx = this.getCognitiveSocialContext?.() ?? {};
      const isNightlightCheckin =
        !dueSelfSchedule &&
        policy.mode !== "advisory" &&
        (policyDecision.reason === "allowed_graceful_decay_checkin" ||
          policyDecision.reason === "allowed_nightlight_checkin");

      const outcome = await this.runIdleWakeupInActorSession({
        nowMs: startMs,
        localTimeText: timeParts.localTimeText,
        dayOfWeek: timeParts.dayOfWeek,
        targetWorld: targetRoute.world,
        targetChannelId: targetRoute.channelId,
        targetScope: targetRoute.scope,
        hoursSinceLastUserMessage,
        canPostProactive,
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
        error: err instanceof Error ? err.message : String(err),
      }));

      // disposeAsync waits for this tick. A receipt arriving during shutdown still counts.
      const delivered = canPostProactive && !!outcome.adapterMessageId?.trim();
      if (this.disposed && !delivered) {
        return { skipped: true, reason: "disposed_after_actor_wakeup", evaluatedAtMs: now(),
          policyDecision, delivered, expiredLoopsCount };
      }

      const finishedAtMs = now();
      const deliveryStatus = delivered ? "delivered" : outcome.error ? "failed" : "abstained";
      const kind = delivered ? "proactive_message" : "noop";
      const reason = delivered
        ? dueSelfSchedule ? `self_schedule_posted:${dueSelfSchedule.kind}` : "ambient_check_posted"
        : outcome.error ? `actor_wakeup_error:${outcome.error}`
        : outcome.acted ? "actor_session_quiet_activity" : "actor_session_idle_noop";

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
            intentId: dueSelfSchedule ? `wakeup_${dueSelfSchedule.id}_${startMs}` : `wakeup_${startMs}`,
            world: targetRoute.world,
            channelId: targetRoute.channelId,
            scope: targetRoute.scope,
            activityId,
            loopId: outcome.resolvedLoopId,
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
        this.tickCount += 1;
        this.lastTick = {
          at: new Date(finishedAtMs).toISOString(),
          kind,
          delivered,
          deliveryStatus,
          policyReason: policyDecision.reason,
        };
        try {
          store.appendActivityTick({
            evaluatedAtMs: finishedAtMs,
            activityId,
            intentKind: kind,
            intentReason: reason,
            policyAction: policyDecision.action,
            policyReason: policyDecision.reason,
            deliveryStatus,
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
        reason,
        policyDecision,
        deliveryStatus,
        nextCheckMinutes: outcome.nextCheckMinutes,
        delivered,
        journalEntry,
        expiredLoopsCount,
        ...(firedSelfScheduleId ? { firedSelfScheduleId } : {}),
      };
    } finally {
      this.running = false;
      this.wake = undefined;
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
    const wake = this.wake;
    if (wake) {
      const reason = !sameRoute(wake.route, route) ? "route_mismatch"
        : !wake.canPost ? "read_only_wakeup"
        : stats.targetInboundSeq !== wake.inboundSeq ? "inbound_arrived_during_evaluation" : null;
      if (reason) return { allow: false, reason, managedByActiveTick: false };
    }
    const decision = evaluateQuietPolicy({
      scope: route.scope,
      commitment: wake?.commitment,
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
      managedByActiveTick: !!wake,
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
      rhythmMode: "self_schedule",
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
    void this.disposeAsync();
  }
}
