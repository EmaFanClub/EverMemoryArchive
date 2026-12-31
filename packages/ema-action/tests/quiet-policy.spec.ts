import { describe, expect, it } from "vitest";
import { evaluateQuietPolicy, isMinuteInQuietHours, type QuietPolicyConfig, type QuietPolicyEvalInput } from "../src/quiet-policy.js";

describe("Delivery policy", () => {
  it("checks quiet hours, future inbound timestamps and unanswered backoff", () => {
    expect(isMinuteInQuietHours(2 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(true);
    expect(isMinuteInQuietHours(14 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(false);

    const daytimeMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const nightMs = Date.parse("2026-12-07T18:00:00Z"); // 02:00 Asia/Shanghai
    const tzPolicy = { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 };

    // 1. Daytime allowed
    expect(
      evaluateQuietPolicy({
        nowMs: daytimeMs,
        minuteOfDay: 14 * 60,
        sentTodayCount: 0,
        lastSentAtMs: null,
        consecutiveUnansweredCount: 0,
        lastUserInboundAtMs: daytimeMs - 3 * 3600_000,
        policy: tzPolicy,
      }).allow,
    ).toBe(true);

    // 2. Quiet hours with future timestamp MUST NOT grant grace!
    const futureInbound = evaluateQuietPolicy({
      nowMs: nightMs,
      minuteOfDay: 2 * 60,
      sentTodayCount: 0,
      lastSentAtMs: null,
      consecutiveUnansweredCount: 0,
      lastUserInboundAtMs: nightMs + 5 * 60_000,
      policy: tzPolicy,
    });
    expect(futureInbound.allow).toBe(false);
    expect(futureInbound.reason).toBe("quiet_hours");

    // 3. Exponential backoff: 1 unanswered -> 180m cooldown; 2 unanswered -> hard suppressed
    expect(
      evaluateQuietPolicy({
        nowMs: daytimeMs,
        minuteOfDay: 14 * 60,
        sentTodayCount: 1,
        lastSentAtMs: daytimeMs - 120 * 60_000,
        consecutiveUnansweredCount: 1,
        lastUserInboundAtMs: daytimeMs - 5 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("cooldown_active");

    expect(
      evaluateQuietPolicy({
        nowMs: daytimeMs,
        minuteOfDay: 14 * 60,
        sentTodayCount: 2,
        lastSentAtMs: daytimeMs - 10 * 3600_000,
        consecutiveUnansweredCount: 2,
        lastUserInboundAtMs: daytimeMs - 12 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("unanswered_suppressed");
  });
});

const now = Date.parse("2026-12-13T13:24:25+08:00");
const testPolicy = (policy: Partial<QuietPolicyConfig>, overrides: Partial<QuietPolicyEvalInput> = {}) =>
  evaluateQuietPolicy({
    nowMs: now,
    minuteOfDay: 13 * 60 + 24,
    sentTodayCount: 8,
    lastSentAtMs: now - 60_000,
    consecutiveUnansweredCount: 3,
    lastUserInboundAtMs: null,
    policy: { mode: "enforce", timeZone: "Asia/Shanghai", ...policy },
    ...overrides,
  });

describe("Operator limits are opt-in", () => {
  it("does not limit an ordinary turn by default", () => {
    expect(testPolicy({}).allow).toBe(true);
    expect(testPolicy({ minCooldownMinutes: 0 }).allow).toBe(true);
  });
  it("still enforces each configured policy separately", () => {
    expect(testPolicy({ dailyProactiveCap: 0 }).reason).toContain("daily_cap");
    expect(testPolicy({ minCooldownMinutes: 90 }).reason).toContain("cooldown");
    expect(testPolicy({ maxConsecutiveUnanswered: 2 }).reason).toContain("unanswered");
  });
  it("keeps quiet hours independent of optional limits", () => {
    expect(testPolicy({}, { nowMs: Date.parse("2026-12-13T02:00:00+08:00"), minuteOfDay: 120 }).reason).toBe(
      "quiet_hours",
    );
  });
});
