import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { DatabaseSync } from "node:sqlite";
import { EmaActivityStore, evaluateProactiveOutbound } from "@prism-shadow/ema-action/delivery-store.js";
import {
  exportFullActivityBackup,
  readActivityStoreSnapshot,
  restoreFullActivityBackup,
} from "@prism-shadow/EverMemoryArchive/management/activity-archive";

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

const clock = (nowMs: number) => ({ nowMs, ...getLocalTimeParts(nowMs, "Asia/Shanghai") });

describe("Committed delivery and activity history", () => {
  it("keeps late receipts and out-of-order inbound on their exact route, even after reopening", () => {
    const file = path.join(mkTmpDir(), "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const route = { world: "qqbot", channelId: "qqbot:c2c:example", scope: "friends" };
    const day = getLocalTimeParts(now, "Asia/Shanghai");
    const snapshot = () => readActivityStoreSnapshot(file, day.dayStartMs, day.dayEndMs, route);
    expect(snapshot()).toBeUndefined();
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
      expect(snapshot()!.deliveryStats).toMatchObject({
        personaSentTodayCount: 2, targetLastSentAtMs: second.nowMs,
        targetLastInboundAtMs: now - 2000, targetUnansweredStreak: 1,
      });
      store.recordUserInbound({ ...route, nowMs: second.nowMs });
      expect(snapshot()!.deliveryStats.targetUnansweredStreak).toBe(0);
    } finally {
      store.dispose();
    }

    const reopened = new EmaActivityStore(file);
    try {
      reopened.recordUserInbound({ ...route, nowMs: now + 1000 });
      reopened.commitProactiveDelivery({ ...second, nowMs: now + 2000, messagePreview: "duplicate" });
      reopened.commitProactiveDelivery({ ...second, nowMs: now + 3000, scope: "elsewhere" });
      using db = new DatabaseSync(file, { readOnly: true });
      expect(db.prepare("SELECT adapter_message_id AS adapterMessageId, message_preview AS messagePreview, sent_at_ms AS sentAtMs " +
        "FROM proactive_deliveries WHERE world=? AND channel_id=? AND scope=? ORDER BY sent_at_ms DESC")
        .all(route.world, route.channelId, route.scope)).toMatchObject([
        { adapterMessageId: "p2", messagePreview: "下午好", sentAtMs: second.nowMs },
        { adapterMessageId: "p1", messagePreview: "早呀", sentAtMs: first.nowMs },
      ]);
    } finally {
      reopened.dispose();
    }
    expect(snapshot()).toMatchObject({
      journalCount: 0,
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
      const gate = (at: number) => evaluateProactiveOutbound(store, route, { policy }, clock(at));
      expect(gate(now).allow).toBe(true);
      using db = new DatabaseSync(file, { readOnly: true });
      const acknowledgements = db.prepare("SELECT adapter_message_id AS adapterMessageId, loop_id AS loopId FROM proactive_deliveries");
      expect(acknowledgements.all()).toEqual([]);
      store.commitProactiveDelivery({ ...route, adapterMessageId: "confirmed", messagePreview: "你好", nowMs: now });
      store.recordUserInbound({ ...route, nowMs: now + 60_000 });
      expect(evaluateProactiveOutbound(store, route, {
        policy: { timeZone: policy.timeZone, minCooldownMinutes: 90 },
      }, clock(now + 2 * 60_000)).reason).toContain("cooldown_active");
      expect(gate(now + 2 * 3600_000).reason).toContain("daily_cap_reached");
      expect(evaluateProactiveOutbound(store, { ...route, scope: "other" }, { policy }, clock(now))
        .reason).toContain("daily_cap_reached");
      expect(gate(now + 12 * 3600_000).reason).toBe("quiet_hours");
      expect(gate(now + 24 * 3600_000).allow).toBe(true);
      expect(acknowledgements.all()).toMatchObject([{ adapterMessageId: "confirmed", loopId: null }]);
      expect(exportFullActivityBackup(file).dreamJournal).toEqual([]);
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
      const gate = (at: number) => evaluateProactiveOutbound(store, route, { policy }, clock(at));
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
