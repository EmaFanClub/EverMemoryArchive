import { describe, expect, it } from "vitest";
import {
  BilibiliWorld,
  DEFAULT_BUDGET_POLICY,
  EmaBudgetLedger,
  EmaConversationFlowTracker,
  SimpleEmaRouter,
  authorizeBudgetSpend,
  computeActualTokenCostUsd,
  createInitialPersonalityTemplate,
  estimateMediaSenseCostUsd,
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

  it("gates BilibiliWorld listen/watch actions with graceful L1 fallback, caching, and dual-track spend recording", async () => {
    const ledger = new EmaBudgetLedger(":memory:");
    let policy: EmaBudgetPolicyConfig = {
      ...DEFAULT_BUDGET_POLICY,
      mode: "allowance",
      leisureDailyCapUsd: 0.05,
      audioModel: "gemini-4-argon",
    };

    const router = new SimpleEmaRouter();
    const world = new BilibiliWorld({ dbPath: ":memory:", passive: true });
    let listenCalls = 0;
    let inspectCalls = 0;
    world.attachBudgetRuntime({
      getLedger: () => ledger,
      getPolicy: () => policy,
      videoInspector: async ({ bvid }) => {
        inspectCalls += 1;
        return {
          success: true,
          authenticated: true,
          modality: "metadata_only",
          bvid,
          url: `https://www.bilibili.com/video/${bvid}`,
          metadata: {
            bvid,
            url: `https://www.bilibili.com/video/${bvid}`,
            title: "《鸟之诗》温柔钢琴翻唱",
            author: "星海音乐屋",
            desc: "深夜钢琴翻唱版",
            tname: "翻唱",
            durationSec: 245,
            tags: ["鸟之诗", "翻唱"],
            stats: { view: 12000, like: 900 },
            topComments: [{ author: "听众A", content: "副歌转调好温柔" }],
            hasAudioStream: true,
          },
          message: "inspected",
        };
      },
      videoListener: async ({ bvid, modality, clipSeconds }) => {
        listenCalls += 1;
        const est = estimateMediaSenseCostUsd({
          modality,
          modelId: policy.audioModel,
          audioSeconds: clipSeconds,
        });
        return {
          success: true,
          authenticated: true,
          modality,
          bvid,
          url: `https://www.bilibili.com/video/${bvid}`,
          provider: "penguin-go",
          model: "gemini-4-argon",
          audioSeconds: clipSeconds ?? 45,
          promptTokens: 1600,
          responseTokens: 180,
          costUsd: est,
          observation: "纯钢琴伴奏搭配轻柔通透的女声，节奏舒缓，副歌情绪渐进非常治愈。",
          honestyHint: "已真实听过 45 秒音频。",
          message: "listened",
        };
      },
    });

    const handle = world.start({
      router,
      registry: {
        register: () => ({ dispose: () => {} }),
        get: () => undefined,
        list: () => [],
      } as any,
      batcher: { push: () => {}, onBatch: () => ({ dispose: () => {} }) } as any,
    });

    // 1. First listen succeeds, records leisure spend & caches result
    const res1 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bvid: "BV1XL1AzZERs", mode: "clip", clipSeconds: 45, trigger: "idle_wakeup" }),
    })) as any;
    expect(res1.success).toBe(true);
    expect(res1.result.modality).toBe("audio_clip");
    expect(listenCalls).toBe(1);

    // 2. Second listen on same BV hits cache -> 0 new listen calls, 0 extra cost!
    const res2 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bvid: "BV1XL1AzZERs", mode: "clip", clipSeconds: 45, trigger: "idle_wakeup" }),
    })) as any;
    expect(res2.result.cached).toBe(true);
    expect(listenCalls).toBe(1);

    // 3. Switch policy to `text_only` -> new BV listen degrades gracefully to L1 metadata_only + creates approval request
    policy = { ...policy, mode: "text_only" };
    const res3 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bvid: "BV1NewSong99", mode: "clip", trigger: "idle_wakeup" }),
    })) as any;
    expect(res3.result.modality).toBe("metadata_only");
    expect(res3.result.budgetDecision.reason).toBe("policy_text_only");
    expect(res3.result.approvalRequestId).toBeTruthy();
    expect(res3.result.honestyHint).toContain("严禁声称听过旋律");
    expect(inspectCalls).toBe(1);

    // 4. User-requested listen (`trigger: "user_request"`) bills to `essential` track and succeeds even in `text_only` mode!
    const res4 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bvid: "BV1UserAsk88", mode: "clip", trigger: "user_request" }),
    })) as any;
    expect(res4.result.modality).toBe("audio_clip");
    expect(listenCalls).toBe(2);

    const summary = ledger.getSummary(policy);
    expect(summary.essential.todayUsd).toBeGreaterThan(0);
    expect(summary.leisure.todayUsd).toBeGreaterThan(0);
    expect(summary.pendingApprovals).toHaveLength(1);

    handle.dispose();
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

  it("tracks consecutive companion questions and emits questionThrottle XML attribute with AMBIENT timeout reset", () => {
    const tracker = new EmaConversationFlowTracker({
      liveFlowWindowMs: 8 * 60_000,
      burstResetGapMs: 20 * 60_000,
    });
    const t0 = Date.UTC(2026, 11, 11, 2, 0);

    // 1. User starts conversation -> allow_light_topic
    const u1 = tracker.recordUserTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      text: "刚下班好累",
      nowMs: t0,
    });
    expect(u1.consecutiveCompanionQuestions).toBe(0);
    expect(formatFlowStateXml(u1)).toContain('consecutiveQuestions="0"');
    expect(formatFlowStateXml(u1)).toContain('questionThrottle="allow_light_topic"');

    // 2. Companion sends 2 bubbles ending with a question -> consecutiveQuestions=1 & avoid_closing_question
    const c1 = tracker.recordCompanionTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      texts: ["辛苦啦", "今晚想吃点什么热乎的呀？」"],
      nowMs: t0 + 5_000,
    });
    expect(c1.consecutiveCompanionQuestions).toBe(1);
    expect(formatFlowStateXml(c1)).toContain('consecutiveQuestions="1"');
    expect(formatFlowStateXml(c1)).toContain('questionThrottle="avoid_closing_question"');

    // 3. User replies quickly, companion asks another question -> consecutiveQuestions=2
    const u2 = tracker.recordUserTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      text: "想喝热汤",
      nowMs: t0 + 20_000,
    });
    expect(u2.consecutiveCompanionQuestions).toBe(1);
    const c2 = tracker.recordCompanionTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      text: "排骨汤还是番茄蛋汤?",
      nowMs: t0 + 25_000,
    });
    expect(c2.consecutiveCompanionQuestions).toBe(2);

    // 4. Companion replies with a non-question statement -> resets to 0 & allow_light_topic
    const c3 = tracker.recordCompanionTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      texts: ["番茄蛋汤最省事啦", "趁热喝最舒服"],
      nowMs: t0 + 40_000,
    });
    expect(c3.consecutiveCompanionQuestions).toBe(0);
    expect(formatFlowStateXml(c3)).toContain('consecutiveQuestions="0"');
    expect(formatFlowStateXml(c3)).toContain('questionThrottle="allow_light_topic"');

    // 5. Companion asks a question, then AMBIENT timeout elapses -> resets to 0
    tracker.recordCompanionTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      text: "味道不错吧？",
      nowMs: t0 + 50_000,
    });
    const afterTimeout = tracker.getSnapshot("qqbot", "qqbot:c2c:q1", t0 + 30 * 60_000);
    expect(afterTimeout.mode).toBe("AMBIENT");
    expect(afterTimeout.consecutiveCompanionQuestions).toBe(0);

    // 6. COOLDOWN forces questionThrottle="avoid_closing_question" even when consecutiveQuestions=0
    const uCool = tracker.recordUserTurn({
      world: "qqbot",
      channelId: "qqbot:c2c:q1",
      text: "好啦先去忙了",
      nowMs: t0 + 31 * 60_000,
    });
    expect(uCool.mode).toBe("COOLDOWN");
    expect(formatFlowStateXml(uCool)).toContain('questionThrottle="avoid_closing_question"');
  });

  it("prices cachedTokens at cacheReadUsdPerMtok discount and covers expanded model pricing table", () => {
    // 1. deepseek-flash: 1M uncached input ($0.285714) vs 1M cached input ($0.005714) + 1M output ($1.142857)
    const uncachedCost = computeActualTokenCostUsd({
      modelId: "deepseek-flash",
      promptTokens: 1_000_000,
      cachedTokens: 0,
      responseTokens: 0,
    });
    const cachedCost = computeActualTokenCostUsd({
      modelId: "deepseek-flash",
      promptTokens: 0,
      cachedTokens: 1_000_000,
      responseTokens: 0,
    });
    expect(uncachedCost).toBeCloseTo(0.285714, 6);
    expect(cachedCost).toBeCloseTo(0.005714, 6);
    expect(cachedCost).toBeLessThan(uncachedCost * 0.05);

    const mixedCost = computeActualTokenCostUsd({
      modelId: "deepseek-flash",
      promptTokens: 500_000,
      cachedTokens: 500_000,
      responseTokens: 250_000,
    });
    expect(mixedCost).toBeCloseTo(
      0.5 * 0.285714 + 0.5 * 0.005714 + 0.25 * 1.142857,
      6,
    );

    // 2. Newly added models in pricing table resolve distinct rates (not fallback $1.5 / $7.5)
    const hydrogenCost = computeActualTokenCostUsd({
      modelId: "gemini-4-hydrogen",
      promptTokens: 1_000_000,
      cachedTokens: 1_000_000,
      responseTokens: 1_000_000,
    });
    expect(hydrogenCost).toBeCloseTo(1.25 + 0.125 + 7.5, 6);

    const kimiCost = computeActualTokenCostUsd({
      modelId: "kimi-k3.1-pro",
      promptTokens: 1_000_000,
      cachedTokens: 1_000_000,
      responseTokens: 1_000_000,
    });
    expect(kimiCost).toBeCloseTo(1.0 + 0.15 + 4.5, 6);

    const gptSolCost = computeActualTokenCostUsd({
      modelId: "gpt-5.6-sol",
      promptTokens: 1_000_000,
      cachedTokens: 1_000_000,
      responseTokens: 1_000_000,
    });
    expect(gptSolCost).toBeCloseTo(2.0 + 0.2 + 12.0, 6);

    const dsV4FlashCost = computeActualTokenCostUsd({
      modelId: "deepseek-v4-flash",
      promptTokens: 1_000_000,
      cachedTokens: 1_000_000,
      responseTokens: 1_000_000,
    });
    expect(dsV4FlashCost).toBeCloseTo(0.285714 + 0.028571 + 1.142857, 6);

    // 3. Non-finite / NaN / negative token counts never produce NaN
    const nanSafeCost = computeActualTokenCostUsd({
      modelId: "deepseek-flash",
      promptTokens: Number.NaN,
      cachedTokens: Number.POSITIVE_INFINITY,
      responseTokens: -500,
    });
    expect(Number.isFinite(nanSafeCost)).toBe(true);
    expect(nanSafeCost).toBe(0);
  });
});
