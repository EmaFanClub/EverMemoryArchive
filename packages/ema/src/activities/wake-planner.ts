/**
 * @prism-shadow/ema - Organic Circadian Wake Planner
 *
 * Pure, deterministic scheduling math for non-metronome companion wakeups,
 * DST-safe quiet-hours remapping, startup warmup/catch-up, and event-driven Open Loop deadlines.
 */

import { getLocalTimeParts, isMinuteInQuietHours } from "./quiet-policy.js";
import type { QuietPolicyConfig } from "./types.js";

export interface OrganicWakePlan {
  delayMs: number;
  wakeAtMs: number;
  reason:
    | "morning_wake"
    | "self_schedule_due"
    | "open_loop_due"
    | "self_paced"
    | "organic_rhythm"
    | "safety_net"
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
    maxWakeMinutes = Math.max(
      explicitMin,
      Math.min(1440, Math.max(210, Math.round(explicitMin * 2.5))),
    );
  } else if (explicitMax !== undefined) {
    maxWakeMinutes = explicitMax;
    minWakeMinutes = Math.max(
      15,
      Math.min(explicitMax, Math.min(60, Math.round(explicitMax * 0.4))),
    );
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
export function findNextQuietHoursExitMs(fromMs: number, policy: QuietPolicyConfig): number | null {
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

  const STEP_MS = 30 * 60_000;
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

/**
 * Computes an organic, non-metronome delay before the companion next glances at her pinned channel.
 */
export function computeNextOrganicWakeDelayMs(params: {
  nowMs: number;
  policy: QuietPolicyConfig;
  minWakeMinutes: number;
  maxWakeMinutes: number;
  allowInterimWakes?: boolean;
  earliestSelfScheduleAtMs?: number | null;
  earliestSelfScheduleIsCommitment?: boolean;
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
    const morningJitterMs = (15 + Math.round(rand() * 75)) * 60_000;
    let wakeAtMs = exitMs + morningJitterMs;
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

  // A distant booking is not a request to sleep until then. Compare the two normal
  // plans, including their quiet-hours handling. Never jitter a commitment itself.
  if (params.allowInterimWakes && Number.isFinite(params.earliestSelfScheduleAtMs)) {
    const booking = computeNextOrganicWakeDelayMs({ ...params, allowInterimWakes: false });
    const ambient = computeNextOrganicWakeDelayMs({
      ...params, allowInterimWakes: false, earliestSelfScheduleAtMs: null,
      // A pending intention counts as an initialized rhythm, even after a restart.
      startupContext: undefined,
    });
    return ambient.wakeAtMs < booking.wakeAtMs ? ambient : booking;
  }

  // Default: an explicit self-schedule takes priority over the safety net.
  if (
    typeof params.earliestSelfScheduleAtMs === "number" &&
    Number.isFinite(params.earliestSelfScheduleAtMs)
  ) {
    const rawTargetMs = Math.max(params.nowMs + 5_000, params.earliestSelfScheduleAtMs);
    if (
      params.policy.mode === "advisory" ||
      params.earliestSelfScheduleIsCommitment ||
      !isTsInQuiet(rawTargetMs)
    ) {
      const delayMs = Math.min(MAX_SAFE_TIMER_DELAY_MS, Math.max(5_000, rawTargetMs - params.nowMs));
      return {
        delayMs,
        wakeAtMs: params.nowMs + delayMs,
        reason: "self_schedule_due",
      };
    }
    return mapOutOfQuietHours(rawTargetMs);
  }

  if (isTsInQuiet(params.nowMs)) {
    return mapOutOfQuietHours(params.nowMs);
  }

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

  let sampledMinutes: number;
  let reason: OrganicWakePlan["reason"];
  if (
    typeof params.suggestedDelayMinutes === "number" &&
    Number.isFinite(params.suggestedDelayMinutes) &&
    params.suggestedDelayMinutes > 0
  ) {
    const clampedHint = Math.max(minMin, Math.min(maxMin, params.suggestedDelayMinutes));
    const lo = Math.max(minMin, Math.round(clampedHint * 0.8));
    const hi = Math.min(maxMin, Math.round(clampedHint * 1.2));
    sampledMinutes = lo >= hi ? lo : Math.round(lo + (hi - lo) * rand());
    reason = "self_paced";
  } else if (minMin === maxMin) {
    sampledMinutes = minMin;
    reason = "organic_rhythm";
  } else {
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
