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

import crypto from "node:crypto";
import {
  type LlmCallOptions,
  PenguinServerLLMClient,
  emptyMetrics,
} from "../cognition/llm-client.js";
import { extractJsonFromLlm } from "../cognition/persona-mutator.js";
import {
  evaluateQuietPolicy,
  getLocalTimeParts,
  validateQuietPolicyConfig,
} from "./quiet-policy.js";
import { EmaActivityStore, type RouteKey } from "./store.js";
import type {
  ActivityEvaluationResult,
  AmbientSenseSnapshot,
  DeliverIntentOutcome,
  DreamJournalEntry,
  EmaActivityContribution,
  ProactiveIntent,
  QuietPolicyConfig,
  QuietPolicyDecision,
} from "./types.js";

export class EmaActivityRegistry {
  private readonly items = new Map<string, EmaActivityContribution>();

  register(contribution: EmaActivityContribution): void {
    this.items.set(contribution.id, contribution);
  }

  unregister(id: string): boolean {
    return this.items.delete(id);
  }

  get(id: string): EmaActivityContribution | undefined {
    return this.items.get(id);
  }

  list(): EmaActivityContribution[] {
    return [...this.items.values()];
  }
}

export interface OpenLoopAmbientActivityOptions {
  client: PenguinServerLLMClient;
  targetCharacter: string;
  protagonistCharacter?: string;
  /** Neutral evaluator agent ID (default: "default_agent"). */
  evaluatorAgentId?: string;
  /** Cost-tiered fast model for periodic ambient evaluation (optional; uses agent default if omitted). */
  fastModel?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
}

/**
 * Built-in activity plugin: inspects due/upcoming Open Loops and strictly scoped ambient context,
 * choosing naturally between `proactive_message`, `diary_only`, or `noop`.
 */
export class OpenLoopAmbientActivity implements EmaActivityContribution {
  public readonly id = "builtin-open-loop-ambient";
  public readonly name = "Open-Loop & Ambient Daily Activity";
  public readonly description =
    "Follows up naturally on due Open Loops or writes quiet first-person diary entries.";

  private readonly client: PenguinServerLLMClient;
  private readonly targetCharacter: string;
  private readonly protagonistCharacter: string;
  private readonly evaluatorAgentId: string;
  private readonly fastModel?: OpenLoopAmbientActivityOptions["fastModel"];

  constructor(options: OpenLoopAmbientActivityOptions) {
    this.client = options.client;
    this.targetCharacter = options.targetCharacter || "Companion";
    this.protagonistCharacter = options.protagonistCharacter || "主人";
    this.evaluatorAgentId = options.evaluatorAgentId || "default_agent";
    this.fastModel = options.fastModel;
  }

  private callOpts(): LlmCallOptions {
    return {
      agentId: this.evaluatorAgentId,
      ...(this.fastModel?.provider && this.fastModel?.modelId
        ? { provider: this.fastModel.provider, modelId: this.fastModel.modelId }
        : {}),
      thinkingLevel: this.fastModel?.thinkingLevel ?? "low",
    };
  }

