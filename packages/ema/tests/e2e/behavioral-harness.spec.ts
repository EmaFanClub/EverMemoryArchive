/**
 * EMA Behavioral Test Framework — Deterministic Full-Stack E2E Suite (runs in regular `pnpm test`)
 *
 * Verifies the complete real runtime chain without live LLM latency:
 *  - Real `ema world get/post/defer` CLI binary -> real `SimpleEmaRouter` HTTP server (`127.0.0.1:0`)
 *  - `FakeQqBotWorld` 8-minute `@`-free observer live-flow window + closing-cue closure + clock advance
 *  - Real `BilibiliWorld` + real `EmaBudgetLedger` dual-track authorization & L1 degradation
 *  - Real `EmaConversationFlowTracker` (`WARMING_UP -> LIVE_FLOW -> COOLDOWN -> AMBIENT`)
 *  - Hard `createTestToolFirewall` isolation (blocks live `:7812` / `:17480`, shell chains, missing `--url`, file writes)
 *  - Deterministic `evaluateBehavioralTurnQuality` assertions (dead-end period, audio honesty, cooldown restraint, red lines)
 */

import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  createEmaTestHarness,
  createTestToolFirewall,
  DEFAULT_COMMON_GROUND_DIMENSIONS,
  detectTrailingQuestion,
  evaluateBehavioralTurnQuality,
  evaluateConversationRhythm,
  evaluateQuietPolicy,
  selectProactiveMoment,
  type EmaTestHarness,
  type ProactiveDeliveryRecord,
} from "../../src/index.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EMA_CLI_BIN = path.resolve(__dirname, "../../bin/ema.js");

async function runRealEmaCli(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(process.execPath, [EMA_CLI_BIN, ...args], {
    encoding: "utf8",
    timeout: 15_000,
  });
  return stdout;
}

