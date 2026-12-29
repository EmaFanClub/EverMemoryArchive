import type { QuietPolicyConfig, QuietPolicyDecision } from "./types.js";

export const DEFAULT_QUIET_POLICY: QuietPolicyConfig = {
  quietHoursStartMinute: 23 * 60 + 30,
  quietHoursEndMinute: 7 * 60 + 30,
  recentUserGraceMinutes: 30,
};

export function validateQuietPolicyConfig(input?: Partial<QuietPolicyConfig>): QuietPolicyConfig {
  const cfg = { ...DEFAULT_QUIET_POLICY, ...input };
  for (const key of ["quietHoursStartMinute", "quietHoursEndMinute"] as const) {
    const minute = cfg[key];
    if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) {
      throw new Error(`Invalid ${key}: ${minute}`);
    }
  }
  for (const key of ["recentUserGraceMinutes", "minCooldownMinutes"] as const) {
    const value = cfg[key];
    if (key === "minCooldownMinutes" && value === undefined) continue;
    if (value === undefined || !Number.isFinite(value) || value < 0) throw new Error(`Invalid ${key}: ${value}`);
  }
  for (const key of ["dailyProactiveCap", "maxConsecutiveUnanswered"] as const) {
    const value = cfg[key];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < (key === "dailyProactiveCap" ? 0 : 1))) {
      throw new Error(`Invalid ${key}: ${value}`);
    }
  }
  if (cfg.timeZone !== undefined) new Intl.DateTimeFormat("en-US", { timeZone: cfg.timeZone });
  return cfg;
}

// One local calendar for --at, delivery windows and wake planning. Wall times
// are encoded as UTC fields while doing calendar arithmetic, never as instants.
export function localClock(timeZone?: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function read(ms: number) {
    const p = Object.fromEntries(formatter.formatToParts(ms).map(({ type, value }) => [type, value]));
    const midnight = Date.UTC(+p.year, +p.month - 1, +p.day);
    const minuteOfDay = +p.hour * 60 + +p.minute;
    return {
      midnight, minuteOfDay, dayOfWeek: p.weekday,
      localTimeText: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`,
      wallMs: midnight + minuteOfDay * 60_000 + +p.second * 1000,
    };
  }
  function resolve(wallMs: number) {
    let guess = wallMs;
    for (let i = 0; i < 4; i++) {
      const offset = read(guess).wallMs - wallMs;
      if (!offset) break;
      guess -= offset;
    }
    return guess;
  }
  return { read, resolve };
}

export function getLocalTimeParts(nowMs: number, timeZone?: string) {
  const clock = localClock(timeZone);
  const { minuteOfDay, localTimeText, dayOfWeek, midnight } = clock.read(nowMs);
  // Resolve *both* midnights: the elapsed local day can have 23 or 25 hours.
  return {
    minuteOfDay, localTimeText, dayOfWeek,
    dayStartMs: clock.resolve(midnight),
    dayEndMs: clock.resolve(midnight + 86_400_000),
  };
}

export function isMinuteInQuietHours(minute: number, start: number, end: number): boolean {
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

export interface QuietPolicyEvalInput {
  scope: string;
  commitment?: boolean;
  /** A specific promised follow-up, not merely an open loop present in context. */
  followUp?: { id: string; scope: string };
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

function allow(reason: string): QuietPolicyDecision {
  return { allow: true, action: "deliver", reason };
}

function defer(reason: string, nextAllowedAtMs?: number): QuietPolicyDecision {
  const decision: QuietPolicyDecision = { allow: false, action: "record_as_diary_only", reason };
  if (nextAllowedAtMs !== undefined) decision.nextAllowedAtMs = nextAllowedAtMs;
  return decision;
}

export function evaluateQuietPolicy(input: QuietPolicyEvalInput): QuietPolicyDecision {
  const cfg = validateQuietPolicyConfig(input.policy);
  const { scope, followUp, nowMs, sentTodayCount, lastSentAtMs, lastUserInboundAtMs } = input;
  const { dailyProactiveCap: cap, maxConsecutiveUnanswered: max } = cfg;
  if (followUp && followUp.scope !== scope) {
    return { allow: false, action: "drop", reason: `scope_mismatch:${followUp.scope}->${scope}` };
  }
  if (cfg.mode === "advisory") return allow("advisory_mechanism_only");

  // An explicit commitment may use a reserve, but cannot override a zero cap.
  if (input.commitment === true) {
    const limit = cap ? cap + 2 : cap;
    return limit !== undefined && sentTodayCount >= limit
      ? defer(`commitment_cap_reached:${sentTodayCount}/${limit}`)
      : allow("allowed_commitment");
  }

  const { minuteOfDay } = localClock(cfg.timeZone).read(nowMs);
  const elapsed = lastUserInboundAtMs === null ? Infinity : nowMs - lastUserInboundAtMs;
  const grace = elapsed >= 0 && elapsed <= cfg.recentUserGraceMinutes * 60_000;
  if (!grace && isMinuteInQuietHours(minuteOfDay, cfg.quietHoursStartMinute, cfg.quietHoursEndMinute)) {
    return defer("quiet_hours");
  }
  if (cap !== undefined && sentTodayCount >= cap) return defer(`daily_cap_reached:${sentTodayCount}/${cap}`);

  const unanswered = input.consecutiveUnansweredCount;
  if (max !== undefined && unanswered >= max) {
    const decay = Math.max(12, cfg.unansweredDecayHours ?? 24);
    const base = Math.max(decay, cfg.nightlightIntervalHours ?? 48);
    const wait = (unanswered === max ? decay : Math.min(72, base + (unanswered - max - 1) * 24)) * 3600_000;
    if (lastSentAtMs !== null && nowMs - lastSentAtMs < wait) {
      return defer(`unanswered_suppressed:${unanswered}/${max}`, lastSentAtMs + wait);
    }
    return allow(unanswered === max ? "allowed_graceful_decay_checkin" : "allowed_nightlight_checkin");
  }

  if (cfg.minCooldownMinutes && lastSentAtMs !== null) {
    const awaited = followUp?.id && unanswered === 0 && lastUserInboundAtMs !== null && lastUserInboundAtMs > lastSentAtMs;
    const cooldown = cfg.minCooldownMinutes * 60_000 * 2 ** Math.max(0, unanswered);
    const remaining = cooldown - (nowMs - lastSentAtMs);
    if (!awaited && remaining > 0) {
      return defer(`cooldown_active:${Math.ceil(remaining / 60_000)}m_remaining`, lastSentAtMs + cooldown);
    }
  }
  return allow("allowed");
}
