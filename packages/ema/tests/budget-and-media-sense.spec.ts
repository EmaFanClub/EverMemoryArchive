import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUDGET_POLICY,
  EmaBudgetLedger,
  EmaConversationFlowTracker,
  authorizeBudgetSpend,
  createInitialPersonalityTemplate,
  formatFlowStateXml,
  renderCompanionAgentsMd,
  type EmaBudgetPolicyConfig,
} from "../src/index.js";

describe("Dual-Track Budget Ledger, Gate & Bilibili Watch/Listen Senses", () => {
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
      expect(a.reserveLeisure(defaults, 0.00001, "test", "fixture")).toBeUndefined();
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
      const id = ledger.reserveLeisure(policy, 0.03, "fixture", "offline");
      expect(id).toBeTruthy();
      ledger.close(); // No usage: the full reservation must survive.
      ledger = new EmaBudgetLedger(db, options);
      expect(ledger.getSummary(policy).leisure.todayUsd).toBe(0.04);
      expect(ledger.reserveLeisure(policy, 0.000001, "fixture", "offline")).toBeUndefined();
      now += 86_400_000;
      expect(ledger.reserveLeisure(policy, 0.010001, "fixture", "offline")).toBeUndefined();
      ledger.settleLeisure(id!, 0.02, 140, 17);
      ledger.settleLeisure(id!, 0.001, 1, 1);
      expect(ledger.listRecentEntries().find((row) => row.id === id)).toMatchObject({
        provider: "fixture", model: "offline", trigger: "idle_wakeup", category: "world_proactive",
        track: "leisure", costUsd: 0.02, promptTokens: 140, responseTokens: 17,
      });
      expect(ledger.getSummary(policy).leisure).toMatchObject({ todayUsd: 0, monthUsd: 0.03 });
      expect(ledger.reserveLeisure(policy, 0.02, "fixture", "offline")).toBeTruthy();
    } finally {
      ledger.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid leisure holds, incomplete usage and attempts to settle unrelated spend", () => {
    const ledger = new EmaBudgetLedger(":memory:");
    try {
      for (const usd of [0, -1, NaN, Infinity]) {
        expect(ledger.reserveLeisure(undefined, usd, "fixture", "offline")).toBeUndefined();
      }
      expect(() => ledger.reserveLeisure({ timeZone: "invalid/zone" }, 0.01, "fixture", "offline")).toThrow();
      expect(ledger.listRecentEntries()).toEqual([]);
      const id = ledger.reserveLeisure(undefined, 0.02, "fixture", "offline")!;
      const ordinary = ledger.recordSpend({
        track: "leisure", category: "world_proactive", trigger: "idle_wakeup", world: "hd0", costUsd: 0.01,
      });
      const before = ledger.listRecentEntries();
      ledger.settleLeisure(ordinary.id, 0.001, 10, 1);
      ledger.settleLeisure(id, NaN, 10, 1);
      ledger.settleLeisure(id, 0.001, 0, 0);
      ledger.settleLeisure(id, 0.001, -1, 1);
      ledger.settleLeisure(id, 0.001, 10, 1.5);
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

  it("tracks AMBIENT -> WARMING_UP -> LIVE_FLOW -> COOLDOWN transitions without turning inferred topics into permanent profile rules", () => {
    const tracker = new EmaConversationFlowTracker({ liveFlowWindowMs: 8 * 60_000 });
    const t0 = Date.UTC(2026, 11, 9, 4, 0);

    expect(tracker.getSnapshot("qqbot", "qqbot:group:G1", t0).mode).toBe("AMBIENT");

    // 1. First user message -> WARMING_UP
    const s1 = tracker.recordUserTurn({
      world: "qqbot",
      channelId: "qqbot:group:G1",
      text: "刚听完那首鸟之诗",
      nowMs: t0,
    });
    expect(s1.mode).toBe("WARMING_UP");
    expect(s1.turnsInBurst).toBe(1);

    // 2. Companion replies, user replies 20s later -> LIVE_FLOW with high engagement
    tracker.recordCompanionTurn({ world: "qqbot", channelId: "qqbot:group:G1", nowMs: t0 + 5_000 });
    const s2 = tracker.recordUserTurn({
      world: "qqbot",
      channelId: "qqbot:group:G1",
      text: "对对22秒突然转电音超好听",
      nowMs: t0 + 25_000,
    });
    expect(s2.mode).toBe("LIVE_FLOW");
    expect(s2.lastUserReplyLatencySec).toBe(20);
    expect(s2.engagement).toBe("high");
    expect(formatFlowStateXml(s2)).toContain('mode="LIVE_FLOW"');

    // 3. Explicit goodbye -> COOLDOWN (closing)
    const s3 = tracker.recordUserTurn({
      world: "qqbot",
      channelId: "qqbot:group:G1",
      text: "好啦先去忙了回头聊",
      nowMs: t0 + 40_000,
    });
    expect(s3.mode).toBe("COOLDOWN");
    expect(s3.engagement).toBe("closing");

    // 4. After cooldown expires -> returns to AMBIENT
    expect(tracker.getSnapshot("qqbot", "qqbot:group:G1", t0 + 35 * 60_000).mode).toBe("AMBIENT");

    const personality = createInitialPersonalityTemplate({ name: "Test" });
    const profile = { protagonistName: "Visitor" };
    const stale = {
      ...profile, relationshipPlaybook: ["not a trait"],
      softThreads: [{ topic: "not a trait", context: "inferred" }],
      commonGround: { explored: [{ dimension: "not a trait", summary: "old topic" }] },
    };
    expect(renderCompanionAgentsMd(personality, [], stale)).toBe(renderCompanionAgentsMd(personality, [], profile));
  });
});
