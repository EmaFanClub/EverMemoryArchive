import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUDGET_POLICY,
  EmaBudgetLedger,
  authorizeBudgetSpend,
  type EmaBudgetPolicyConfig,
} from "../src/index.js";
import { getLocalTimeParts } from "../src/local-clock.js";

describe("Dual-track budget, local days and media authorization", () => {
  it("computes exact DST-safe local day boundaries for America/New_York spring-forward (23h) and fall-back (25h)", () => {
    // 2026-03-08 is US Spring Forward (EST UTC-5 -> EDT UTC-4 at 02:00 local)
    // Local noon on 2026-03-08 = 16:00Z; local midnight start = 05:00Z; next day midnight = 04:00Z (23h day!)
    const springNoon = Date.parse("2026-03-08T16:00:00Z");
    const spring = getLocalTimeParts(springNoon, "America/New_York");
    expect(spring.dayStartMs).toBe(Date.parse("2026-03-08T05:00:00Z"));
    expect(spring.dayEndMs).toBe(Date.parse("2026-03-09T04:00:00Z"));
    expect((spring.dayEndMs - spring.dayStartMs) / 3600_000).toBe(23);

    // 2026-11-01 is US Fall Back (EDT UTC-4 -> EST UTC-5 at 02:00 local)
    // Local noon on 2026-11-01 = 17:00Z; local midnight start = 04:00Z; next day midnight = 05:00Z (25h day!)
    const fallNoon = Date.parse("2026-11-01T17:00:00Z");
    const fall = getLocalTimeParts(fallNoon, "America/New_York");
    expect(fall.dayStartMs).toBe(Date.parse("2026-11-01T04:00:00Z"));
    expect(fall.dayEndMs).toBe(Date.parse("2026-11-02T05:00:00Z"));
    expect((fall.dayEndMs - fall.dayStartMs) / 3600_000).toBe(25);
  });

  it("applies a companion's explicit caps at the gate, not a possibly stale Studio snapshot", () => {
    const dir = mkdtempSync(join(tmpdir(), "ema-subject-"));
    const path = join(dir, "budget.sqlite");
    const a = new EmaBudgetLedger(path, { subject: "first" });
    const b = new EmaBudgetLedger(path, { subject: "first" });
    const replacement = new EmaBudgetLedger(path, { subject: "next" });
    try {
      const defaults = { leisureDailyCapUsd: 0.05, leisureMonthlyCapUsd: 0.5 };
      expect(a.updatePolicy({ leisureDailyCapUsd: 0.05 })).toBe(true);
      expect(a.updatePolicy({ leisureDailyCapUsd: 0.05 })).toBe(false);
      b.updatePolicy({ leisureMonthlyCapUsd: 0.1 });
      expect(a.policy({ leisureDailyCapUsd: 1, mode: "text_only" })).toMatchObject({
        mode: "text_only", leisureDailyCapUsd: 0.05, leisureMonthlyCapUsd: 0.1,
      });
      b.updatePolicy({ leisureDailyCapUsd: 0 });
      expect(a.reserveLeisure(defaults, 0.00001, "test", "fixture", "garden")).toBeUndefined();
      const spend = { track: "leisure", category: "world_browse", estimatedUsd: 0.01 } as const;
      expect(authorizeBudgetSpend(spend, defaults, a).allow).toBe(false);
      expect(authorizeBudgetSpend({ ...spend, track: "essential", category: "chat_reply" }, defaults, a).allow).toBe(true);
      expect(replacement.policy(defaults)).toMatchObject(defaults);
      for (const bad of [null, -1, NaN, 1 / 3, Infinity, "0.5", 10001]) {
        expect(() => a.updatePolicy({ leisureDailyCapUsd: bad as number })).toThrow();
      }
      expect(() => a.updatePolicy({ timeZone: "Europe/Paris" })).toThrow();
      expect(a.getSummary(defaults).leisure.dailyCapUsd).toBe(0);
    } finally {
      a.close(); b.close(); replacement.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps leisure holds in the same daily and monthly leisure caps across a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "ema-leisure-budget-"));
    const db = join(dir, "budget.sqlite");
    let now = Date.UTC(2026, 11, 9, 2);
    const options = { now: () => now };
    const policy = { leisureDailyCapUsd: 0.04, leisureMonthlyCapUsd: 0.05 };
    let ledger = new EmaBudgetLedger(db, options);
    try {
      ledger.recordSpend({ track: "essential", category: "chat_reply", costUsd: 1 });
      ledger.recordSpend({ track: "leisure", category: "world_browse", costUsd: 0.01 });
      const id = ledger.reserveLeisure(policy, 0.03, "fixture", "offline", "garden");
      expect(id).toBeTruthy();
      ledger.close(); // No usage: the full reservation must survive.
      ledger = new EmaBudgetLedger(db, options);
      expect(ledger.getSummary(policy).leisure.todayUsd).toBe(0.04);
      expect(ledger.reserveLeisure(policy, 0.000001, "fixture", "offline", "library")).toBeUndefined();
      now += 86_400_000;
      expect(ledger.reserveLeisure(policy, 0.010001, "fixture", "offline", "library")).toBeUndefined();
      ledger.settleLeisure(id!, 0.02, 140, 17, "garden");
      ledger.settleLeisure(id!, 0.001, 1, 1, "garden");
      expect(ledger.listRecentEntries().find((row) => row.id === id)).toMatchObject({
        provider: "fixture", model: "offline", trigger: "idle_wakeup", category: "world_proactive",
        track: "leisure", world: "garden", costUsd: 0.02, promptTokens: 140, responseTokens: 17,
      });
      expect(ledger.getSummary(policy).leisure).toMatchObject({ todayUsd: 0, monthUsd: 0.03 });
      expect(ledger.reserveLeisure(policy, 0.02, "fixture", "offline", "library")).toBeTruthy();
    } finally {
      ledger.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid leisure holds, incomplete usage and attempts to settle unrelated spend", () => {
    const ledger = new EmaBudgetLedger(":memory:");
    try {
      for (const usd of [0, -1, NaN, Infinity]) {
        expect(ledger.reserveLeisure(undefined, usd, "fixture", "offline", "garden")).toBeUndefined();
      }
      expect(ledger.reserveLeisure(undefined, 0.02, "fixture", "offline", "")).toBeUndefined();
      expect(() => ledger.reserveLeisure({ timeZone: "invalid/zone" }, 0.01, "fixture", "offline", "garden")).toThrow();
      expect(ledger.listRecentEntries()).toEqual([]);
      const id = ledger.reserveLeisure(undefined, 0.02, "fixture", "offline", "garden")!;
      const ordinary = ledger.recordSpend({
        track: "leisure", category: "world_proactive", trigger: "idle_wakeup", world: "garden", costUsd: 0.01,
      });
      const before = ledger.listRecentEntries();
      ledger.settleLeisure(ordinary.id, 0.001, 10, 1, "garden");
      ledger.settleLeisure(id, 0.001, 10, 1, "library");
      ledger.settleLeisure(id, NaN, 10, 1, "garden");
      ledger.settleLeisure(id, 0.001, 0, 0, "garden");
      ledger.settleLeisure(id, 0.001, -1, 1, "garden");
      ledger.settleLeisure(id, 0.001, 10, 1.5, "garden");
      expect(ledger.listRecentEntries()).toEqual(before);
    } finally {
      ledger.close();
    }
  });

  it("isolates essential operations from leisure hard caps, enforces per-sense caps, caches repeat calls, and honors one-time approvals", () => {
    const ledger = new EmaBudgetLedger(":memory:");
    const baseMs = Date.UTC(2026, 11, 9, 2, 0); // 10:00 CST
    const policy: EmaBudgetPolicyConfig = {
      ...DEFAULT_BUDGET_POLICY,
      mode: "allowance",
      leisureDailyCapUsd: 0.01,
      leisureMonthlyCapUsd: 0.5,
      maxListenClipsPerDay: 2,
      maxWatchFramesPerDay: 2,
      essentialDailyWarnUsd: 0.02,
    };

    // 1. Spend leisure allowance up to cap ($0.008)
    ledger.recordSpend({
      track: "leisure",
      category: "world_listen_clip",
      world: "bilibili",
      itemId: "BV1song0001",
      modality: "audio_clip",
      audioSeconds: 45,
      costUsd: 0.008,
      createdAtMs: baseMs,
      summary: "听歌切片 1",
      trigger: "idle_wakeup",
    });

    // 2. Another leisure listen ($0.005) exceeds $0.01 daily cap -> BLOCKED with L1 fallback!
    const denied = authorizeBudgetSpend(
      {
        track: "leisure",
        category: "world_listen_clip",
        world: "bilibili",
        itemId: "BV1song0002",
        modality: "audio_clip",
        estimatedUsd: 0.005,
        trigger: "idle_wakeup",
        nowMs: baseMs + 60_000,
      },
      policy,
      ledger,
    );
    expect(denied.allow).toBe(false);
    expect(denied.reason).toContain("leisure_daily_cap_reached");
    expect(denied.fallbackModality).toBe("metadata_only");
    expect(denied.canRequestApproval).toBe(true);

    // 3. Essential chat/memory operations are NEVER blocked even though leisure is capped!
    const essChat = authorizeBudgetSpend(
      {
        track: "essential",
        category: "chat_reply",
        estimatedUsd: 0.05,
        trigger: "user_request",
        nowMs: baseMs + 60_000,
      },
      policy,
      ledger,
    );
    expect(essChat.allow).toBe(true);
    expect(essChat.warning).toBe("essential_daily_warn");

    // 4. Scoped approval ticket unlocks the specific (bilibili, BV1song0002, audio_clip) once
    const req = ledger.createApprovalRequest({
      track: "leisure",
      category: "world_listen_clip",
      world: "bilibili",
      itemId: "BV1song0002",
      modality: "audio_clip",
      estimatedUsd: 0.005,
      reason: denied.reason,
      title: "听歌切片：BV1song0002",
      nowMs: baseMs + 60_000,
    });
    expect(ledger.listPendingApprovals(baseMs + 60_000)).toHaveLength(1);
    ledger.resolveApproval(req.id, "approved", baseMs + 70_000);

    const approved = authorizeBudgetSpend(
      {
        track: "leisure",
        category: "world_listen_clip",
        world: "bilibili",
        itemId: "BV1song0002",
        modality: "audio_clip",
        estimatedUsd: 0.005,
        trigger: "idle_wakeup",
        nowMs: baseMs + 75_000,
      },
      policy,
      ledger,
    );
    expect(approved.allow).toBe(true);
    expect(approved.usedApprovalId).toBe(req.id);

    // Consuming the ticket prevents replay
    ledger.consumeActiveApproval("bilibili", "BV1song0002", "audio_clip", baseMs + 80_000);
    const replay = authorizeBudgetSpend(
      {
        track: "leisure",
        category: "world_listen_clip",
        world: "bilibili",
        itemId: "BV1song0002",
        modality: "audio_clip",
        estimatedUsd: 0.005,
        trigger: "idle_wakeup",
        nowMs: baseMs + 85_000,
      },
      policy,
      ledger,
    );
    expect(replay.allow).toBe(false);

    // 5. Cache hit is ALWAYS free & allowed even when leisure cap is exhausted
    ledger.putCachedMediaSense({
      world: "bilibili",
      itemId: "BV1song0001",
      modality: "audio_clip",
      provider: "penguin-go",
      model: "gemini-4-argon",
      costUsd: 0.005,
      payload: { observation: "钢琴伴奏温柔女声翻唱" },
      nowMs: baseMs,
    });
    const cacheDecision = authorizeBudgetSpend(
      {
        track: "leisure",
        category: "world_listen_clip",
        world: "bilibili",
        itemId: "BV1song0001",
        modality: "audio_clip",
        estimatedUsd: 0.005,
        trigger: "idle_wakeup",
        nowMs: baseMs + 90_000,
      },
      policy,
      ledger,
    );
    expect(cacheDecision.allow).toBe(true);
    expect(cacheDecision.cached).toBe(true);
    expect(cacheDecision.estimatedUsd).toBe(0);

    // 6. Autonomous full-length audio requires approval even under generous cap
    const fullBlocked = authorizeBudgetSpend(
      {
        track: "leisure",
        category: "world_listen_full",
        world: "bilibili",
        itemId: "BV1song9999",
        modality: "audio_full",
        estimatedUsd: 0.018,
        trigger: "idle_wakeup",
        nowMs: baseMs + 95_000,
      },
      { ...policy, leisureDailyCapUsd: 1.0 },
      ledger,
    );
    expect(fullBlocked.allow).toBe(false);
    expect(fullBlocked.reason).toBe("leisure_full_audio_requires_approval");

    // The same expiry boundary applies whether or not anyone checked the dashboard.
    const ticket = (itemId: string) => ledger.createApprovalRequest({ ...req, itemId, nowMs: baseMs + 100_000 });
    const stale = ticket("stale"), listed = ticket("listed"), decline = ticket("decline");
    expect(ledger.resolveApproval(decline.id, "denied", decline.expiresAtMs - 1)?.status).toBe("denied");
    expect(ledger.resolveApproval(stale.id, "approved", stale.expiresAtMs)).toBeNull();
    expect(ledger.getSummary(policy, listed.expiresAtMs).pendingApprovals).toEqual([]);
    expect(ledger.resolveApproval(listed.id, "approved", listed.expiresAtMs)).toBeNull();

    ledger.close();
  });
});

it("enforces atomic single-use approval consumption and locks terminal approval states in EmaBudgetLedger", () => {
  const ledger = new EmaBudgetLedger(":memory:");
  try {
    const req = ledger.createApprovalRequest({
      track: "leisure",
      category: "world_watch_frames",
      world: "bilibili",
      itemId: "video:BV1test",
      modality: "frames",
      estimatedUsd: 0.05,
      reason: "watch",
      title: "Test video",
    });

    const approved = ledger.resolveApproval(req.id, "approved");
    expect(approved?.status).toBe("approved");

    // Terminal state cannot be flipped back to denied
    expect(ledger.resolveApproval(req.id, "denied")).toBeNull();

    // Atomic consumption succeeds exactly once
    const firstConsume = ledger.consumeActiveApproval("bilibili", "video:BV1test", "frames");
    expect(firstConsume?.status).toBe("consumed");
    const secondConsume = ledger.consumeActiveApproval("bilibili", "video:BV1test", "frames");
    expect(secondConsume).toBeNull();

    // Consumed ticket cannot be re-approved
    expect(ledger.resolveApproval(req.id, "approved")).toBeNull();
  } finally {
    ledger.close();
  }
});
