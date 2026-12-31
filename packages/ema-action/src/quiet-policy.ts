export interface QuietPolicyConfig {
  /** Advisory mode bypasses timing limits, never route checks by the caller. */
  mode?: "advisory" | "enforce";
  /** Local minute-of-day when quiet hours begin (default: 23*60+30 = 23:30). */
  quietHoursStartMinute: number;
  /** Local minute-of-day when quiet hours end (default: 7*60+30 = 07:30). */
  quietHoursEndMinute: number;
  /** If user sent a message in the SAME scope within this many minutes, allow follow-up even in quiet hours (default: 30). */
  recentUserGraceMinutes: number;
  /** Optional proactive turn cap per persona-local calendar day, not a message quota. */
  dailyProactiveCap?: number;
  /** Opt in to a per-route cooldown with exponential backoff. */
  minCooldownMinutes?: number;
  /** Opt in to suppression / decay after this many unanswered deliveries. */
  maxConsecutiveUnanswered?: number;
  /** Hours before retry after reaching the unanswered limit (default 24). */
  unansweredDecayHours?: number;
  /** Base interval beyond that limit (default 48h, capped at 72h). */
  nightlightIntervalHours?: number;
  /** Optional explicit IANA timezone (default: system local timezone). */
  timeZone?: string;
}

export interface QuietPolicyDecision {
  allow: boolean;
  reason: string;
  nextAllowedAtMs?: number;
}

const DEFAULT_QUIET_POLICY: QuietPolicyConfig = {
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

export function isMinuteInQuietHours(minute: number, start: number, end: number): boolean {
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

export interface QuietPolicyEvalInput {
  nowMs: number;
  /** The same local clock reading that supplied the delivery day bounds. */
  minuteOfDay: number;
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
  return { allow: true, reason };
}

function defer(reason: string, nextAllowedAtMs?: number): QuietPolicyDecision {
  const decision: QuietPolicyDecision = { allow: false, reason };
  if (nextAllowedAtMs !== undefined) decision.nextAllowedAtMs = nextAllowedAtMs;
  return decision;
}

export function evaluateQuietPolicy(input: QuietPolicyEvalInput): QuietPolicyDecision {
  const cfg = validateQuietPolicyConfig(input.policy);
  const { minuteOfDay, nowMs, sentTodayCount, lastSentAtMs, lastUserInboundAtMs } = input;
  const { dailyProactiveCap: cap, maxConsecutiveUnanswered: max } = cfg;
  if (cfg.mode === "advisory") return allow("advisory_mechanism_only");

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
    const cooldown = cfg.minCooldownMinutes * 60_000 * 2 ** Math.max(0, unanswered);
    const remaining = cooldown - (nowMs - lastSentAtMs);
    if (remaining > 0) {
      return defer(`cooldown_active:${Math.ceil(remaining / 60_000)}m_remaining`, lastSentAtMs + cooldown);
    }
  }
  return allow("allowed");
}
