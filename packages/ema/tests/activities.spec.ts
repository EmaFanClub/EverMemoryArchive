import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_QUIET_POLICY,
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaMicroDreamEngine,
  OpenLoopAmbientActivity,
  PenguinServerLLMClient,
  computeNextOrganicWakeDelayMs,
  emptyMetrics,
  evaluateQuietPolicy,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  isMinuteInQuietHours,
  loadEmaGlobalConfig,
  loadOrCreateCognitiveState,
  readActivityStoreSnapshot,
  updateEmaActivitiesPersonaSection,
  type DeliverIntentOutcome,
  type ForkCompleteResponse,
  type LlmCallResponse,
  type ProactiveIntent,
} from "../src/index.js";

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

function makeIntent(overrides: Partial<ProactiveIntent> = {}): ProactiveIntent {
  return {
    id: "intent-1",
    activityId: "builtin-open-loop-ambient",
    kind: "proactive_message",
    scope: "qqbot:c2c:owner",
    world: "qqbot",
    channelId: "qqbot:c2c:owner",
    mood: "warm",
    title: "答辩怎么样了",
    message: "刚才架构答辩顺利吗？回来跟我说说呀。",
    diaryNote: "一直在等主人答辩结束的消息。",
    reason: "due_open_loop",
    ...overrides,
  };
}

