import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_QUIET_POLICY,
  EmaActivityScheduler,
  EmaActivityStore,
  EmaMicroDreamEngine,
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
  restoreFullActivityBackup,
  exportFullActivityBackup,
  updateEmaActivitiesPersonaSection,
  type LlmCallResponse,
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

  it("a greeting does not count as following up the first due loop or a different scope", async () => {
    const dbPath = path.join(mkTmpDir(), "activities.sqlite");
    const route = { world: "web", channelId: "one", scope: "private" };
    let now = Date.UTC(2026, 10, 1, 12);
    restoreFullActivityBackup(dbPath, {
      openLoops: [route.scope, "other"].map(scope => ({
        ...route, id: scope, scope, title: scope, summary: scope, dueAtMs: now - 1, createdAtMs: now,
      })),
    });
    const store = new EmaActivityStore(dbPath);
    let resolvedLoopId: string | undefined;
    const scheduler = new EmaActivityScheduler({
      store, pinnedRoute: route, now: () => now, policy: { mode: "advisory", timeZone: "UTC" },
      runIdleWakeupInActorSession: async () => ({ acted: true, adapterMessageId: String(now), resolvedLoopId }),
    });
    try {
      expect((await scheduler.runTick()).journalEntry?.relatedLoopId).toBeNull();
      now += 1000;
      resolvedLoopId = "other";
      expect((await scheduler.runTick()).journalEntry?.relatedLoopId).toBeNull();
      expect(exportFullActivityBackup(dbPath).openLoops.map(l => l.status)).toEqual(["open", "open"]);
      expect(store.listRecentProactiveDeliveries().map(x => x.loopId)).toEqual([null, null]);
    } finally { await scheduler.disposeAsync(); }
  });

  it("keeps dryRun side-effect-free, preempts an active wake on inbound and commits only acknowledged sends", async () => {
    const dbPath = path.join(mkTmpDir(), "activities.sqlite");
    let clockMs = Date.parse("2026-12-07T06:00:00Z"); // 14:00 Asia/Shanghai
    const route = { world: "qqbot", channelId: "qqbot:c2c:owner", scope: "qqbot:c2c:owner" };
    restoreFullActivityBackup(dbPath, {
      openLoops: [
        {
          ...route, id: "due", title: "下午架构答辩", summary: "主人下午两点答辩",
          dueAtMs: clockMs - 1000, createdAtMs: clockMs - 3 * 3600_000,
        },
        {
          ...route, id: "stale", title: "上周旧事", summary: "应该被非 dryRun 过期",
          dueAtMs: clockMs - 72 * 3600_000, createdAtMs: clockMs - 96 * 3600_000,
        },
      ],
    });
    const status = (id: string) => exportFullActivityBackup(dbPath).openLoops.find(l => l.id === id)?.status;
    const store = new EmaActivityStore(dbPath);
    store.recordUserInbound({ ...route, nowMs: clockMs - 3 * 3600_000 });

    let step = "interrupt";
    let gate, sends = 0;
    const scheduler = new EmaActivityScheduler({
      store,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, maxConsecutiveUnanswered: 2 },
      now: () => clockMs,
      runIdleWakeupInActorSession: async (input) => {
        if (step === "interrupt") store.recordUserInbound({ ...route, nowMs: clockMs + 100 });
        gate = scheduler.evaluateProactiveOutbound(route);
        if (!gate.allow || step === "draft") return { acted: true, messagePreview: "draft" };
        sends++;
        return { acted: true, adapterMessageId: "qq_msg_777", resolvedLoopId: "due" };
      },
    });

    // 1. dryRun: MUST NOT expire stale loop, bump tickCount, write journal, or deliver
    const dry = await scheduler.runTick({ dryRun: true });
    expect(dry.delivered).toBe(false);
    expect(dry.policyDecision?.allow).toBe(true);
    expect(status("stale")).toBe("open");
    expect(store.countJournalEntries()).toBe(0);
    expect(scheduler.getStatus().tickCount).toBe(0);

    // 2. Inbound arrives mid-evaluation -> delivery aborted cleanly (`inbound_arrived_during_evaluation`)
    const aborted = await scheduler.runTick({ dryRun: false });
    expect(aborted.delivered).toBe(false);
    expect(gate).toMatchObject({ allow: false, reason: "inbound_arrived_during_evaluation" });
    expect(sends).toBe(0);
    expect(status("stale")).toBe("expired");
    expect(store.countJournalEntries()).toBe(0);

    // A private thought is not evidence of public speech.
    step = "draft";
    clockMs += 5 * 60_000;
    expect((await scheduler.runTick()).delivered).toBe(false);
    expect(store.countJournalEntries()).toBe(0);
    expect(status("due")).toBe("open");

    step = "send";
    const sent = await scheduler.runTick({ dryRun: false });
    expect(sent.delivered).toBe(true);
    expect(status("due")).toBe("followed_up");
    expect(store.countJournalEntries()).toBe(1);

    expect(store.listRecentProactiveDeliveries(1)[0].adapterMessageId).toBe("qq_msg_777");
    // A blocked wake never fabricates a diary entry.
    clockMs += 20 * 60_000;
    const suppressed = await scheduler.runTick({ dryRun: false });
    expect(suppressed.delivered).toBe(false);
    expect(suppressed.policyDecision?.reason).toContain("cooldown_active");
    expect(suppressed.journalEntry).toBeUndefined();
    expect(store.countJournalEntries()).toBe(1);
    expect(sends).toBe(1);

    await scheduler.disposeAsync();
  });

  it("accounts for a confirmed delivery even if shutdown starts before the receipt returns", async () => {
    const db = path.join(mkTmpDir(), "shutdown.sqlite");
    const now = Date.UTC(2026, 11, 7, 13);
    const route = { world: "web", channelId: "a", scope: "one" };
    const scheduler = new EmaActivityScheduler({
      store: new EmaActivityStore(db),
      now: () => now,
      pinnedRoute: route,
      policy: { timeZone: "UTC" },
      runIdleWakeupInActorSession: async () => ({ acted: true, adapterMessageId: "confirmed" }),
    });
    const tick = scheduler.runTick();
    await scheduler.disposeAsync();
    expect((await tick).deliveryStatus).toBe("delivered");
    const after = readActivityStoreSnapshot(db, now - 1, now + 1, route);
    expect(after.deliveryStats.personaSentTodayCount).toBe(1);
    expect(after.journalCount).toBe(1);
  });

  it("isolates incremental D_0 batches and never treats a summary as an instruction to open or close a loop", async () => {
    const tmp = mkTmpDir();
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

    const mixed = [
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊秘密：今晚去体检</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里哈喽</Message></Input>",
        assistant: "<OS>打招呼</OS><Action>哈喽</Action>",
      },
    ];
    writeTrace(mixed);
    const prompts: string[] = [];

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (prompt): Promise<LlmCallResponse> => {
      prompts.push(prompt);
      return {
        text: JSON.stringify({
          title: "fixture", summary: "recorded",
          openLoops: [{ title: "invented", summary: "invented follow-up", dueInMinutes: 60 }],
          resolvedLoopIds: ["invented-resolution"],
        }),
        thinking: "", sessionId: "summary", metrics: emptyMetrics(),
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
        memoryRoute: { channelId: "qqbot:c2c:owner", scope: "private" },
      },
      { client: fakeClient },
    );

    const mixedRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(mixedRes.status).toBe("committed");
    expect(mixedRes.newSceneItem?.scope).toBeUndefined();
    expect(mixedRes.archivedTurnsCount).toBe(2);

    writeTrace([
      ...mixed,
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我晚上八点要去拔智齿</Message></Input>",
        assistant: "<OS>安慰</OS><Action>别怕</Action>",
      },
    ]);
    const singleRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(singleRes.status).toBe("committed");
    expect(singleRes.newSceneItem?.scope).toBe("private");
    expect(singleRes.archivedTurnsCount).toBe(1);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("拔智齿");
    expect(prompts[1]).not.toMatch(/体检|qqbot:group:g1/);
    expect(prompts.join("")).not.toMatch(/openLoops|resolvedLoopIds/);
    for (const output of [mixedRes, singleRes, state]) {
      expect(JSON.stringify(output)).not.toMatch(/invented|extractedOpenLoops|resolvedLoopIds/);
    }
    expect(fs.readFileSync(statePath, "utf8")).not.toContain("invented");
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
    const scheduler = new EmaActivityScheduler({
      store,
      pinnedRoute,
      pinnedLabel: "示例交流群",
      allowRouteDrift: false,
      policy: { timeZone: "Asia/Shanghai" },
      now: () => nowMs,
      runIdleWakeupInActorSession: async (input) => {
        deliveredTargets.push(input.targetChannelId);
        return { acted: true, adapterMessageId: "qq-grp-proactive-1" };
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
      allowRouteDrift: false,
      now: () => nowMs,
      runIdleWakeupInActorSession: async () => { throw Error("no route"); },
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