  async evaluate(context: AmbientSenseSnapshot): Promise<ActivityEvaluationResult> {
    const dueSummary =
      context.dueOpenLoops.length > 0
        ? context.dueOpenLoops
            .map((l) => `- [${l.id}] ${l.title}: ${l.summary} (已跟进 ${l.followUpCount} 次)`)
            .join("\n")
        : "（当前无已到期钩子）";

    const upcomingSummary =
      context.upcomingOpenLoops.length > 0
        ? context.upcomingOpenLoops
            .map((l) => `- [${l.id}] ${l.title}: ${l.summary}`)
            .join("\n")
        : "（无）";

    const recentDiary =
      context.recentJournalEntries.length > 0
        ? context.recentJournalEntries
            .slice(0, 3)
            .map((j) => `- [${j.kind} · ${j.mood}] ${j.title}: ${j.content.slice(0, 120)}`)
            .join("\n")
        : "（近期无手账）";

    const gapDesc =
      context.hoursSinceLastUserMessage !== null
        ? `${context.hoursSinceLastUserMessage.toFixed(1)} 小时`
        : "尚未记录";

    const prompt = [
      `[EMA_AMBIENT_ACTIVITY]`,
      `你是伴侣「${this.targetCharacter}」的内在自主活动心智（面向「${this.protagonistCharacter}」）。`,
      `当前本地时间：${context.localTimeText}（${context.dayOfWeek}），距离本频道上次互动：${gapDesc}，目标作用域：${context.targetScope}。`,
      ``,
      `【本作用域已到期的未闭合事件（Open Loops）】`,
      dueSummary,
      ``,
      `【本作用域即将到来/待跟进事件】`,
      upcomingSummary,
      ``,
      `【最近写过的日常手账（避免重复）】`,
      recentDiary,
      ``,
      `【本作用域近期记忆摘录】`,
      context.recentScopedMemoryExcerpt || "（暂无）",
      ``,
      `请自主判断此刻最自然、最不打扰又最有生命力的做法（三选一）：`,
      `1. "proactive_message"：仅当有明确已到期的 Open Loop 值得顺口关心，或距离上次互动已久且有自然话题时选择；严禁机械的「早安/吃了吗/在干嘛」套话，必须简短口语化（1~2 句）；若关联了上面的 Open Loop，必须原样填写对应 id；`,
      `2. "diary_only"：不打扰对方，以第一人称写一条 1~2 句的简短日常手账/小心情；`,
      `3. "noop"：刚才已经互动过或此刻无需额外动作。`,
      ``,
      `请严格输出纯 JSON：`,
      `{"kind":"proactive_message|diary_only|noop","relatedLoopId":"","mood":"warm|curious|sleepy|playful|calm","title":"10字以内标题","message":"若选proactive_message则写要发的1~2句自然口语，否则空串","diaryNote":"1~2句第一人称内心手账","reason":"简短决策原因"}`,
    ].join("\n");

    const res = await this.client.complete(prompt, this.callOpts());
    const id = `intent_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

    const noopIntent: ProactiveIntent = {
      id,
      activityId: this.id,
      kind: "noop",
      scope: context.targetScope,
      world: context.targetWorld,
      channelId: context.targetChannelId,
      mood: "calm",
      title: "",
      message: "",
      diaryNote: "",
      reason: "invalid_or_noop_response",
    };

    try {
      const parsed = extractJsonFromLlm<{
        kind?: unknown;
        relatedLoopId?: unknown;
        mood?: unknown;
        title?: unknown;
        message?: unknown;
        diaryNote?: unknown;
        reason?: unknown;
      }>(res.text);
      const kind = parsed?.kind;
      if (kind !== "proactive_message" && kind !== "diary_only" && kind !== "noop") {
        return { intent: noopIntent, metrics: res.metrics };
      }

      const rawLoopId =
        typeof parsed.relatedLoopId === "string" ? parsed.relatedLoopId.trim() : "";
      const message = typeof parsed.message === "string" ? parsed.message.trim() : "";
      const diaryNote = typeof parsed.diaryNote === "string" ? parsed.diaryNote.trim() : "";

      if (kind === "proactive_message" && !message) {
        return { intent: noopIntent, metrics: res.metrics };
      }
      if (kind === "diary_only" && !diaryNote) {
        return { intent: noopIntent, metrics: res.metrics };
      }

      // Preserve rawLoopId verbatim (never silently clear an invalid ID!) so scheduler can validate & reject.
      const matchedLoop = rawLoopId
        ? [...context.dueOpenLoops, ...context.upcomingOpenLoops].find((l) => l.id === rawLoopId)
        : undefined;

      return {
        intent: {
          id,
          activityId: this.id,
          kind,
          scope: context.targetScope,
          world: context.targetWorld,
          channelId: context.targetChannelId,
          ...(rawLoopId
            ? {
                relatedLoopId: rawLoopId,
                ...(matchedLoop ? { relatedLoopScope: matchedLoop.scope } : {}),
              }
            : {}),
          mood: typeof parsed.mood === "string" && parsed.mood.trim() ? parsed.mood.trim() : "calm",
          title:
            typeof parsed.title === "string" && parsed.title.trim()
              ? parsed.title.trim().slice(0, 60)
              : kind === "proactive_message"
                ? "顺口关心"
                : "日常手账",
          message,
          diaryNote: diaryNote || message,
          reason: typeof parsed.reason === "string" ? parsed.reason.trim() : "",
        },
        metrics: res.metrics,
      };
    } catch {
      return { intent: noopIntent, metrics: res.metrics };
    }
  }
}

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
}

export interface ActivitySchedulerOptions {
  store: EmaActivityStore;
  registry: EmaActivityRegistry;
  policy?: Partial<QuietPolicyConfig>;
  /**
   * Explicitly configured pinned delivery route (`{ world, channelId, scope }`).
   * When set, autonomous proactive ticks ALWAYS target this route and NEVER drift to other channels.
   */
  pinnedRoute?: RouteKey;
  /** Optional display label for `pinnedRoute` (e.g. group name). */
  pinnedLabel?: string;
  /**
   * Whether to fall back to `lastActiveRoute` when `pinnedRoute` is unset.
   * Defaults to `false` when `pinnedRoute` is set (and `true` otherwise for legacy/test callers unless explicitly disabled).
   */
  allowRouteDrift?: boolean;
  /** Heartbeat interval in ms (default: 45 minutes). */
  heartbeatIntervalMs?: number;
  /** Supplies a strictly scope-filtered recent memory excerpt (must NEVER return unscoped DM content). */
  getScopedMemoryExcerpt?: (scope: string) => string;
  /**
   * Controlled outbound dispatcher for an approved proactive intent on the bound route.
   * Must return an explicit `DeliverIntentOutcome` (only `{ status: "delivered" }` increments counters).
   */
  deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  /** Clock override for deterministic unit testing. */
  now?: () => number;
}

export interface ActivitySchedulerStatus {
  running: boolean;
  timerActive: boolean;
  tickCount: number;
  openLoopsCount: number;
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
}

export class EmaActivityScheduler {
  public readonly store: EmaActivityStore;
  public readonly registry: EmaActivityRegistry;
  public readonly policy: QuietPolicyConfig;

  private readonly heartbeatIntervalMs: number;
  private readonly pinnedRoute?: RouteKey;
  private readonly pinnedLabel?: string;
  private readonly allowRouteDrift: boolean;
  private readonly getScopedMemoryExcerpt?: (scope: string) => string;
  private readonly deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  private readonly now: () => number;

  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private inFlightPromise: Promise<ActivityTickResult> | null = null;
  private disposed = false;
  private tickCount = 0;
  private lastTick: ActivitySchedulerStatus["lastTick"] = null;

  constructor(options: ActivitySchedulerOptions) {
    this.store = options.store;
    this.registry = options.registry;
    this.policy = validateQuietPolicyConfig(options.policy);
    this.heartbeatIntervalMs = Math.max(60_000, options.heartbeatIntervalMs ?? 45 * 60_000);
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
    this.deliverIntent = options.deliverIntent;
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (this.disposed || this.timer) return;
    this.timer = setInterval(() => {
      this.runTick().catch((err) => {
        console.error("[EMA ActivityScheduler] Heartbeat error:", err);
      });
    }, this.heartbeatIntervalMs);
    this.timer.unref?.();
  }

  recordUserInbound(input: RouteKey & { nowMs?: number }): void {
    if (this.disposed) return;
    this.store.recordUserInbound({ ...input, nowMs: input.nowMs ?? this.now() });
  }

  /**
   * Executes one heartbeat tick (or strictly side-effect-free `dryRun: true` preview).
   */
  runTick(options?: {
    dryRun?: boolean;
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
    targetRoute?: RouteKey;
  }): Promise<ActivityTickResult> {
    const dryRun = options?.dryRun === true;
    const startMs = this.now();
    this.running = true;

    try {
      // Dry run MUST NOT mutate DB (`expireStaleOpenLoops`, `tickCount`, `lastTick`, journal, deliveries).
      const expiredLoopsCount = dryRun ? 0 : this.store.expireStaleOpenLoops(startMs);
      const timeParts = getLocalTimeParts(startMs, this.policy.timeZone);
      const configuredRoute = options?.targetRoute || this.pinnedRoute;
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
      if (activities.length === 0) {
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
      const recentJournalEntries = this.store.listJournalEntries({
        scope: targetRoute.scope,
        limit: 5,
      });

      const hoursSinceLastUserMessage =
        initialStats.targetLastInboundAtMs !== null && startMs >= initialStats.targetLastInboundAtMs
          ? (startMs - initialStats.targetLastInboundAtMs) / 3600_000
          : null;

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
      };

      let chosenIntent: ProactiveIntent | null = null;
      for (const act of activities) {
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
        if (!dryRun) {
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

      // Strict route binding check: contributor MUST NOT redirect intent to another world/channel/scope.
      if (
        chosenIntent.world !== targetRoute.world ||
        chosenIntent.channelId !== targetRoute.channelId ||
        chosenIntent.scope !== targetRoute.scope
      ) {
        const dropDecision: QuietPolicyDecision = {
          allow: false,
          action: "drop",
          reason: `route_binding_mismatch:${chosenIntent.world}/${chosenIntent.channelId}/${chosenIntent.scope}`,
        };
        if (!dryRun) {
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
          if (!dryRun) {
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
        if (!dryRun) {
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

      if (dryRun) {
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

      this.tickCount += 1;
      this.lastTick = {
        at: new Date(this.now()).toISOString(),
        kind: chosenIntent.kind,
        delivered,
        ...(deliveryOutcome ? { deliveryStatus: deliveryOutcome.status } : {}),
        policyReason: decision.reason,
      };

      return {
        skipped: false,
        evaluatedAtMs: this.now(),
        intent: chosenIntent,
        policyDecision: decision,
        deliveryOutcome,
        delivered,
        journalEntry,
        expiredLoopsCount,
      };
    } finally {
      this.running = false;
    }
  }

  getStatus(): ActivitySchedulerStatus {
    const nowMs = this.now();
    const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, this.policy.timeZone);
    const stats = this.store.getDeliveryStats(dayStartMs, dayEndMs, this.pinnedRoute);
    return {
      running: this.running,
      timerActive: Boolean(this.timer),
      tickCount: this.tickCount,
      openLoopsCount: this.store.countOpenLoops(),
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
      registeredActivities: this.registry.list().map((a) => a.id),
      lastTick: this.lastTick,
    };
  }

  async disposeAsync(): Promise<void> {
    this.disposed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlightPromise) {
      await this.inFlightPromise.catch(() => {});
    }
    this.store.dispose();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlightPromise) {
      void this.inFlightPromise.finally(() => {
        this.store.dispose();
      });
    } else {
      this.store.dispose();
    }
  }
}

export { emptyMetrics };
