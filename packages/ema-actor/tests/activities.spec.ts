import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { evaluateQuietPolicy, isMinuteInQuietHours } from "../src/activities/quiet-policy.js";
import { EmaActivityStore, evaluateProactiveOutbound } from "../src/activities/store.js";
import {
  exportFullActivityBackup,
  readActivityStoreSnapshot,
  restoreFullActivityBackup,
} from "../src/activities/store-backup.js";
import type { QuietPolicyConfig } from "../src/activities/types.js";

const tmpDirs: string[] = [];

function mkTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-activities-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Delivery policy, receipts and historical records", () => {
  it("evaluates Quiet Policy guardrails: quiet hours, future-inbound non-grace, backoff & hard drop on scope mismatch", () => {
    expect(isMinuteInQuietHours(2 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(true);
    expect(isMinuteInQuietHours(14 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(false);

    const daytimeMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const nightMs = Date.parse("2026-12-07T18:00:00Z"); // 02:00 Asia/Shanghai
    const tzPolicy = { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 };

    // 1. Daytime allowed
    expect(
      evaluateQuietPolicy({
        scope: "qqbot:c2c:owner",
        nowMs: daytimeMs,
        sentTodayCount: 0,
        lastSentAtMs: null,
        consecutiveUnansweredCount: 0,
        lastUserInboundAtMs: daytimeMs - 3 * 3600_000,
        policy: tzPolicy,
      }).action,
    ).toBe("deliver");

    // 2. Quiet hours with future timestamp MUST NOT grant grace!
    const futureInbound = evaluateQuietPolicy({
      scope: "qqbot:c2c:owner",
      nowMs: nightMs,
      sentTodayCount: 0,
      lastSentAtMs: null,
      consecutiveUnansweredCount: 0,
      lastUserInboundAtMs: nightMs + 5 * 60_000,
      policy: tzPolicy,
    });
    expect(futureInbound.allow).toBe(false);
    expect(futureInbound.reason).toBe("quiet_hours");

    // 3. Hard scope isolation: cross-scope mismatch MUST be `drop` (never `record_as_diary_only`)
    const crossScope = evaluateQuietPolicy({
      scope: "qqbot:group:g1",
      followUp: { id: "loop_dm_1", scope: "qqbot:c2c:owner" },
      nowMs: daytimeMs,
      sentTodayCount: 0,
      lastSentAtMs: null,
      consecutiveUnansweredCount: 0,
      lastUserInboundAtMs: daytimeMs - 3600_000,
      policy: tzPolicy,
    });
    expect(crossScope.allow).toBe(false);
    expect(crossScope.action).toBe("drop");
    expect(crossScope.reason).toContain("scope_mismatch");

    // 4. Exponential backoff: 1 unanswered -> 180m cooldown; 2 unanswered -> hard suppressed
    expect(
      evaluateQuietPolicy({
        scope: "qqbot:c2c:owner",
        nowMs: daytimeMs,
        sentTodayCount: 1,
        lastSentAtMs: daytimeMs - 120 * 60_000,
        consecutiveUnansweredCount: 1,
        lastUserInboundAtMs: daytimeMs - 5 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("cooldown_active");

    expect(
      evaluateQuietPolicy({
        scope: "qqbot:c2c:owner",
        nowMs: daytimeMs,
        sentTodayCount: 2,
        lastSentAtMs: daytimeMs - 10 * 3600_000,
        consecutiveUnansweredCount: 2,
        lastUserInboundAtMs: daytimeMs - 12 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("unanswered_suppressed");
  });

  it("only exempts a specific awaited follow-up from cooldown, and caps explicit commitments", () => {
    const nowMs = Date.parse("2026-12-11T15:00:00+08:00");
    const input = {
      scope: "private", nowMs, sentTodayCount: 1, lastSentAtMs: nowMs - 7 * 60_000,
      consecutiveUnansweredCount: 0, lastUserInboundAtMs: nowMs - 5 * 60_000,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, dailyProactiveCap: 4 },
    };
    const followUp = { id: "songs", scope: input.scope };
    expect(evaluateQuietPolicy({ ...input, followUp }).allow).toBe(true);
    expect(evaluateQuietPolicy(input).reason).toContain("cooldown_active");
    expect(evaluateQuietPolicy({ ...input, followUp, lastUserInboundAtMs: null }).allow).toBe(false);

    const night = Date.parse("2026-12-11T03:00:00+08:00");
    const commitment = {
      ...input, commitment: true, nowMs: night, lastUserInboundAtMs: null,
      lastSentAtMs: night - 5 * 60_000, consecutiveUnansweredCount: 2,
    };
    expect(evaluateQuietPolicy({ ...commitment, sentTodayCount: 4 }).reason).toBe("allowed_commitment");
    expect(evaluateQuietPolicy({ ...commitment, sentTodayCount: 6 }).reason).toContain("commitment_cap_reached");
  });

  it("keeps late receipts and out-of-order inbound on their exact route, even after reopening", () => {
    const file = path.join(mkTmpDir(), "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const route = { world: "qqbot", channelId: "qqbot:c2c:example", scope: "friends" };
    const day = getLocalTimeParts(now, "Asia/Shanghai");
    const snapshot = () => readActivityStoreSnapshot(file, day.dayStartMs, day.dayEndMs, route);
    expect(snapshot().exists).toBe(false);
    expect(fs.existsSync(file)).toBe(false);

    const first = { ...route, adapterMessageId: "p1", messagePreview: "早呀", nowMs: now - 3000 };
    const second = { ...route, adapterMessageId: "p2", messagePreview: "下午好", nowMs: now - 1000 };
    const store = new EmaActivityStore(file);
    try {
      store.recordUserInbound({ ...route, nowMs: now - 2000 });
      store.commitProactiveDelivery(second);
      store.commitProactiveDelivery(first); // Its receipt arrived after a newer inbound.
      store.recordUserInbound({ ...route, nowMs: now - 4000 });
      store.recordUserInbound({ ...route, scope: "elsewhere", nowMs: now });
      store.recordUserInbound({ ...route, world: "web", nowMs: now });
      expect(snapshot().deliveryStats).toMatchObject({
        personaSentTodayCount: 2, targetLastSentAtMs: second.nowMs,
        targetLastInboundAtMs: now - 2000, targetUnansweredStreak: 1,
      });
      store.recordUserInbound({ ...route, nowMs: second.nowMs });
      expect(snapshot().deliveryStats.targetUnansweredStreak).toBe(0);
    } finally {
      store.dispose();
    }

    const reopened = new EmaActivityStore(file);
    try {
      reopened.recordUserInbound({ ...route, nowMs: now + 1000 });
      reopened.commitProactiveDelivery({ ...second, nowMs: now + 2000, messagePreview: "duplicate" });
      reopened.commitProactiveDelivery({ ...second, nowMs: now + 3000, scope: "elsewhere" });
      expect(reopened.listRecentProactiveDeliveries(5, route)).toMatchObject([
        { adapterMessageId: "p2", messagePreview: "下午好", sentAtMs: second.nowMs },
        { adapterMessageId: "p1", messagePreview: "早呀", sentAtMs: first.nowMs },
      ]);
    } finally {
      reopened.dispose();
    }
    expect(snapshot()).toMatchObject({
      exists: true, journalCount: 0,
      deliveryStats: { personaSentTodayCount: 3, targetUnansweredStreak: 0, targetLastSentAtMs: second.nowMs },
    });
  });

  it("does not treat a due historical note as permission, a greeting as a follow-up, or a gate as a post", () => {
    const file = path.join(mkTmpDir(), "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const route = { world: "qqbot", channelId: "qqbot:group:example", scope: "friends" };
    const policy = { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, dailyProactiveCap: 1 };
    restoreFullActivityBackup(file, {
      openLoops: [route.scope, "other"].map(scope => ({
        ...route, id: scope, scope, title: scope, summary: scope, dueAtMs: now - 1, createdAtMs: now - 60_000,
      })),
    });
    const store = new EmaActivityStore(file);
    try {
      const gate = (at: number) => evaluateProactiveOutbound(store, route, { policy }, at);
      expect(gate(now).allow).toBe(true);
      expect(store.listRecentProactiveDeliveries()).toEqual([]);
      store.commitProactiveDelivery({ ...route, adapterMessageId: "confirmed", messagePreview: "你好", nowMs: now });
      store.recordUserInbound({ ...route, nowMs: now + 60_000 });
      expect(evaluateProactiveOutbound(store, route, {
        policy: { timeZone: policy.timeZone, minCooldownMinutes: 90 },
      }, now + 2 * 60_000).reason).toContain("cooldown_active");
      expect(gate(now + 2 * 3600_000).reason).toContain("daily_cap_reached");
      expect(evaluateProactiveOutbound(store, { ...route, scope: "other" }, { policy }, now)
        .reason).toContain("daily_cap_reached");
      expect(gate(now + 12 * 3600_000).reason).toBe("quiet_hours");
      expect(gate(now + 24 * 3600_000).allow).toBe(true);
      expect(store.listRecentProactiveDeliveries()).toMatchObject([{ adapterMessageId: "confirmed", loopId: null }]);
      expect(store.countJournalEntries()).toBe(0);
    } finally {
      store.dispose();
    }
    expect(exportFullActivityBackup(file).openLoops.map(loop => loop.status)).toEqual(["open", "open"]);
  });

  const scope = "qqbot:group:example";
  const route = { world: "qqbot", channelId: scope, scope };
  const hour = 3600_000;

  it.each([
    { unanswered: 2, blockedHours: 8, unlockHours: 24, reason: "allowed_graceful_decay_checkin" },
    { unanswered: 3, blockedHours: 24, unlockHours: 48, reason: "allowed_nightlight_checkin" },
    { unanswered: 4, blockedHours: 48, unlockHours: 72, reason: "allowed_nightlight_checkin" },
    { unanswered: 5, blockedHours: 48, unlockHours: 72, reason: "allowed_nightlight_checkin" },
  ])("allows another check-in after $unlockHours hours for $unanswered unanswered deliveries",
    ({ unanswered, blockedHours, unlockHours, reason }) => {
      const store = new EmaActivityStore(":memory:");
      const lastSent = Date.parse("2026-12-09T10:00:00+08:00");
      const policy = {
        timeZone: "Asia/Shanghai", dailyProactiveCap: 4, maxConsecutiveUnanswered: 2, minCooldownMinutes: 90,
        unansweredDecayHours: 24, nightlightIntervalHours: 48,
      };
      const gate = (at: number) => evaluateProactiveOutbound(store, route, { policy }, at);
      try {
        store.recordUserInbound({ ...route, nowMs: lastSent - 4 * hour });
        for (let i = 0; i < unanswered; i++) {
          store.commitProactiveDelivery({
            ...route, adapterMessageId: "ack-" + i, messagePreview: "早呀", nowMs: lastSent - i * 60_000,
          });
        }
        const unlock = lastSent + unlockHours * hour;
        expect(gate(lastSent + blockedHours * hour)).toMatchObject({
          allow: false, reason: expect.stringContaining("unanswered_suppressed"), nextAllowedAtMs: unlock,
        });
        expect(gate(unlock - 1).allow).toBe(false);
        expect(gate(unlock)).toMatchObject({ allow: true, reason });
      } finally {
        store.dispose();
      }
    },
  );
});

const now = Date.parse("2026-12-13T13:24:25+08:00");
const testPolicy = (policy: Partial<QuietPolicyConfig>, overrides: Record<string, unknown> = {}) =>
  evaluateQuietPolicy({
    nowMs: now,
    scope: "one",
    sentTodayCount: 8,
    lastSentAtMs: now - 60_000,
    consecutiveUnansweredCount: 3,
    lastUserInboundAtMs: null,
    policy: { mode: "enforce", timeZone: "Asia/Shanghai", ...policy },
    ...overrides,
  });

describe("Operator limits are opt-in", () => {
  it("does not add a budget to an ordinary turn or a promise", () => {
    expect(testPolicy({}).allow).toBe(true);
    expect(testPolicy({}, { commitment: true }).allow).toBe(true);
    expect(testPolicy({ minCooldownMinutes: 0 }).allow).toBe(true);
  });
  it("still enforces each configured policy separately", () => {
    expect(testPolicy({ dailyProactiveCap: 0 }).reason).toContain("daily_cap");
    expect(
      testPolicy({ dailyProactiveCap: 0 }, { commitment: true }).allow,
    ).toBe(false);
    expect(testPolicy({ minCooldownMinutes: 90 }).reason).toContain("cooldown");
    expect(testPolicy({ maxConsecutiveUnanswered: 2 }).reason).toContain("unanswered");
  });
  it("keeps rest hours and recipient isolation independent", () => {
    expect(testPolicy({}, { nowMs: Date.parse("2026-12-13T02:00:00+08:00") }).reason).toBe(
      "quiet_hours",
    );
    expect(
      testPolicy({ mode: "advisory" }, { followUp: { id: "other", scope: "elsewhere" } })
        .action,
    ).toBe("drop");
  });
});
