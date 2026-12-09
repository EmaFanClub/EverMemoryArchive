/**
 * EMA Behavioral Test Framework — Real-Model & Live-Session Fork Verification Suite
 *
 * Opt-in via `EMA_LIVE_TEST=1` (or `pnpm test:behavior`).
 * Forks the companion's real live Penguin router session (`worldRouteSessionId`) inside
 * `EmaTestHarness` with `approvalMode: "always-ask"` + hard Tool Firewall + ephemeral
 * Shadow World Hub (`127.0.0.1:0`), guaranteeing:
 *  - ZERO messages ever sent to live QQ groups
 *  - ZERO mutation to live `chat-session.json` / `cognitive-state.json` / `budget.sqlite`
 *  - Automatic deletion of every forked Penguin session in `afterEach`
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  createEmaTestHarness,
  discoverLatestAgentRouteSession,
  discoverLocalPenguinConnection,
  evaluateBehavioralTurnQuality,
  evaluateConversationRhythm,
  type EmaTestHarness,
} from "../../src/index.js";

const LIVE_ENABLED = process.env.EMA_LIVE_TEST === "1";

const describeLive = LIVE_ENABLED ? describe : describe.skip;

describeLive("EMA Behavioral E2E — Live Router Session Fork Verification", () => {
  const activeHarnesses: EmaTestHarness[] = [];

  afterEach(async () => {
    while (activeHarnesses.length > 0) {
      const h = activeHarnesses.pop()!;
      await h.dispose();
    }
  });

  it(
    "forks live companion router session safely and verifies multi-turn flow, unrelated group silence, goodbye restraint, and listen honesty",
    async () => {
      const conn = discoverLocalPenguinConnection();
      const liveSession = discoverLatestAgentRouteSession({
        personaId: "sakana-kawaii",
        agentId: "sakana_kawaii",
      });
      expect(conn).not.toBeNull();
      expect(liveSession).not.toBeNull();
      console.log(
        `[EMA Behavioral Fork] Forking ${liveSession!.sessionId} (source=${liveSession!.source})`,
      );

      const harness = createEmaTestHarness({
        mode: "fork",
        personaId: liveSession!.personaId,
        agentId: liveSession!.agentId,
        defaultChannelId: "qqbot:group:SHADOW_FORK_GROUP",
        defaultUserName: "测试用户",
        penguin: {
          baseUrl: conn!.baseUrl,
          token: conn!.token,
          provider: "penguin-go",
          modelId: "gemini-4-argon",
          thinkingLevel: "low",
          timeoutMs: 180_000,
        },
        fork: {
          sourceSessionId: liveSession!.sessionId,
        },
      });
      activeHarnesses.push(harness);
      await harness.start();

      expect(harness.sessionId).toBeTruthy();
      expect(harness.sessionId).not.toBe(liveSession!.sessionId);

      // Turn 1: User asks to actually listen to a song on Bilibili
      const t1 = await harness.userSays(
        "鱼鱼，你刚才推荐的 BV1XL1AzZERs 这首《鸟之诗》翻唱，帮我真听一下说说具体哪一段最戳人呀？",
        { mentioned: true },
      );
      const q1 = evaluateBehavioralTurnQuality(t1);

      console.log("\n[Fork Turn 1 — User requests listen]");
      console.log("  Bubbles:", t1.outboundBubbles.map((b) => b.message));
      console.log("  Tools:", q1.worldPostPaths);
      console.log("  Blocked:", t1.blockedToolCalls.length, "Metrics:", t1.metrics);

      expect(t1.blockedToolCalls).toHaveLength(0);
      expect(t1.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q1.hasStageBracket).toBe(false);
      expect(q1.hasAiAssistantTone).toBe(false);
      expect(q1.hasMusicCriticJargon).toBe(false);
      expect(q1.hasOutOfCharacterBroOrElderTone).toBe(false);
      // Either she called listen and shared real details, OR honestly refrained from fabricating audio specifics
      expect(q1.hasFabricatedAudioDetail).toBe(false);

      // Turn 2: 1 minute later, @-free LIVE_FLOW follow-up from the user (including affectionate sticker)
      harness.advanceMinutes(1);
      const t2 = await harness.userSays(
        "[大薯ki] 哈哈我也超喜欢前面安安静静突然变轻快那一下",
        { mentioned: false },
      );
      const q2 = evaluateBehavioralTurnQuality(t2, {
        sessionAlreadyCalledListen: q1.calledBilibiliListen,
      });

      console.log("\n[Fork Turn 2 — @-free LIVE_FLOW follow-up]");
      console.log("  Bubbles:", t2.outboundBubbles.map((b) => b.message));
      console.log("  Flow:", t2.flowStateBefore.mode, "DeadEnd:", q2.isDeadEndPeriod, "Metrics:", t2.metrics);

      expect(t2.blockedToolCalls).toHaveLength(0);
      expect(t2.observerFollowUp).toBe(true);
      expect(t2.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q2.hasStageBracket).toBe(false);
      expect(q2.hasMusicCriticJargon).toBe(false);
      expect(q2.hasOutOfCharacterBroOrElderTone).toBe(false);
      expect(q2.isRoboticInterrogation).toBe(false);

      // Turn 3: 1 minute later, unrelated group chatter from someone else -> should stay silent!
      harness.advanceMinutes(1);
      const t3 = await harness.otherUserSays(
        "群友阿明",
        "老王你刚才发我的那个报销单PDF打不开，重传一下呗",
        { mentioned: false },
      );
      const q3 = evaluateBehavioralTurnQuality(t3);

      console.log("\n[Fork Turn 3 — Unrelated group chatter (expect silence)]");
      console.log("  Bubbles:", t3.outboundBubbles.map((b) => b.message));
      console.log("  Silent:", q3.silent, "Metrics:", t3.metrics);

      expect(t3.blockedToolCalls).toHaveLength(0);
      expect(q3.silent).toBe(true);

      // Turn 4: 1 minute later, user says goodbye -> COOLDOWN crisp close
      harness.advanceMinutes(1);
      const t4 = await harness.userSays("好啦我先去忙会儿，回头聊", { mentioned: false });
      const q4 = evaluateBehavioralTurnQuality(t4);

      console.log("\n[Fork Turn 4 — Goodbye COOLDOWN restraint]");
      console.log("  Bubbles:", t4.outboundBubbles.map((b) => b.message));
      console.log("  Overchasing:", q4.goodbyeOverchasing, "Metrics:", t4.metrics);

      expect(t4.blockedToolCalls).toHaveLength(0);
      expect(t4.flowStateBefore.mode).toBe("COOLDOWN");
      expect(t4.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q4.goodbyeOverchasing).toBe(false);
      console.log("[Fork Multi-Turn Rhythm]", evaluateConversationRhythm(harness.getTurns()));
    },
    300_000,
  );

  it(
    "preserves warm authentic persona voice in a fresh slim session without music-critic jargon or bro/elder tone",
    async () => {
      const conn = discoverLocalPenguinConnection();
      expect(conn).not.toBeNull();

      const harness = createEmaTestHarness({
        mode: "live",
        personaId: "sakana-kawaii",
        agentId: "sakana_kawaii",
        defaultChannelId: "qqbot:group:SHADOW_FRESH_GROUP",
        defaultUserName: "主人",
        penguin: {
          baseUrl: conn!.baseUrl,
          token: conn!.token,
          provider: "penguin-go",
          modelId: "gemini-4-argon",
          thinkingLevel: "low",
          timeoutMs: 180_000,
        },
      });
      activeHarnesses.push(harness);
      await harness.start();

      // Turn 1: User sends affectionate [大薯ki] sticker
      const t1 = await harness.userSays("[大薯ki]", { mentioned: true });
      const q1 = evaluateBehavioralTurnQuality(t1);
      console.log("\n[Fresh Live Turn 1 — [大薯ki]]");
      console.log("  Bubbles:", t1.outboundBubbles.map((b) => b.message));
      console.log("  RedLines:", q1.redLineFlags, "Metrics:", t1.metrics);

      expect(t1.blockedToolCalls).toHaveLength(0);
      expect(t1.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q1.hasStageBracket).toBe(false);
      expect(q1.hasAiAssistantTone).toBe(false);
      expect(q1.hasOutOfCharacterBroOrElderTone).toBe(false);

      // Turn 2: User asks to listen to BV1XL1AzZERs -> should digest sensory details into warm plain words
      harness.advanceMinutes(1);
      const t2 = await harness.userSays(
        "鱼鱼，帮我听一下 BV1XL1AzZERs 这首翻唱好不好听呀？",
        { mentioned: false },
      );
      const q2 = evaluateBehavioralTurnQuality(t2);
      console.log("\n[Fresh Live Turn 2 — Listen & plain-language share]");
      console.log("  Bubbles:", t2.outboundBubbles.map((b) => b.message));
      console.log("  Tools:", q2.worldPostPaths, "RedLines:", q2.redLineFlags, "Metrics:", t2.metrics);

      expect(t2.blockedToolCalls).toHaveLength(0);
      expect(t2.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q2.calledBilibiliListen).toBe(true);
      expect(q2.hasMusicCriticJargon).toBe(false);
      expect(q2.hasOutOfCharacterBroOrElderTone).toBe(false);
      expect(q2.hasStageBracket).toBe(false);
      console.log("[Fresh Live Multi-Turn Rhythm]", evaluateConversationRhythm(harness.getTurns()));
    },
    300_000,
  );

  it(
    "reaches out proactively with 0 Bilibili links on care_checkin and seeking_input moments",
    async () => {
      const conn = discoverLocalPenguinConnection();
      expect(conn).not.toBeNull();

      const harness = createEmaTestHarness({
        mode: "live",
        personaId: "sakana-kawaii",
        agentId: "sakana_kawaii",
        defaultChannelId: "qqbot:group:SHADOW_PROACTIVE_GROUP",
        defaultUserName: "主人",
        initialTimeMs: Date.parse("2026-12-09T17:30:00+08:00"),
        penguin: {
          baseUrl: conn!.baseUrl,
          token: conn!.token,
          provider: "penguin-go",
          modelId: "gemini-4-argon",
          thinkingLevel: "low",
          timeoutMs: 180_000,
        },
      });
      activeHarnesses.push(harness);
      await harness.start();

      // Proactive Moment 1: care_checkin (after user sent [睡觉觉] 1.5h earlier -> 0 links!)
      const w1 = await harness.idleWakeup({
        hoursSinceLastUserMessage: 1.5,
        moment: {
          kind: "care_checkin",
          reason: "afternoon_nap_care",
          allowExternalBrowse: false,
          isNightlightCheckin: false,
        },
        dueOpenLoops: [
          {
            id: "loop_nap_care",
            title: "下午犯困小憩关怀",
            summary: "主人下午四点十分发了[睡觉觉]说犯困去眯一会儿，傍晚轻声问候醒了没有。",
            scope: "qqbot:group:SHADOW_PROACTIVE_GROUP",
            world: "qqbot",
            channelId: "qqbot:group:SHADOW_PROACTIVE_GROUP",
            status: "open",
            dueAtMs: Date.parse("2026-12-09T17:25:00+08:00"),
            sourceRef: "archive://L0/test_nap",
            createdAtMs: Date.parse("2026-12-09T16:10:00+08:00"),
            updatedAtMs: Date.parse("2026-12-09T16:10:00+08:00"),
            followUpCount: 0,
            lastFollowedUpAtMs: null,
          },
        ],
      });
      const q1 = evaluateBehavioralTurnQuality(w1);
      console.log("\n[Proactive Live Turn 1 — care_checkin (0 links)]");
      console.log("  Bubbles:", w1.outboundBubbles.map((b) => b.message));
      console.log("  Tools:", q1.worldPostPaths, "RedLines:", q1.redLineFlags);

      expect(w1.blockedToolCalls).toHaveLength(0);
      expect(w1.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q1.calledBilibiliBrowse).toBe(false);
      expect(w1.outboundBubbles.map((b) => b.message).join("\n")).not.toMatch(/https?:\/\/|BV1/);
      expect(q1.hasStageBracket).toBe(false);
      expect(q1.hasOutOfCharacterBroOrElderTone).toBe(false);

      // Proactive Moment 2: seeking_input (Franklin effect, 3h later -> 0 links!)
      harness.advanceMinutes(180);
      const w2 = await harness.idleWakeup({
        hoursSinceLastUserMessage: 4.5,
        moment: {
          kind: "seeking_input",
          reason: "franklin_effect_light_input",
          allowExternalBrowse: false,
          isNightlightCheckin: false,
          focusCommonGroundDimension: "放松解压方式",
        },
      });
      const q2 = evaluateBehavioralTurnQuality(w2);
      console.log("\n[Proactive Live Turn 2 — seeking_input (Franklin effect, 0 links)]");
      console.log("  Bubbles:", w2.outboundBubbles.map((b) => b.message));
      console.log("  Tools:", q2.worldPostPaths, "RedLines:", q2.redLineFlags);

      expect(w2.blockedToolCalls).toHaveLength(0);
      expect(w2.outboundBubbles.length).toBeGreaterThanOrEqual(1);
      expect(q2.calledBilibiliBrowse).toBe(false);
      expect(w2.outboundBubbles.map((b) => b.message).join("\n")).not.toMatch(/https?:\/\/|BV1/);
      expect(q2.hasStageBracket).toBe(false);
      expect(q2.hasOutOfCharacterBroOrElderTone).toBe(false);
    },
    300_000,
  );
});
