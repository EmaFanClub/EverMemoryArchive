/**
 * @prism-shadow/ema - Kernel-Level Quiet Policy & Anti-Disturbance Gate
 *
 * Applies configured pacing, local-day accounting and scope isolation to
 * proactive companion intents:
 * - Scope boundary check (cross-scope mismatch is strictly DROPPED, never written to target diary)
 * - Quiet hours (with midnight wrap-around and same-scope recent-user grace window)
 * - Optional DST-safe `[dayStartMs, dayEndMs)` local calendar day cap
 * - Optional unanswered backoff and cooldown, never inferred from a missing setting
 */

import type { ProactiveIntent, QuietPolicyConfig, QuietPolicyDecision } from "./types.js";

export const DEFAULT_QUIET_POLICY: QuietPolicyConfig = {
  quietHoursStartMinute: 23 * 60 + 30, // 23:30
  quietHoursEndMinute: 7 * 60 + 30, // 07:30 (morning wake window: 07:30..08:30, i.e. 08:00 ± 30m)
  recentUserGraceMinutes: 30,
};

/**
 * Validates `QuietPolicyConfig` values and IANA timezone eagerly (fail-fast).
 */
export function validateQuietPolicyConfig(
  input?: Partial<QuietPolicyConfig>,
): QuietPolicyConfig {
  const cfg: QuietPolicyConfig = { ...DEFAULT_QUIET_POLICY, ...(input || {}) };
  if (
    !Number.isInteger(cfg.quietHoursStartMinute) ||
    cfg.quietHoursStartMinute < 0 ||
    cfg.quietHoursStartMinute >= 24 * 60
  ) {
    throw new Error(`Invalid quietHoursStartMinute: ${cfg.quietHoursStartMinute}`);
  }
  if (
    !Number.isInteger(cfg.quietHoursEndMinute) ||
    cfg.quietHoursEndMinute < 0 ||
    cfg.quietHoursEndMinute >= 24 * 60
  ) {
    throw new Error(`Invalid quietHoursEndMinute: ${cfg.quietHoursEndMinute}`);
  }
  if (!Number.isFinite(cfg.recentUserGraceMinutes) || cfg.recentUserGraceMinutes < 0) {
    throw new Error(`Invalid recentUserGraceMinutes: ${cfg.recentUserGraceMinutes}`);
  }
  if (cfg.dailyProactiveCap !== undefined &&
      (!Number.isSafeInteger(cfg.dailyProactiveCap) || cfg.dailyProactiveCap < 0)) {
    throw new Error(`Invalid dailyProactiveCap: ${cfg.dailyProactiveCap}`);
  }
  if (cfg.minCooldownMinutes !== undefined &&
      (!Number.isFinite(cfg.minCooldownMinutes) || cfg.minCooldownMinutes < 0)) {
    throw new Error(`Invalid minCooldownMinutes: ${cfg.minCooldownMinutes}`);
  }
  if (cfg.maxConsecutiveUnanswered !== undefined &&
      (!Number.isSafeInteger(cfg.maxConsecutiveUnanswered) || cfg.maxConsecutiveUnanswered < 1)) {
    throw new Error(`Invalid maxConsecutiveUnanswered: ${cfg.maxConsecutiveUnanswered}`);
  }
  if (cfg.timeZone !== undefined) {
    // Throws RangeError immediately on invalid IANA timeZone
    new Intl.DateTimeFormat("en-US", { timeZone: cfg.timeZone }).format(0);
  }
  return cfg;
}