describe("Track 1: Hardened Open Loops, Quiet Policy & Autonomous Activity Scheduler", () => {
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

  it("evaluates Quiet Policy guardrails: quiet hours, future-inbound non-grace, backoff, cap & hard drop on scope mismatch", () => {
    expect(isMinuteInQuietHours(2 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(true);
    expect(isMinuteInQuietHours(14 * 60, 23 * 60 + 30, 8 * 60 + 30)).toBe(false);

    const daytimeMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const nightMs = Date.parse("2026-12-07T18:00:00Z"); // 02:00 Asia/Shanghai
    const tzPolicy = { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 };

    // 1. Daytime allowed
    expect(
      evaluateQuietPolicy({
        intent: makeIntent(),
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
      intent: makeIntent(),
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
      intent: makeIntent({
        scope: "qqbot:group:g1",
        channelId: "qqbot:group:g1",
        relatedLoopId: "loop_dm_1",
        relatedLoopScope: "qqbot:c2c:owner",
      }),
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
        intent: makeIntent(),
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
        intent: makeIntent(),
        nowMs: daytimeMs,
        sentTodayCount: 2,
        lastSentAtMs: daytimeMs - 10 * 3600_000,
        consecutiveUnansweredCount: 2,
        lastUserInboundAtMs: daytimeMs - 12 * 3600_000,
        policy: tzPolicy,
      }).reason,
    ).toContain("unanswered_suppressed");
  });

  it("isolates per-route watermarks, prevents out-of-order inbound regression, and keeps cold snapshot strictly read-only", () => {
    const tmp = mkTmpDir();
    const dbPath = path.join(tmp, "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const dayEnd = now + 12 * 3600_000;

    // Cold read on missing DB creates ZERO files
    const missing = readActivityStoreSnapshot(dbPath, now - 12 * 3600_000, dayEnd);
    expect(missing.exists).toBe(false);
    expect(fs.existsSync(dbPath)).toBe(false);

    const store = new EmaActivityStore(dbPath);
    const routeA = { world: "qqbot", channelId: "shared_chan", scope: "qqbot:c2c:owner" };
    const routeB = { world: "web", channelId: "shared_chan", scope: "web:room:1" };

    store.recordUserInbound({ ...routeA, nowMs: now - 5000 });
    store.commitProactiveDelivery({
      intentId: "p1",
      ...routeA,
      activityId: "act",
      mood: "warm",
      title: "t1",
      messagePreview: "m1",
      diaryNote: "d1",
      nowMs: now - 3000,
    });
    store.commitProactiveDelivery({
      intentId: "p2",
      ...routeA,
      activityId: "act",
      mood: "warm",
      title: "t2",
      messagePreview: "m2",
      diaryNote: "d2",
      nowMs: now - 1000,
    });

    // Inbound on routeB (same channelId, different world/scope) MUST NOT reset routeA's streak!
    store.recordUserInbound({ ...routeB, nowMs: now });
    expect(store.getDeliveryStats(now - 3600_000, dayEnd, routeA).targetUnansweredStreak).toBe(2);

    // Out-of-order older inbound on routeA (earlier than p1/p2) MUST NOT clear p1/p2!
    store.recordUserInbound({ ...routeA, nowMs: now - 4000 });
    expect(store.getDeliveryStats(now - 3600_000, dayEnd, routeA).targetUnansweredStreak).toBe(2);

    // Newer inbound on routeA resets routeA's streak cleanly to 0
    store.recordUserInbound({ ...routeA, nowMs: now + 1000 });
    expect(store.getDeliveryStats(now - 3600_000, dayEnd, routeA).targetUnansweredStreak).toBe(0);

    // True read-only snapshot reads exact counts cleanly
    const snap = readActivityStoreSnapshot(dbPath, now - 3600_000, dayEnd);
    expect(snap.exists).toBe(true);
    expect(snap.journalCount).toBe(2);
    expect(snap.deliveryStats.personaSentTodayCount).toBe(2);

    store.dispose();
  });

  it("keeps dryRun side-effect-free, aborts delivery if inbound arrives mid-eval, and handles skipped_busy vs suppression cleanly", async () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "activities.sqlite"));
    let clockMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };

    store.recordUserInbound({ ...route, nowMs: clockMs - 3 * 3600_000 });
    const loop = store.upsertOpenLoop({
      title: "下午架构答辩",
      summary: "主人下午两点答辩",
      ...route,
      dueAtMs: clockMs - 1000,
      sourceRef: "archive://L0/live_001",
      nowMs: clockMs - 3 * 3600_000,
    });
    // Also seed an expired stale loop to verify dryRun does NOT mutate it
    const stale = store.upsertOpenLoop({
      title: "上周旧事",
      summary: "应该被非 dryRun 过期",
      ...route,
      dueAtMs: clockMs - 72 * 3600_000,
      sourceRef: "archive://L0/old_001",
      nowMs: clockMs - 96 * 3600_000,
    });

    let bumpInboundMidEval = false;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (): Promise<LlmCallResponse> => {
      if (bumpInboundMidEval) {
        store.recordUserInbound({ ...route, nowMs: clockMs + 100 });
      }
      return {
        text: JSON.stringify({
          kind: "proactive_message",
          relatedLoopId: loop.id,
          mood: "warm",
          title: "关心答辩结果",
          message: "答辩结束了吗？回来跟我讲讲呀！",
          diaryNote: "惦记着主人下午的架构答辩。",
          reason: "due_open_loop",
        }),
        thinking: "",
        sessionId: "act-1",
        metrics: emptyMetrics(),
      };
    };

    let nextOutcome: DeliverIntentOutcome = { status: "skipped_busy", reason: "channel_busy" };
    const registry = new EmaActivityRegistry();
    registry.register(
      new OpenLoopAmbientActivity({
        client: fakeClient,
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
      }),
    );

    const scheduler = new EmaActivityScheduler({
      store,
      registry,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 },
      now: () => clockMs,
      deliverIntent: async () => nextOutcome,
    });

    // 1. dryRun: MUST NOT expire stale loop, bump tickCount, write journal, or deliver
    const dry = await scheduler.runTick({ dryRun: true });
    expect(dry.delivered).toBe(false);
    expect(dry.policyDecision?.allow).toBe(true);
    expect(store.getOpenLoop(stale.id)?.status).toBe("open");
    expect(store.countJournalEntries()).toBe(0);
    expect(scheduler.getStatus().tickCount).toBe(0);

    // 2. Inbound arrives mid-evaluation -> delivery aborted cleanly (`inbound_arrived_during_evaluation`)
    bumpInboundMidEval = true;
    const aborted = await scheduler.runTick({ dryRun: false });
    expect(aborted.delivered).toBe(false);
    expect(aborted.policyDecision?.reason).toBe("inbound_arrived_during_evaluation");
    expect(store.getOpenLoop(stale.id)?.status).toBe("expired");
    expect(store.countJournalEntries()).toBe(0);

    // 3. skipped_busy outcome -> NOT misclassified as suppressed_proactive and NOT counted as delivered
    bumpInboundMidEval = false;
    clockMs += 5 * 60_000;
    const busy = await scheduler.runTick({ dryRun: false });
    expect(busy.delivered).toBe(false);
    expect(busy.deliveryOutcome?.status).toBe("skipped_busy");
    expect(store.countJournalEntries()).toBe(0);

    // 4. Real adapter ACK delivered -> commits delivery + loop + journal atomically!
    nextOutcome = { status: "delivered", adapterMessageId: "qq_msg_777" };
    const sent = await scheduler.runTick({ dryRun: false });
    expect(sent.delivered).toBe(true);
    expect(store.getOpenLoop(loop.id)?.status).toBe("followed_up");
    expect(store.countJournalEntries()).toBe(1);

    // 5. Next tick inside cooldown -> policy suppresses to `suppressed_proactive` diary entry
    clockMs += 20 * 60_000;
    const suppressed = await scheduler.runTick({ dryRun: false });
    expect(suppressed.delivered).toBe(false);
    expect(suppressed.policyDecision?.reason).toContain("cooldown_active");
    expect(suppressed.journalEntry?.kind).toBe("suppressed_proactive");
    expect(store.countJournalEntries()).toBe(2);

    await scheduler.disposeAsync();
  });

  it("disables Open-Loop extraction on mixed-scope D_0 batches and extracts/resolves atomically on single-scope batches", async () => {
    const tmp = mkTmpDir();
    const store = new EmaActivityStore(path.join(tmp, "activities.sqlite"));
    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const tracePath = path.join(tmp, "sess-ol_001.jsonl");

    const writeTrace = (turns: Array<{ user: string; assistant: string }>) => {
      const lines = [
        JSON.stringify({ type: "event_msg", payload: { type: "session_meta" } }),
        ...turns.flatMap((t, idx) => [
          JSON.stringify({
            type: "model_msg",
            timestamp: `2026-12-07T06:0${idx}:00Z`,
            origin: [],
            payload: { type: "text", role: "user", text: t.user },
          }),
          JSON.stringify({
            type: "model_msg",
            timestamp: `2026-12-07T06:0${idx}:05Z`,
            origin: [],
            payload: { type: "text", role: "assistant", text: t.assistant },
          }),
        ]),
      ];
      fs.writeFileSync(tracePath, `${lines.join("\n")}\n`, "utf8");
    };

    // Mixed batch (DM + Group) -> Open-Loop extraction MUST be disabled so DM hook never leaks to group!
    writeTrace([
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊秘密：今晚去体检</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里哈喽</Message></Input>",
        assistant: "<OS>打招呼</OS><Action>哈喽</Action>",
      },
    ]);

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (_sid, prompt): Promise<ForkCompleteResponse> => {
      // Even if a buggy model tried to return openLoops on a mixed batch, engine ignores them!
      if (!prompt.includes("openLoops")) {
        return {
          text: JSON.stringify({
            title: "混合频道消息",
            summary: "处理了私聊和群聊各一条消息。",
            innerOSArc: "平稳。",
            keyFacts: ["群聊打招呼"],
            openLoops: [{ title: "泄露私聊", summary: "不该落入群聊", dueInMinutes: 60 }],
          }),
          thinking: "",
          sessionId: "f-mixed",
          usedFork: true,
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "晚上拔智齿",
          summary: "主人说晚上八点去拔智齿。",
          innerOSArc: "安慰。",
          keyFacts: ["今晚八点拔智齿"],
          openLoops: [{ title: "晚上拔智齿", summary: "晚上八点拔智齿", dueInMinutes: 180 }],
          resolvedLoopIds: [],
        }),
        thinking: "",
        sessionId: "f-single",
        usedFork: true,
        metrics: emptyMetrics(),
      };
    };

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        syncAgentOnDisk: false,
        getOpenLoopsForScope: (route) =>
          store.listOpenLoops({ statuses: ["open", "followed_up"], ...route }).map((l) => ({
            id: l.id,
            title: l.title,
            summary: l.summary,
          })),
        onOpenLoopsExtracted: (payload) => {
          store.applyD0OpenLoopDelta(payload);
        },
      },
      { client: fakeClient },
    );

    // 1. Mixed batch -> 0 Open Loops extracted!
    const mixedRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(mixedRes.extractedOpenLoops).toBeUndefined();
    expect(store.countOpenLoops()).toBe(0);

    // 2. Single-scope DM batch -> extracts Open Loop anchored to event timestamp!
    writeTrace([
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊秘密：今晚去体检</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里哈喽</Message></Input>",
        assistant: "<OS>打招呼</OS><Action>哈喽</Action>",
      },
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我晚上八点要去拔智齿</Message></Input>",
        assistant: "<OS>安慰</OS><Action>别怕</Action>",
      },
    ]);
    const singleRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(singleRes.extractedOpenLoops).toHaveLength(1);
    const loops = store.listOpenLoops({ statuses: ["open"], scope: "qqbot:c2c:owner" });
    expect(loops).toHaveLength(1);
    expect(loops[0].dueAtMs).toBe(Date.parse("2026-12-07T06:02:00Z") + 180 * 60_000);

    store.dispose();
  });

  it("pins proactive route via config and refuses to drift to DM or other channels", async () => {
    const dir = mkTmpDir();
    const cfg = ensureEmaGlobalConfig({ dataRoot: dir, emaDataDir: path.join(dir, "ema") });
    updateEmaActivitiesPersonaSection(cfg.configPath, "sakana-kawaii", () => ({
      world: "qqbot",
      channel_id: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      scope: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      label: "示例交流群",
      heartbeat_interval_minutes: 45,
      allow_route_drift: false,
    }));
    const reloadedCfg = loadEmaGlobalConfig(cfg.configPath);
    expect(reloadedCfg.activities?.personas["sakana-kawaii"]).toMatchObject({
      world: "qqbot",
      channelId: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      scope: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      label: "示例交流群",
      heartbeatIntervalMinutes: 45,
      allowRouteDrift: false,
    });

    const dbPath = path.join(dir, "pinned.sqlite");
    const store = new EmaActivityStore(dbPath);
    const pinnedRoute = {
      world: "qqbot",
      channelId: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
      scope: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
    };

    const nowMs = Date.UTC(2026, 11, 7, 7, 0, 0); // 15:00 Asia/Shanghai
    // User sends inbound messages in DM and another group AFTER startup
    store.recordUserInbound({
      world: "qqbot",
      channelId: "qqbot:c2c:owner_dm",
      scope: "qqbot:c2c:owner_dm",
      nowMs: nowMs - 120 * 60_000,
    });
    store.recordUserInbound({
      world: "qqbot",
      channelId: "qqbot:group:some_other_group",
      scope: "qqbot:group:some_other_group",
      nowMs: nowMs - 10 * 60_000,
    });

    const deliveredTargets: string[] = [];
    const registry = new EmaActivityRegistry();
    registry.register({
      id: "test-pinned",
      name: "Test Pinned",
      evaluate: async (ctx) => ({
        intent: {
          id: "intent-pinned-1",
          activityId: "test-pinned",
          kind: "proactive_message",
          scope: ctx.targetScope,
          world: ctx.targetWorld,
          channelId: ctx.targetChannelId,
          mood: "warm",
          title: "群里冒泡",
          message: "下午好呀，示例交流群里今天安静悄悄的",
          diaryNote: "去群里打了个招呼",
          reason: "test",
        },
        metrics: emptyMetrics(),
      }),
    });

    const scheduler = new EmaActivityScheduler({
      store,
      registry,
      pinnedRoute,
      pinnedLabel: "示例交流群",
      allowRouteDrift: false,
      policy: { timeZone: "Asia/Shanghai" },
      now: () => nowMs,
      deliverIntent: async (intent) => {
        deliveredTargets.push(intent.channelId);
        return { status: "delivered", adapterMessageId: "qq-grp-proactive-1" };
      },
    });

    const tick = await scheduler.runTick({ dryRun: false });
    expect(tick.delivered).toBe(true);
    expect(deliveredTargets).toEqual(["qqbot:group:GROUP_OPENID_EXAMPLE_0001"]);
    expect(scheduler.getStatus().pinnedRoute).toEqual({
      ...pinnedRoute,
      label: "示例交流群",
    });

    // Scheduler with NO pinnedRoute and allowRouteDrift: false refuses to drift!
    const unpinnedScheduler = new EmaActivityScheduler({
      store,
      registry,
      allowRouteDrift: false,
      now: () => nowMs,
      deliverIntent: async () => ({ status: "delivered", adapterMessageId: "nope" }),
    });
    const skipped = await unpinnedScheduler.runTick({ dryRun: false });
    expect(skipped.skipped).toBe(true);
    expect(skipped.reason).toBe("no_pinned_target_route");

    await scheduler.disposeAsync();
  });

  it("schedules organic circadian wakeups (sleeps through quiet hours, honors Open Loop due times, never metronomic)", () => {
    const shanghaiPolicy = { ...DEFAULT_QUIET_POLICY, timeZone: "Asia/Shanghai" };
    // 1. Quiet hours (02:00 Asia/Shanghai) -> sleeps until 07:30 + morning jitter (15..90m -> 07:45..09:00)
    const nightMs = Date.parse("2026-12-07T02:00:00+08:00");
    const morningPlan = computeNextOrganicWakeDelayMs({
      nowMs: nightMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      random: () => 0.5, // +53m after 07:30 -> 08:23 (383m)
    });
    expect(morningPlan.reason).toBe("morning_wake");
    expect(morningPlan.delayMs).toBe(383 * 60_000);

    // 2. Afternoon work lull (15:00) leans longer than evening (20:00) for same random draw
    const afternoonMs = Date.parse("2026-12-07T15:00:00+08:00");
    const eveningMs = Date.parse("2026-12-07T20:00:00+08:00");
    const aftPlan = computeNextOrganicWakeDelayMs({
      nowMs: afternoonMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      random: () => 0.5,
    });
    const evePlan = computeNextOrganicWakeDelayMs({
      nowMs: eveningMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      random: () => 0.5,
    });
    expect(aftPlan.reason).toBe("organic_rhythm");
    expect(evePlan.reason).toBe("organic_rhythm");
    expect(aftPlan.delayMs).toBeGreaterThan(evePlan.delayMs);

    // 3. Upcoming Open Loop due in 40m wakes around dueAtMs + 0..2m slack instead of waiting 2.5h
    const loopPlan = computeNextOrganicWakeDelayMs({
      nowMs: afternoonMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      earliestOpenLoopDueAtMs: afternoonMs + 40 * 60_000,
      random: () => 0.5, // +1m slack -> 41m
    });
    expect(loopPlan.reason).toBe("open_loop_due");
    expect(loopPlan.delayMs).toBe(41 * 60_000);

    // 4. Self-paced model suggestion applies ±20% human jitter
    const selfPlan = computeNextOrganicWakeDelayMs({
      nowMs: afternoonMs,
      policy: shanghaiPolicy,
      minWakeMinutes: 60,
      maxWakeMinutes: 210,
      suggestedDelayMinutes: 150,
      random: () => 0.25, // 0.9x -> 135m
    });
    expect(selfPlan.reason).toBe("self_paced");
    expect(selfPlan.delayMs).toBe(135 * 60_000);
  });
});
