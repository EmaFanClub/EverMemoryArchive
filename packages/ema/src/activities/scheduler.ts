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
import type { CommonGroundMap } from "../cognition/types.js";
import { selectProactiveMoment } from "./proactive-moments.js";
import {
  evaluateQuietPolicy,
  getLocalTimeParts,
  isMinuteInQuietHours,
  validateQuietPolicyConfig,
} from "./quiet-policy.js";
import { validateProactiveOutboundMessage } from "./net-guard.js";
import { EmaActivityStore, type RouteKey } from "./store.js";
import type {
  ActivityEvaluationResult,
  AmbientSenseSnapshot,
  DeliverIntentOutcome,
  DreamJournalEntry,
  EmaActivityContribution,
  OpenLoopRecord,
  ProactiveIntent,
  ProactiveMomentSelection,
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
      `请自主判断此刻最自然、像真实朋友一样的做法（三选一）：`,
      `1. "noop" 或 "diary_only"（默认首选）：真实的人大部分时候只是顺手看一眼静悄悄的群、继续做自己的事（看番/画画/发呆/喝奶茶）或写 1~2 句第一人称小手账，绝不为了“定时打卡”硬找话聊；一天发 0~1 条完全正常！`,
      `2. "proactive_message"（克制使用）：仅当上面有明确已到期的 Open Loop 值得顺口关心，或此刻你真心有一个具体、自然、不突兀的小念头/延续群里聊过的梗想随口说 1~2 句时才选；严禁「早安/吃了吗/在干嘛/好久没说话」这类机械套话；若关联了 Open Loop，必须原样填写对应 id。`,
      ``,
      `同时估算一个符合你当下生活节奏的 nextCheckMinutes（整数 60~240，表示你大概过多久会再随手瞄一眼群，比如工作日午后专心摸鱼可设 150~210，傍晚放松可设 70~130）。`,
      ``,
      `请严格输出纯 JSON：`,
      `{"kind":"proactive_message|diary_only|noop","relatedLoopId":"","mood":"warm|curious|sleepy|playful|calm","title":"10字以内标题","message":"若选proactive_message则写要发的1~2句自然口语，否则空串","diaryNote":"1~2句第一人称内心手账","nextCheckMinutes":120,"reason":"简短决策原因"}`,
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
        nextCheckMinutes?: unknown;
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
      const nextCheckMinutes =
        typeof parsed.nextCheckMinutes === "number" &&
        Number.isFinite(parsed.nextCheckMinutes) &&
        parsed.nextCheckMinutes >= 30 &&
        parsed.nextCheckMinutes <= 480
          ? Math.round(parsed.nextCheckMinutes)
          : undefined;

      if (kind === "proactive_message" && !message) {
        return { intent: { ...noopIntent, ...(nextCheckMinutes ? { nextCheckMinutes } : {}) }, metrics: res.metrics };
      }
      if (kind === "diary_only" && !diaryNote) {
        return { intent: { ...noopIntent, ...(nextCheckMinutes ? { nextCheckMinutes } : {}) }, metrics: res.metrics };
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
          ...(nextCheckMinutes ? { nextCheckMinutes } : {}),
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

export interface OrganicWakePlan {
  delayMs: number;
  wakeAtMs: number;
  reason:
    | "morning_wake"
    | "open_loop_due"
    | "self_paced"
    | "organic_rhythm"
    | "first_run_warmup"
    | "startup_catch_up";
}

const MAX_SAFE_TIMER_DELAY_MS = 2_000_000_000; // Well below Node 32-bit signed setTimeout limit

export interface ResolvedWakeBand {
  minWakeMinutes: number;
  maxWakeMinutes: number;
}

/**
 * Single shared wake-band policy resolver used by config, scheduler runtime, and status snapshots.
 * Priority: explicit `minWakeMinutes`/`maxWakeMinutes` > legacy `heartbeatIntervalMinutes` > defaults (60..210).
 */
export function resolveEffectiveWakeBand(input?: {
  minWakeMinutes?: number;
  maxWakeMinutes?: number;
  heartbeatIntervalMinutes?: number;
}): ResolvedWakeBand {
  const clampFiniteInt = (val: unknown, label: string): number | undefined => {
    if (val === undefined || val === null) return undefined;
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new Error(`[EMA ActivityScheduler] Invalid non-finite ${label}: ${String(val)}`);
    }
    return Math.max(15, Math.min(1440, Math.round(val)));
  };

  const explicitMin = clampFiniteInt(input?.minWakeMinutes, "minWakeMinutes");
  const explicitMax = clampFiniteInt(input?.maxWakeMinutes, "maxWakeMinutes");
  const legacyHeartbeat = clampFiniteInt(
    input?.heartbeatIntervalMinutes,
    "heartbeatIntervalMinutes",
  );

  if (explicitMin !== undefined && explicitMax !== undefined && explicitMax < explicitMin) {
    throw new Error(
      `[EMA ActivityScheduler] maxWakeMinutes (${explicitMax}) must be >= minWakeMinutes (${explicitMin}).`,
    );
  }

  let minWakeMinutes: number;
  let maxWakeMinutes: number;
  if (explicitMin !== undefined && explicitMax !== undefined) {
    minWakeMinutes = explicitMin;
    maxWakeMinutes = explicitMax;
  } else if (explicitMin !== undefined) {
    minWakeMinutes = explicitMin;
    maxWakeMinutes = Math.max(explicitMin, Math.min(1440, Math.max(210, Math.round(explicitMin * 2.5))));
  } else if (explicitMax !== undefined) {
    maxWakeMinutes = explicitMax;
    minWakeMinutes = Math.max(15, Math.min(explicitMax, Math.min(60, Math.round(explicitMax * 0.4))));
  } else if (legacyHeartbeat !== undefined) {
    minWakeMinutes = Math.max(15, Math.round(legacyHeartbeat * 0.8));
    maxWakeMinutes = Math.max(minWakeMinutes, Math.min(1440, Math.round(legacyHeartbeat * 2.5)));
  } else {
    minWakeMinutes = 60;
    maxWakeMinutes = 210;
  }

  return { minWakeMinutes, maxWakeMinutes };
}

/**
 * Finds the exact DST-safe UTC epoch (to 1-minute resolution) when local time exits quiet hours.
 * Returns `null` if quiet hours are disabled (`start === end`) or cover 24h without exit within 26h.
 */
function findNextQuietHoursExitMs(fromMs: number, policy: QuietPolicyConfig): number | null {
  if (policy.quietHoursStartMinute === policy.quietHoursEndMinute) {
    return null;
  }
  const inQuiet = (tsMs: number): boolean => {
    const parts = getLocalTimeParts(tsMs, policy.timeZone);
    return isMinuteInQuietHours(
      parts.minuteOfDay,
      policy.quietHoursStartMinute,
      policy.quietHoursEndMinute,
    );
  };
  if (!inQuiet(fromMs)) return fromMs;

  // Step forward in 30-minute chunks across up to 26 hours (handles DST spring-forward/fall-back cleanly)
  const STEP_MS = 5 * 60_000;
  const MAX_SCAN_MS = 26 * 3600_000;
  let lo = fromMs;
  let hi: number | null = null;
  for (let offset = STEP_MS; offset <= MAX_SCAN_MS; offset += STEP_MS) {
    const probe = fromMs + offset;
    if (!inQuiet(probe)) {
      hi = probe;
      break;
    }
    lo = probe;
  }
  if (hi === null) return null;

  // Binary search down to 1-minute precision
  while (hi - lo > 60_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (inQuiet(mid)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

export function findNextQuietHoursStartMs(fromMs: number, policy: QuietPolicyConfig): number | null {
  if (policy.quietHoursStartMinute === policy.quietHoursEndMinute) {
    return null;
  }
  const inQuiet = (tsMs: number): boolean => {
    const parts = getLocalTimeParts(tsMs, policy.timeZone);
    return isMinuteInQuietHours(
      parts.minuteOfDay,
      policy.quietHoursStartMinute,
      policy.quietHoursEndMinute,
    );
  };
  if (inQuiet(fromMs)) return fromMs;

  const STEP_MS = 5 * 60_000;
  const MAX_SCAN_MS = 26 * 3600_000;
  let lo = fromMs;
  let hi: number | null = null;
  for (let offset = STEP_MS; offset <= MAX_SCAN_MS; offset += STEP_MS) {
    const probe = fromMs + offset;
    if (inQuiet(probe)) {
      hi = probe;
      break;
    }
    lo = probe;
  }
  if (hi === null) return null;

  while (hi - lo > 60_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (!inQuiet(mid)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

/**
 * Computes an organic, non-metronome delay before the companion next glances at her pinned channel:
 * - Resolves finite `[minWakeMinutes, maxWakeMinutes]` via shared `resolveEffectiveWakeBand`.
 * - Samples an irregular circadian-weighted delay (or self-paced intersection jitter without pile-up).
 * - Honors due Open Loops when both due time and wake time fall outside quiet hours.
 * - Finally remaps ANY candidate wake timestamp landing inside quiet hours to the exact DST-safe
 *   local quiet-end + random 0..60 min morning wake jitter (default 07:30..08:30 = 08:00 ± 30m,
 *   re-verifying it stays outside quiet hours).
 */
export function computeNextOrganicWakeDelayMs(params: {
  nowMs: number;
  policy: QuietPolicyConfig;
  minWakeMinutes: number;
  maxWakeMinutes: number;
  earliestOpenLoopDueAtMs?: number | null;
  suggestedDelayMinutes?: number | null;
  startupContext?: {
    isInitialStart: boolean;
    totalProactiveDeliveries: number;
    lastTickAtMs: number | null;
    lastInboundAtMs: number | null;
  };
  random?: () => number;
}): OrganicWakePlan {
  if (!Number.isFinite(params.nowMs)) {
    throw new Error("[EMA ActivityScheduler] nowMs must be finite.");
  }
  const rand = () => {
    const v = params.random ? params.random() : Math.random();
    return Number.isFinite(v) ? Math.max(0, Math.min(0.999999, v)) : 0.5;
  };

  const { minWakeMinutes: minMin, maxWakeMinutes: maxMin } = resolveEffectiveWakeBand({
    minWakeMinutes: params.minWakeMinutes,
    maxWakeMinutes: params.maxWakeMinutes,
  });
  const timeParts = getLocalTimeParts(params.nowMs, params.policy.timeZone);
  const nowMinute = timeParts.minuteOfDay;

  const isTsInQuiet = (tsMs: number): boolean => {
    if (params.policy.quietHoursStartMinute === params.policy.quietHoursEndMinute) return false;
    const p = getLocalTimeParts(tsMs, params.policy.timeZone);
    return isMinuteInQuietHours(
      p.minuteOfDay,
      params.policy.quietHoursStartMinute,
      params.policy.quietHoursEndMinute,
    );
  };

  const mapOutOfQuietHours = (targetMs: number): OrganicWakePlan => {
    const exitMs = findNextQuietHoursExitMs(targetMs, params.policy);
    if (exitMs === null) {
      const fallbackDelay = Math.min(MAX_SAFE_TIMER_DELAY_MS, Math.max(60_000, maxMin * 60_000));
      return {
        delayMs: fallbackDelay,
        wakeAtMs: params.nowMs + fallbackDelay,
        reason: "morning_wake",
      };
    }
    const morningJitterMs = Math.round(rand() * 60) * 60_000;
    let wakeAtMs = exitMs + morningJitterMs;
    // If morning jitter pushed into a very narrow quiet window, fall back to exact exit + 1 min
    if (isTsInQuiet(wakeAtMs)) {
      wakeAtMs = exitMs + 60_000;
    }
    const delayMs = Math.min(MAX_SAFE_TIMER_DELAY_MS, Math.max(60_000, wakeAtMs - params.nowMs));
    return {
      delayMs,
      wakeAtMs: params.nowMs + delayMs,
      reason: "morning_wake",
    };
  };

  // 1. If already inside Quiet Hours, sleep cleanly until DST-safe quiet exit + morning jitter.
  if (isTsInQuiet(params.nowMs)) {
    return mapOutOfQuietHours(params.nowMs);
  }

  // 1b. Startup pacing: avoid forcing newly installed companions (or overdue restarts) to wait 2-3.5 hours.
  if (params.startupContext?.isInitialStart) {
    const { totalProactiveDeliveries, lastTickAtMs, lastInboundAtMs } = params.startupContext;
    const graceMs = Math.max(0, params.policy.recentUserGraceMinutes) * 60_000;
    const inboundRemainingGraceMs =
      typeof lastInboundAtMs === "number" && lastInboundAtMs <= params.nowMs
        ? Math.max(0, graceMs - (params.nowMs - lastInboundAtMs))
        : 0;
    const recentlyTicked =
      typeof lastTickAtMs === "number" &&
      lastTickAtMs <= params.nowMs &&
      params.nowMs - lastTickAtMs < minMin * 60_000;

    // First-run warmup: companion has never delivered a proactive message yet -> wake in 1-3 min (after any active chat grace)
    if (totalProactiveDeliveries === 0 && !recentlyTicked) {
      const warmupDelayMs = inboundRemainingGraceMs + Math.round((60 + rand() * 120) * 1000);
      const wakeAtMs = params.nowMs + warmupDelayMs;
      if (!isTsInQuiet(wakeAtMs)) {
        return {
          delayMs: Math.min(MAX_SAFE_TIMER_DELAY_MS, warmupDelayMs),
          wakeAtMs,
          reason: "first_run_warmup",
        };
      }
      return mapOutOfQuietHours(wakeAtMs);
    }

    // Overdue restart catch-up: last tick was more than maxWakeMinutes ago -> catch up in 3-8 min
    if (
      typeof lastTickAtMs === "number" &&
      lastTickAtMs <= params.nowMs &&
      params.nowMs - lastTickAtMs >= maxMin * 60_000
    ) {
      const catchUpDelayMs = inboundRemainingGraceMs + Math.round((180 + rand() * 300) * 1000);
      const wakeAtMs = params.nowMs + catchUpDelayMs;
      if (!isTsInQuiet(wakeAtMs)) {
        return {
          delayMs: Math.min(MAX_SAFE_TIMER_DELAY_MS, catchUpDelayMs),
          wakeAtMs,
          reason: "startup_catch_up",
        };
      }
      return mapOutOfQuietHours(wakeAtMs);
    }
  }

  // 2. Sample organic daytime delay (self-paced intersection sampling or circadian-weighted stochastic window).
  let sampledMinutes: number;
  let reason: OrganicWakePlan["reason"];
  if (
    typeof params.suggestedDelayMinutes === "number" &&
    Number.isFinite(params.suggestedDelayMinutes) &&
    params.suggestedDelayMinutes > 0
  ) {
    const clampedHint = Math.max(minMin, Math.min(maxMin, params.suggestedDelayMinutes));
    // Sample directly inside the intersection [lo, hi] to prevent clamping pile-up at endpoints.
    const lo = Math.max(minMin, Math.round(clampedHint * 0.8));
    const hi = Math.min(maxMin, Math.round(clampedHint * 1.2));
    sampledMinutes = lo >= hi ? lo : Math.round(lo + (hi - lo) * rand());
    reason = "self_paced";
  } else if (minMin === maxMin) {
    sampledMinutes = minMin;
    reason = "organic_rhythm";
  } else {
    // Circadian weight: afternoon work hours (13:30-17:30) lean calmer/longer; evening (18:30-22:30) warmer.
    const isAfternoonWorkLull = nowMinute >= 13 * 60 + 30 && nowMinute < 17 * 60 + 30;
    const isEveningRelax = nowMinute >= 18 * 60 + 30 && nowMinute < 22 * 60 + 30;
    const u = rand();
    const skewed = isAfternoonWorkLull
      ? Math.sqrt(u)
      : isEveningRelax
        ? u * u * 0.65 + u * 0.35
        : u;
    sampledMinutes = Math.round(minMin + (maxMin - minMin) * skewed);
    reason = "organic_rhythm";
  }

  let delayMs = Math.min(MAX_SAFE_TIMER_DELAY_MS, Math.max(60_000, sampledMinutes * 60_000));

  // 3. Event-driven Open Loop wakeup: honor due/upcoming promises promptly (0..2 min natural jitter,
  // never forcing a 5-min promise to wait hours on the organic lottery).
  if (
    typeof params.earliestOpenLoopDueAtMs === "number" &&
    Number.isFinite(params.earliestOpenLoopDueAtMs) &&
    params.earliestOpenLoopDueAtMs > params.nowMs &&
    !isTsInQuiet(params.earliestOpenLoopDueAtMs)
  ) {
    const slackMs = Math.round(rand() * 2 * 60_000);
    const loopWakeAtMs = params.earliestOpenLoopDueAtMs + slackMs;
    const loopDelayMs = Math.max(30_000, loopWakeAtMs - params.nowMs);
    if (loopDelayMs < delayMs && !isTsInQuiet(loopWakeAtMs)) {
      delayMs = loopDelayMs;
      reason = "open_loop_due";
    }
  }

  // 4. Unified quiet-hours guard: if the daytime candidate lands inside quiet hours, sleep straight to morning!
  const candidateWakeAtMs = params.nowMs + delayMs;
  if (isTsInQuiet(candidateWakeAtMs)) {
    return mapOutOfQuietHours(candidateWakeAtMs);
  }

  return {
    delayMs,
    wakeAtMs: candidateWakeAtMs,
    reason,
  };
}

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

export interface ActivitySchedulerOptions {
  store: EmaActivityStore;
  registry: EmaActivityRegistry;
  policy?: Partial<QuietPolicyConfig>;
  /**
   * Single-Actor Execution Invariant (RFC-0001 / cognition.vil):
   * When provided, idle wakeups run directly inside the companion's ONE persistent `actor.session`
   * instead of invoking stateless `default_agent` surrogate activities.
   */
  runIdleWakeupInActorSession?: (
    input: IdleWakeupActorSessionInput,
  ) => Promise<IdleWakeupActorSessionOutcome>;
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
  /** Organic minimum wake interval in minutes (default: 60). */
  minWakeMinutes?: number;
  /** Organic maximum wake interval in minutes (default: 210, i.e. 3.5h). */
  maxWakeMinutes?: number;
  /** Legacy fallback if caller passed fixed heartbeatIntervalMs (converted to [0.75x, 2.25x] organic band). */
  heartbeatIntervalMs?: number;
  /** Optional RNG override for deterministic testing. */
  random?: () => number;
  /** Supplies a strictly scope-filtered recent memory excerpt (must NEVER return unscoped DM content). */
  getScopedMemoryExcerpt?: (scope: string) => string;
  /** Supplies live `softThreads` (Model 5) & `commonGround` (Model 3) from `cognitive-state.json`. */
  getCognitiveSocialContext?: () => {
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
    commonGround?: CommonGroundMap;
  };
  /**
   * Controlled outbound dispatcher for an approved proactive intent on the bound route.
   * Must return an explicit `DeliverIntentOutcome` (only `{ status: "delivered" }` increments counters).
   */
  deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  /** Hook invoked on startup (if inside quiet hours) and whenever quiet/sleep hours start or end. */
  onQuietHoursTransition?: (event: { inQuietHours: boolean; nowMs: number; isInitialStart: boolean }) => void | Promise<void>;
  /** Clock override for deterministic unit testing. */
  now?: () => number;
}

export interface ActivitySchedulerStatus {
  running: boolean;
  timerActive: boolean;
  rhythmMode: "organic";
  nextWakeAtMs: number | null;
  nextWakeReason: OrganicWakePlan["reason"] | null;
  minWakeMinutes: number;
  maxWakeMinutes: number;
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

export class EmaActivityScheduler {
  public readonly store: EmaActivityStore;
  public readonly registry: EmaActivityRegistry;
  public policy: QuietPolicyConfig;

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
  private readonly onQuietHoursTransition?: (event: { inQuietHours: boolean; nowMs: number; isInitialStart: boolean }) => void | Promise<void>;
  private readonly deliverIntent?: (intent: ProactiveIntent) => Promise<DeliverIntentOutcome>;
  private readonly runIdleWakeupInActorSession?: (
    input: IdleWakeupActorSessionInput,
  ) => Promise<IdleWakeupActorSessionOutcome>;
  private readonly now: () => number;
  private readonly random?: () => number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private quietBoundaryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastQuietState: boolean | null = null;
  private started = false;
  private nextWakeAtMs: number | null = null;
  private nextWakeReason: OrganicWakePlan["reason"] | null = null;
  private running = false;
  private inFlightPromise: Promise<ActivityTickResult> | null = null;
  private disposed = false;
  private tickCount = 0;
  private lastTick: ActivitySchedulerStatus["lastTick"] = null;

  constructor(options: ActivitySchedulerOptions) {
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
    this.onQuietHoursTransition = options.onQuietHoursTransition;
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
      policy: this.policy,
      minWakeMinutes: this.minWakeMinutes,
      maxWakeMinutes: this.maxWakeMinutes,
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

  private scheduleQuietBoundaryCheck(): void {
    if (this.disposed || !this.started) return;
    if (this.quietBoundaryTimer) {
      clearTimeout(this.quietBoundaryTimer);
      this.quietBoundaryTimer = null;
    }
    const nowMs = this.now();
    if (this.policy.quietHoursStartMinute === this.policy.quietHoursEndMinute) {
      return;
    }
    const { minuteOfDay } = getLocalTimeParts(nowMs, this.policy.timeZone);
    const inQuietNow = isMinuteInQuietHours(
      minuteOfDay,
      this.policy.quietHoursStartMinute,
      this.policy.quietHoursEndMinute,
    );

    if (this.lastQuietState !== inQuietNow) {
      const prevState = this.lastQuietState;
      this.lastQuietState = inQuietNow;
      // Fire on startup when already inside quiet hours, or on any quiet <-> awake boundary crossing
      if (prevState !== null || inQuietNow) {
        void Promise.resolve(this.onQuietHoursTransition?.({ inQuietHours: inQuietNow, nowMs, isInitialStart: prevState === null })).catch((err) => {
          console.error("[EMA ActivityScheduler] Quiet hours transition hook error:", err);
        });
      }
    }

    const nextBoundaryMs = inQuietNow
      ? findNextQuietHoursExitMs(nowMs, this.policy)
      : findNextQuietHoursStartMs(nowMs, this.policy);
    if (nextBoundaryMs === null) return;

    const delayMs = Math.min(MAX_SAFE_TIMER_DELAY_MS, Math.max(5_000, nextBoundaryMs - nowMs + 1_000));
    this.quietBoundaryTimer = setTimeout(() => {
      this.quietBoundaryTimer = null;
      this.scheduleQuietBoundaryCheck();
    }, delayMs);
    this.quietBoundaryTimer.unref?.();
  }

  updatePolicy(
    patch: Partial<QuietPolicyConfig>,
    options?: { emitTransition?: boolean },
  ): QuietPolicyConfig {
    this.policy = validateQuietPolicyConfig({ ...this.policy, ...patch });
    if (options?.emitTransition) {
      this.lastQuietState = null;
    } else {
      const nowMs = this.now();
      const { minuteOfDay } = getLocalTimeParts(nowMs, this.policy.timeZone);
      this.lastQuietState = isMinuteInQuietHours(
        minuteOfDay,
        this.policy.quietHoursStartMinute,
        this.policy.quietHoursEndMinute,
      );
    }
    if (this.started && !this.disposed) {
      this.scheduleQuietBoundaryCheck();
      this.scheduleNextOrganicWake(null, false);
    }
    return this.policy;
  }

  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.scheduleQuietBoundaryCheck();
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

    const delayMs = Math.max(30_000, targetDueAtMs - nowMs + 2_000);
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

  recordUserInbound(input: RouteKey & { nowMs?: number }): void {
    if (this.disposed) return;
    this.store.recordUserInbound({ ...input, nowMs: input.nowMs ?? this.now() });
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

      // Single-Actor Execution Path: inject `<Event type="idle_wakeup">` directly into the companion's
      // ONE persistent `actor.session` (zero `default_agent` split-brain surrogates).
      if (this.runIdleWakeupInActorSession) {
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
          policy: this.policy,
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

        // Sleep cleanly during quiet hours without burning tokens or waking actor.session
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

        const socialCtx = this.getCognitiveSocialContext?.() ?? {};
        const recentDeliveries = this.store.listRecentProactiveDeliveries(6, targetRoute);
        const selectedMoment = selectProactiveMoment({
          nowMs: startMs,
          timeZone: this.policy.timeZone,
          hoursSinceLastUserMessage,
          consecutiveUnansweredCount: initialStats.targetUnansweredStreak,
          policyReason: policyDecision.reason,
          dueOpenLoops,
          softThreads: socialCtx.softThreads,
          commonGround: socialCtx.commonGround,
          recentDeliveries,
        });

        const outcome = await this.runIdleWakeupInActorSession({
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

        if (this.disposed) {
          return {
            skipped: true,
            reason: "disposed_after_actor_wakeup",
            evaluatedAtMs: this.now(),
            policyDecision,
            delivered: Boolean(outcome.postedProactive),
            expiredLoopsCount,
          };
        }

        const finishedAtMs = this.now();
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
            const committed = this.store.commitProactiveDelivery({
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
          this.tickCount += 1;
          this.lastTick = {
            at: new Date(finishedAtMs).toISOString(),
            kind: resultIntent.kind,
            delivered,
            deliveryStatus: outcome.error ? "failed" : delivered ? "delivered" : "abstained",
            policyReason: policyDecision.reason,
          };
          try {
            this.store.appendActivityTick({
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
    }
  }

  getStatus(): ActivitySchedulerStatus {
    const nowMs = this.now();
    const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, this.policy.timeZone);
    const stats = this.store.getDeliveryStats(dayStartMs, dayEndMs, this.pinnedRoute);
    return {
      running: this.running,
      timerActive: Boolean(this.timer),
      rhythmMode: "organic",
      nextWakeAtMs: this.nextWakeAtMs,
      nextWakeReason: this.nextWakeReason,
      minWakeMinutes: this.minWakeMinutes,
      maxWakeMinutes: this.maxWakeMinutes,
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
    if (this.quietBoundaryTimer) {
      clearTimeout(this.quietBoundaryTimer);
      this.quietBoundaryTimer = null;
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
    if (this.quietBoundaryTimer) {
      clearTimeout(this.quietBoundaryTimer);
      this.quietBoundaryTimer = null;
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