function formatZonedComponents(
  epochMs: number,
  timeZone?: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayOfWeek: string;
} {
  const formatter = new Intl.DateTimeFormat("en-US", {
    ...(timeZone ? { timeZone } : {}),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(new Date(epochMs));
  const pick = (t: string) => parts.find((p) => p.type === t)?.value || "0";
  return {
    year: Number.parseInt(pick("year"), 10),
    month: Number.parseInt(pick("month"), 10),
    day: Number.parseInt(pick("day"), 10),
    hour: Number.parseInt(pick("hour"), 10) % 24,
    minute: Number.parseInt(pick("minute"), 10),
    second: Number.parseInt(pick("second"), 10),
    dayOfWeek: pick("weekday"),
  };
}

/**
 * Resolves the exact UTC epoch millisecond of local wall-clock `00:00:00` on `(year, month, day)`
 * in `timeZone`, accurately handling spring-forward (23h) and fall-back (25h) DST transitions.
 */
function resolveLocalMidnightUtcMs(
  year: number,
  month: number,
  day: number,
  timeZone?: string,
): number {
  const targetUtcAsWall = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  // Start with UTC wall guess and refine by comparing observed wall-clock vs target wall-clock.
  let guess = targetUtcAsWall;
  for (let i = 0; i < 4; i++) {
    const obs = formatZonedComponents(guess, timeZone);
    const obsAsUtc = Date.UTC(obs.year, obs.month - 1, obs.day, obs.hour, obs.minute, obs.second, 0);
    const diffMs = obsAsUtc - targetUtcAsWall;
    if (diffMs === 0) break;
    guess -= diffMs;
  }
  return guess;
}

/**
 * Computes local time fields and exact DST-safe `[dayStartMs, dayEndMs)` boundaries.
 */
export function getLocalTimeParts(
  nowMs: number,
  timeZone?: string,
): {
  minuteOfDay: number;
  localTimeText: string;
  dayOfWeek: string;
  dayStartMs: number;
  dayEndMs: number;
} {
  const comp = formatZonedComponents(nowMs, timeZone);
  const minuteOfDay = comp.hour * 60 + comp.minute;
  const localTimeText = `${comp.year}-${String(comp.month).padStart(2, "0")}-${String(comp.day).padStart(2, "0")} ${String(comp.hour).padStart(2, "0")}:${String(comp.minute).padStart(2, "0")}`;
  const dayStartMs = resolveLocalMidnightUtcMs(comp.year, comp.month, comp.day, timeZone);
  // Advance calendar date by 1 day using UTC date arithmetic (handles month/year rollover cleanly)
  const nextDate = new Date(Date.UTC(comp.year, comp.month - 1, comp.day + 1));
  const dayEndMs = resolveLocalMidnightUtcMs(
    nextDate.getUTCFullYear(),
    nextDate.getUTCMonth() + 1,
    nextDate.getUTCDate(),
    timeZone,
  );
  return { minuteOfDay, localTimeText, dayOfWeek: comp.dayOfWeek, dayStartMs, dayEndMs };
}

export function isMinuteInQuietHours(
  minuteOfDay: number,
  startMinute: number,
  endMinute: number,
): boolean {
  if (startMinute === endMinute) return false;
  if (startMinute < endMinute) {
    return minuteOfDay >= startMinute && minuteOfDay < endMinute;
  }
  // Wraps across midnight (e.g. 23:30 -> 08:30)
  return minuteOfDay >= startMinute || minuteOfDay < endMinute;
}

export interface QuietPolicyEvalInput {
  intent: ProactiveIntent;
  nowMs: number;
  /** Persona-wide proactive deliveries in `[dayStartMs, dayEndMs)`. */
  sentTodayCount: number;
  /** Most recent proactive delivery timestamp on this exact target route `(world, channelId, scope)`. */
  lastSentAtMs: number | null;
  /** Consecutive proactive deliveries on this exact target route since the route's last qualified user inbound. */
  consecutiveUnansweredCount: number;
  /** Most recent qualified user inbound timestamp on this exact target route (NOT global across scopes). */
  lastUserInboundAtMs: number | null;
  policy?: Partial<QuietPolicyConfig>;
}

/**
 * Pure deterministic kernel gate: decides whether a `ProactiveIntent` may be delivered to the
 * user, downgraded to `record_as_diary_only`, or strictly `drop`ped (on scope violation).
 */
export function evaluateQuietPolicy(input: QuietPolicyEvalInput): QuietPolicyDecision {
  const cfg = validateQuietPolicyConfig(input.policy);
  const { intent, nowMs } = input;

  if (intent.kind !== "proactive_message") {
    return {
      allow: false,
      action: "record_as_diary_only",
      reason: `intent_kind:${intent.kind}`,
    };
  }

  // 1. Hard scope isolation: cross-scope violation is DROPPED (NEVER downgraded into target diary!).
  if (intent.relatedLoopScope && intent.relatedLoopScope !== intent.scope) {
    return {
      allow: false,
      action: "drop",
      reason: `scope_mismatch:${intent.relatedLoopScope}->${intent.scope}`,
    };
  }

  // 1a. Advisory (mechanism-only) mode: provide facts to the companion instead of robotic hard blocks.
  if (cfg.mode === "advisory") {
    return {
      allow: true,
      action: "deliver",
      reason: "advisory_mechanism_only",
    };
  }

  // 1b. Explicit user/companion commitments bypass quiet hours and soft cooldown,
  //     subject only to hard scope isolation (checked above) and a hard daily sanity ceiling.
  if (intent.commitment === true) {
    // Preserve the legacy commitment reserve only for a configured positive cap.
    const hardCap = cfg.dailyProactiveCap ? cfg.dailyProactiveCap + 2 : cfg.dailyProactiveCap;
    if (hardCap !== undefined && input.sentTodayCount >= hardCap) {
      return {
        allow: false,
        action: "record_as_diary_only",
        reason: `commitment_cap_reached:${input.sentTodayCount}/${hardCap}`,
      };
    }
    return {
      allow: true,
      action: "deliver",
      reason: "allowed_commitment",
    };
  }

  // 2. Quiet hours check (bypassed only if user messaged in this SAME scope within `[0, graceMs]`).
  const { minuteOfDay } = getLocalTimeParts(nowMs, cfg.timeZone);
  const inQuiet = isMinuteInQuietHours(
    minuteOfDay,
    cfg.quietHoursStartMinute,
    cfg.quietHoursEndMinute,
  );
  const inboundElapsedMs =
    input.lastUserInboundAtMs !== null ? nowMs - input.lastUserInboundAtMs : null;
  const withinGrace =
    inboundElapsedMs !== null &&
    inboundElapsedMs >= 0 &&
    inboundElapsedMs <= cfg.recentUserGraceMinutes * 60_000;

  if (inQuiet && !withinGrace) {
    return {
      allow: false,
      action: "record_as_diary_only",
      reason: "quiet_hours",
    };
  }

  // 3. Daily proactive cap (persona-wide across exact local calendar day).
  if (cfg.dailyProactiveCap !== undefined && input.sentTodayCount >= cfg.dailyProactiveCap) {
    return {
      allow: false,
      action: "record_as_diary_only",
      reason: `daily_cap_reached:${input.sentTodayCount}/${cfg.dailyProactiveCap}`,
    };
  }

  // 4. Consecutive unanswered graceful decay (NEVER permanently silences the companion for quiet users!).
  // - At `maxConsecutiveUnanswered` (default 2): stop bothering for the rest of today, then unlock
  //   one gentle zero-pressure check-in after `unansweredDecayHours` (default 24h).
  // - At 3+: anneal to a gentle "nightlight" cadence (`nightlightIntervalHours` = 48h, capped at 72h)
  //   so EMA never spams AND never fades out of an introverted user's life.
  if (cfg.maxConsecutiveUnanswered !== undefined &&
      input.consecutiveUnansweredCount >= cfg.maxConsecutiveUnanswered) {
    const decayHours = Math.max(12, cfg.unansweredDecayHours ?? 24);
    const nightlightBaseHours = Math.max(decayHours, cfg.nightlightIntervalHours ?? 48);
    const overCount = input.consecutiveUnansweredCount - cfg.maxConsecutiveUnanswered;
    const requiredWaitHours =
      overCount === 0 ? decayHours : Math.min(72, nightlightBaseHours + (overCount - 1) * 24);
    const requiredWaitMs = requiredWaitHours * 3600_000;
    const elapsedSinceLastSendMs =
      input.lastSentAtMs !== null ? nowMs - input.lastSentAtMs : Infinity;

    if (elapsedSinceLastSendMs < requiredWaitMs) {
      return {
        allow: false,
        action: "record_as_diary_only",
        reason: `unanswered_suppressed:${input.consecutiveUnansweredCount}/${cfg.maxConsecutiveUnanswered}`,
        ...(input.lastSentAtMs !== null
          ? { nextAllowedAtMs: input.lastSentAtMs + requiredWaitMs }
          : {}),
      };
    }

    return {
      allow: true,
      action: "deliver",
      reason: overCount === 0 ? "allowed_graceful_decay_checkin" : "allowed_nightlight_checkin",
    };
  }

  // 5. Per-route minimum cooldown with exponential backoff (minCooldown * 2^unanswered).
  // Exempt explicit promised follow-ups (`relatedLoopId`) when the user has already replied after
  // our last proactive send (`consecutiveUnansweredCount === 0` & user inbound > lastSentAtMs).
  const isUserAwaitedPromise =
    Boolean(intent.relatedLoopId) &&
    input.consecutiveUnansweredCount === 0 &&
    input.lastUserInboundAtMs !== null &&
    (input.lastSentAtMs === null || input.lastUserInboundAtMs > input.lastSentAtMs);

  if (cfg.minCooldownMinutes && input.lastSentAtMs !== null && !isUserAwaitedPromise) {
    const backoffFactor = Math.pow(2, Math.max(0, input.consecutiveUnansweredCount));
    const effectiveCooldownMs = cfg.minCooldownMinutes * 60_000 * backoffFactor;
    const elapsedMs = nowMs - input.lastSentAtMs;
    if (elapsedMs < effectiveCooldownMs) {
      return {
        allow: false,
        action: "record_as_diary_only",
        reason: `cooldown_active:${Math.ceil((effectiveCooldownMs - elapsedMs) / 60_000)}m_remaining`,
        nextAllowedAtMs: input.lastSentAtMs + effectiveCooldownMs,
      };
    }
  }

  return {
    allow: true,
    action: "deliver",
    reason: "allowed",
  };
}