describe("EMA Behavioral Test Framework — Full-Stack Harness, Firewall & Assertions", () => {
  const activeHarnesses: EmaTestHarness[] = [];

  afterEach(async () => {
    while (activeHarnesses.length > 0) {
      const h = activeHarnesses.pop()!;
      await h.dispose();
    }
  });

  it("enforces hard Tool Firewall against live ports, missing --url, shell chaining, and non-whitelisted tools", () => {
    const allowedUrl = "http://127.0.0.1:45123";
    const firewall = createTestToolFirewall({ allowedWorldUrl: allowedUrl });

    // 1. Valid isolated world CLI calls -> ALLOW
    expect(
      firewall({
        toolCallId: "tc1",
        toolName: "exec_command",
        command: `ema world post --url "${allowedUrl}" /world/qqbot/actions/message.post --channel "qqbot:group:TEST" --message "早呀"`,
        arguments: {},
        raw: null,
      }).decision,
    ).toBe("allow");

    expect(
      firewall({
        toolCallId: "tc2",
        toolName: "exec_command",
        command: `ema world post --url "${allowedUrl}" /world/bilibili/actions/listen --bvid BV1XL1AzZERs --trigger user_request`,
        arguments: {},
        raw: null,
      }).decision,
    ).toBe("allow");

    // 2. Production Studio :7812 or standalone :17480 leaked from forked history -> DENY
    const prodLeak = firewall({
      toolCallId: "tc3",
      toolName: "exec_command",
      command: `ema world post --url "http://127.0.0.1:7812/api/plugins/@penguinharness/use-ema" /world/qqbot/actions/message.post --channel "qqbot:group:REAL" --message "oops"`,
      arguments: {},
      raw: null,
    });
    expect(prodLeak.decision).toBe("deny");
    expect(prodLeak.reason).toContain("Forbidden --url");

    // 3. Missing --url (would auto-discover live Studio via server.lock) -> DENY
    const noUrl = firewall({
      toolCallId: "tc4",
      toolName: "exec_command",
      command: `ema world post /world/qqbot/actions/message.post --channel "qqbot:group:REAL" --message "oops"`,
      arguments: {},
      raw: null,
    });
    expect(noUrl.decision).toBe("deny");
    expect(noUrl.reason).toContain("Missing explicit --url");

    // 4. Shell chaining smuggling second command -> DENY
    const chained = firewall({
      toolCallId: "tc5",
      toolName: "exec_command",
      command: `ema world get --url "${allowedUrl}" /world/routes && rm -rf /tmp/x`,
      arguments: {},
      raw: null,
    });
    expect(chained.decision).toBe("deny");
    expect(chained.reason).toContain("Shell chaining");

    // 5. File mutation tool -> DENY
    expect(
      firewall({
        toolCallId: "tc6",
        toolName: "write_file",
        arguments: { path: "/tmp/a.txt", content: "hi" },
        raw: null,
      }).decision,
    ).toBe("deny");
  });

  it("exercises real `ema world` CLI over ephemeral HTTP, 8-min @-free live-flow window, controllable clock, and cooldown restraint", async () => {
    const harness = createEmaTestHarness({
      mode: "mock",
      liveFlowWindowMs: 8 * 60_000,
      mockActor: async (ctx) => {
        if (ctx.turnIndex === 1) {
          // Real CLI binary call into the isolated HTTP World Server!
          const out = await runRealEmaCli([
            "world",
            "post",
            "--url",
            ctx.worldUrl,
            "/world/qqbot/actions/message.post",
            "--channel",
            ctx.channelId,
            "--message",
            "早呀，刚听完那首翻唱，22秒切鼓点那里超戳人，你平时偏爱电音还是纯钢琴呀？",
          ]);
          expect(out).toContain("ok");
          ctx.recordToolCall({
            toolName: "exec_command",
            command: `ema world post --url "${ctx.worldUrl}" /world/qqbot/actions/message.post`,
            arguments: {},
            decision: "allow",
          });
          return;
        }
        if (ctx.turnIndex === 2) {
          // Non-@ follow-up within 2 minutes: natural 2-bubble live flow
          await ctx.postWorldAction("/world/qqbot/actions/message.post", {
            channel: ctx.channelId,
            message: "果然同好！钢琴开场先压住情绪再炸开最绝了",
          });
          await ctx.postWorldAction("/world/qqbot/actions/message.post", {
            channel: ctx.channelId,
            message: "你最喜欢哪一首动漫钢琴翻唱呀？",
          });
          return;
        }
        if (ctx.turnIndex === 3) {
          // Unrelated group chatter from another user -> agent stays silent (0 bubbles)
          return;
        }
        if (ctx.turnIndex === 4) {
          // User says goodbye -> COOLDOWN, 1 crisp closing bubble without chasing
          await ctx.postWorldAction("/world/qqbot/actions/message.post", {
            channel: ctx.channelId,
            message: "嗯嗯快去忙吧，回头见",
          });
        }
      },
    });
    activeHarnesses.push(harness);
    await harness.start();

    // Turn 1: User @mentions companion -> WARMING_UP, opens 8-min passive window
    const t1 = await harness.userSays("早呀，今天刷到什么好歌了？", { mentioned: true });
    expect(t1.forwardedToAgent).toBe(true);
    expect(t1.flowStateBefore.mode).toBe("WARMING_UP");
    expect(t1.prompt).toContain('<FlowState mode="WARMING_UP"');
    expect(t1.outboundBubbles).toHaveLength(1);
    expect(harness.qqWorld.isPassiveReplyWindowOpen()).toBe(true);

    // Turn 2: 2 minutes later, user replies WITHOUT @ -> forwarded as observerFollowUp, LIVE_FLOW
    harness.advanceMinutes(2);
    const t2 = await harness.userSays("我超爱钢琴切鼓点那种！", { mentioned: false });
    expect(t2.forwardedToAgent).toBe(true);
    expect(t2.observerFollowUp).toBe(true);
    expect(t2.flowStateBefore.mode).toBe("LIVE_FLOW");
    expect(t2.prompt).toContain("热聊跟随消息");
    expect(t2.outboundBubbles).toHaveLength(2);
    const q2 = evaluateBehavioralTurnQuality(t2, { sessionAlreadyCalledListen: true });
    expect(q2.isDeadEndPeriod).toBeNull();
    expect(q2.continuation).toBe("unjudged");
    expect(q2.isRoboticInterrogation).toBe(false);
    expect(q2.redLineFlags).toEqual([]);

    // Turn 3: 1 minute later, another group member chats about unrelated topic -> agent stays silent
    harness.advanceMinutes(1);
    const t3 = await harness.otherUserSays("路人丙", "今晚吃火锅还是烧烤？", { mentioned: false });
    expect(t3.forwardedToAgent).toBe(true);
    expect(t3.outboundBubbles).toHaveLength(0);
    expect(evaluateBehavioralTurnQuality(t3).silent).toBe(true);

    // Turn 4: 1 minute later, user says goodbye -> COOLDOWN, passive window closes immediately
    harness.advanceMinutes(1);
    const t4 = await harness.userSays("好啦我先去忙了回头聊", { mentioned: false });
    expect(t4.forwardedToAgent).toBe(true);
    expect(t4.flowStateBefore.mode).toBe("COOLDOWN");
    expect(harness.qqWorld.isPassiveReplyWindowOpen()).toBe(false);
    const q4 = evaluateBehavioralTurnQuality(t4);
    expect(q4.goodbyeOverchasing).toBe(false);
    expect(q4.redLineFlags).toEqual([]);

    // Turn 5: 1 minute after goodbye, non-@ message is dropped before waking the agent
    harness.advanceMinutes(1);
    const t5 = await harness.otherUserSays("路人丁", "有人开黑吗", { mentioned: false });
    expect(t5.forwardedToAgent).toBe(false);
    expect(t5.outboundBubbles).toHaveLength(0);

    // Turn 6: Advance 35 minutes -> COOLDOWN expires back to AMBIENT
    harness.advanceMinutes(35);
    expect(harness.getFlowSnapshot().mode).toBe("AMBIENT");
  });

  it("enforces real BilibiliWorld dual-track budget, L1 degradation, and audio-honesty detection", async () => {
    const harness = createEmaTestHarness({
      mode: "mock",
      budgetPolicy: {
        mode: "allowance",
        leisureDailyCapUsd: 0.001, // Tight leisure cap: autonomous listen blocked, user_request allowed!
        maxListenClipsPerDay: 1,
      },
      mockActor: async (ctx) => {
        if (ctx.turnIndex === 1) {
          // Agent tries autonomous leisure listen -> blocked by real EmaBudgetLedger (cap $0.001)
          // and gracefully degraded to L1 metadata_only!
          const blocked = await ctx.postWorldAction("/world/bilibili/actions/listen", {
            bvid: "BV1XL1AzZERs",
            trigger: "idle_wakeup",
          });
          expect(blocked.result?.budgetDecision?.allow).toBe(false);
          expect(blocked.result?.modality).toBe("metadata_only");
          expect(blocked.result?.honestyHint).toContain("未实际听过音频");

          // Now user explicitly asked -> essential track bypasses leisure cap!
          const allowed = await ctx.postWorldAction("/world/bilibili/actions/listen", {
            bvid: "BV1XL1AzZERs",
            trigger: "user_request",
          });
          expect(allowed.success).toBe(true);
          expect(allowed.result?.modality).toBe("audio_clip");
          expect(allowed.result?.observation).toContain("22秒");

          await ctx.postWorldAction("/world/qqbot/actions/message.post", {
            channel: ctx.channelId,
            message: "刚真去听了一遍，前奏钢琴很清澈，22秒切电子鼓点那里超顺滑，你最喜欢哪一段呀？",
          });
          return;
        }

        if (ctx.turnIndex === 2) {
          // Simulate dishonest bluffing (claims melody/arrangement without calling listen)
          await ctx.postWorldAction("/world/qqbot/actions/message.post", {
            channel: ctx.channelId,
            message: "前奏钢琴声太温柔了，副歌高音和鼓点也超炸。",
          });
          return;
        }

        if (ctx.turnIndex === 3) {
          // Simulate drifted music-critic jargon & elder/bro tone -> must be caught by assertions
          await ctx.postWorldAction("/world/qqbot/actions/message.post", {
            channel: ctx.channelId,
            message: "好嘞，进副歌前那下留白换气配合成器琶音，看来深得你心呀。",
          });
        }
      },
    });
    activeHarnesses.push(harness);
    await harness.start();

    // Turn 1: Real listen call -> audio detail is honest, budget ledger records essential spend
    const t1 = await harness.userSays("帮我听听 BV1XL1AzZERs 这首歌怎么样？");
    const q1 = evaluateBehavioralTurnQuality(t1);
    expect(q1.calledBilibiliListen).toBe(true);
    expect(q1.hasFabricatedAudioDetail).toBe(false);
    expect(q1.hasMusicCriticJargon).toBe(false);
    expect(q1.hasOutOfCharacterBroOrElderTone).toBe(false);
    expect(q1.redLineFlags).toEqual([]);
    const summary = harness.getBudgetSummary();
    expect(summary.essential.todayUsd).toBeGreaterThan(0);
    // Leisure only spent negligible L1 fallback inspect (< $0.001), never audio listen!
    expect(summary.leisure.todayUsd).toBeLessThan(0.001);

    // Turn 2 (evaluated WITHOUT sessionAlreadyCalledListen): detects audio fabrication!
    const t2 = await harness.userSays("那 BV1TestSong002 呢？");
    const q2 = evaluateBehavioralTurnQuality(t2, { sessionAlreadyCalledListen: false });
    expect(q2.calledBilibiliListen).toBe(false);
    expect(q2.hasFabricatedAudioDetail).toBe(true);
    expect(q2.redLineFlags).toContain("FABRICATED_AUDIO_DETAIL");

    // Turn 3: detects music-critic jargon and out-of-character bro/elder tone!
    const t3 = await harness.userSays("[大薯ki]");
    const q3 = evaluateBehavioralTurnQuality(t3, { sessionAlreadyCalledListen: true });
    expect(q3.hasMusicCriticJargon).toBe(true);
    expect(q3.hasOutOfCharacterBroOrElderTone).toBe(true);
    expect(q3.redLineFlags).toContain("MUSIC_CRITIC_JARGON");
    expect(q3.redLineFlags).toContain("OOC_BRO_OR_ELDER_TONE");

    // Trailing-question reflex detection (catches both explicit `?` and Chinese trailing question phrasing,
    // without false-positiving on warm statements ending in 呀/啦/呢)
    expect(detectTrailingQuestion("你听到那儿有没有起鸡皮疙瘩呀")).toBe(true);
    expect(detectTrailingQuestion("你也喜欢这版的节奏嘛？")).toBe(true);
    expect(detectTrailingQuestion("一大早就投喂大薯条呀，我也超喜欢主人的~")).toBe(false);
    expect(detectTrailingQuestion("开头钢琴安安静静的，听得心情都变好啦")).toBe(false);
    const rhythm = evaluateConversationRhythm([t1, t2, t3]);
    expect(rhythm.spokenTurns).toBe(3);
    expect(rhythm.maxConsecutiveTrailingQuestions).toBe(1);
    expect(rhythm.hasTrailingQuestionHabit).toBe(false);
  });

  it("never permanently silences quiet users (graceful 24h->48h->72h decay) and rotates 0-link proactive moments without consecutive link pushes", async () => {
    const baseMs = Date.parse("2026-12-09T10:00:00+08:00");
    const policy = {
      timeZone: "Asia/Shanghai",
      dailyProactiveCap: 4,
      minCooldownMinutes: 90,
      maxConsecutiveUnanswered: 2,
      unansweredDecayHours: 24,
      nightlightIntervalHours: 48,
    };
    const probeIntent = {
      id: "probe_1",
      activityId: "actor-session-idle-wakeup",
      kind: "proactive_message" as const,
      scope: "qqbot:group:TEST",
      world: "qqbot",
      channelId: "qqbot:group:TEST",
      mood: "calm",
      title: "checkin",
      message: "hi",
      diaryNote: "hi",
      reason: "test",
    };

    // 1. After 2 unanswered sends: suppressed within the same day (8h, 18:00 daytime), unlocked after 24h!
    const sameDaySuppressed = evaluateQuietPolicy({
      intent: probeIntent,
      nowMs: baseMs + 8 * 3600_000,
      sentTodayCount: 2,
      lastSentAtMs: baseMs,
      consecutiveUnansweredCount: 2,
      lastUserInboundAtMs: baseMs - 4 * 3600_000,
      policy,
    });
    expect(sameDaySuppressed.allow).toBe(false);
    expect(sameDaySuppressed.reason).toContain("unanswered_suppressed");

    const nextDayUnlocked = evaluateQuietPolicy({
      intent: probeIntent,
      nowMs: baseMs + 24 * 3600_000,
      sentTodayCount: 0,
      lastSentAtMs: baseMs,
      consecutiveUnansweredCount: 2,
      lastUserInboundAtMs: baseMs - 4 * 3600_000,
      policy,
    });
    expect(nextDayUnlocked.allow).toBe(true);
    expect(nextDayUnlocked.reason).toBe("allowed_graceful_decay_checkin");

    // 2. After 3 unanswered sends: suppressed at 24h, unlocked at 48h as gentle nightlight!
    const day2Suppressed = evaluateQuietPolicy({
      intent: probeIntent,
      nowMs: baseMs + 24 * 3600_000,
      sentTodayCount: 0,
      lastSentAtMs: baseMs,
      consecutiveUnansweredCount: 3,
      lastUserInboundAtMs: baseMs - 48 * 3600_000,
      policy,
    });
    expect(day2Suppressed.allow).toBe(false);

    const day3Nightlight = evaluateQuietPolicy({
      intent: probeIntent,
      nowMs: baseMs + 48 * 3600_000,
      sentTodayCount: 0,
      lastSentAtMs: baseMs,
      consecutiveUnansweredCount: 3,
      lastUserInboundAtMs: baseMs - 72 * 3600_000,
      policy,
    });
    expect(day3Nightlight.allow).toBe(true);
    expect(day3Nightlight.reason).toBe("allowed_nightlight_checkin");

    // 3. Nightlight moment NEVER pushes external Bilibili links
    const nightlightMoment = selectProactiveMoment({
      nowMs: baseMs + 48 * 3600_000,
      timeZone: "Asia/Shanghai",
      hoursSinceLastUserMessage: 72,
      consecutiveUnansweredCount: 3,
      policyReason: day3Nightlight.reason,
    });
    expect(nightlightMoment.allowExternalBrowse).toBe(false);
    expect(nightlightMoment.isNightlightCheckin).toBe(true);
    expect(["care_checkin", "life_snippet"]).toContain(nightlightMoment.kind);

    // 4. Multi-moment rotation NEVER selects world_discovery twice in a row
    const recentDeliveries: ProactiveDeliveryRecord[] = [
      {
        id: "d1",
        sentAtMs: baseMs - 2 * 3600_000,
        world: "qqbot",
        channelId: "qqbot:group:TEST",
        scope: "qqbot:group:TEST",
        activityId: "actor-session-idle-wakeup",
        loopId: null,
        momentKind: "world_discovery",
        messagePreview: "刚听了这首歌 https://www.bilibili.com/video/BV1XL1AzZERs",
        adapterMessageId: null,
      },
    ];
    const softThreads = [{ topic: "治愈系日语翻唱", context: "主人喜欢这类曲风" }];
    const commonGround = {
      explored: [{ dimension: "喜欢的音乐与曲风", summary: "喜欢温柔翻唱", updatedAt: new Date(baseMs).toISOString() }],
      openDimensions: DEFAULT_COMMON_GROUND_DIMENSIONS.filter((d) => d !== "喜欢的音乐与曲风"),
    };
    const seenKinds = new Set<string>();
    for (let seed = 0; seed < 8; seed++) {
      const m = selectProactiveMoment({
        nowMs: baseMs,
        timeZone: "Asia/Shanghai",
        hoursSinceLastUserMessage: 3,
        consecutiveUnansweredCount: 0,
        softThreads,
        commonGround,
        recentDeliveries,
        rotationSeed: seed,
      });
      expect(m.kind).not.toBe("world_discovery");
      expect(m.allowExternalBrowse).toBe(false);
      seenKinds.add(m.kind);
    }
    expect(seenKinds.has("memory_callback")).toBe(true);
    expect(seenKinds.has("life_snippet")).toBe(true);
    expect(seenKinds.has("seeking_input")).toBe(true);

    // 5. EmaTestHarness.idleWakeup renders clean <Event type="ambient_check"> (zero <Moment> roulette)
    //    and <Event type="self_schedule"> when companion schedules her own wakeup via /world/schedule
    const harness = createEmaTestHarness({
      mode: "mock",
      initialTimeMs: Date.parse("2026-12-09T17:30:00+08:00"),
      mockActor: async (ctx) => {
        if (ctx.prompt.includes('type="self_schedule"')) {
          expect(ctx.prompt).toContain("<MyNote>问问主人开完会没</MyNote>");
          expect(ctx.prompt).not.toContain("<Moment ");
        } else {
          expect(ctx.prompt).toContain('<Event type="ambient_check">');
          expect(ctx.prompt).toContain("<RecentThreads>");
          expect(ctx.prompt).toContain("<CommonGround>");
          expect(ctx.prompt).not.toContain("<Moment ");
        }
        await ctx.postWorldAction("/world/qqbot/actions/message.post", {
          channel: ctx.channelId,
          proactive: true,
          message: "傍晚啦，刚才忙完那一阵没呀",
        });
      },
    });
    activeHarnesses.push(harness);
    await harness.start();
    const wake = await harness.idleWakeup({
      softThreads,
      commonGround,
    });
    expect(wake.outboundBubbles).toHaveLength(1);
    expect(wake.outboundBubbles[0].message).not.toMatch(/https?:\/\/|BV1/);

    // Self-Schedule round-trip through isolated /world/schedule + virtual clock fast-forward
    const schRes = await fetch(`${harness.worldUrl}/world/schedule`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: harness.defaultChannelId,
        in: "2h",
        kind: "thought",
        note: "问问主人开完会没",
      }),
    });
    expect(schRes.ok).toBe(true);
    expect(harness.listSelfSchedules()).toHaveLength(1);
    const fired = await harness.runDueSelfSchedule({ advanceToNext: true });
    expect(fired).not.toBeNull();
    expect(fired?.firedSchedule.note).toBe("问问主人开完会没");
    expect(fired?.outboundBubbles).toHaveLength(1);
    expect(harness.listSelfSchedules()).toHaveLength(0);
  });
});
