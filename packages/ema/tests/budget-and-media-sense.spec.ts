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

    ledger.close();
  });

  it("tracks AMBIENT -> WARMING_UP -> LIVE_FLOW -> COOLDOWN transitions and renders relationshipPlaybook & softThreads inside AGENTS.md Section 7", () => {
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

    // 5. AGENTS.md renders playbook & softThreads inside Section 7 without altering pre-Section-7 prefix
    const personality = createInitialPersonalityTemplate("大肥鱼", "主人");
    const mdWithout = renderCompanionAgentsMd(personality, [], { protagonistName: "主人" });
    const mdWith = renderCompanionAgentsMd(personality, [], {
      protagonistName: "主人",
      relationshipPlaybook: ["聊真实听过的翻唱编曲细节时主人最接得住"],
      softThreads: [{ topic: "鸟之诗翻唱", context: "主人很喜欢钢琴转电音的反差感" }],
    });
    expect(mdWith.slice(0, mdWith.indexOf("## 7."))).toBe(mdWithout.slice(0, mdWithout.indexOf("## 7.")));
    expect(mdWith).toContain("Social Chemistry Playbook");
    expect(mdWith).toContain("聊真实听过的翻唱编曲细节时主人最接得住");
    expect(mdWith).toContain("Soft Threads & Callbacks");
    expect(mdWith).toContain("鸟之诗翻唱");
  });
});
