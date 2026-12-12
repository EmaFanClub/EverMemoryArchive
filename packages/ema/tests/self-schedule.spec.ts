import { describe, expect, it } from "vitest";
import {
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  MAX_PENDING_SELF_SCHEDULES_PER_ROUTE,
  evaluateQuietPolicy,
  parseRelativeDelayMs,
  parseSelfScheduleTimeSpec,
} from "../src/activities/index.js";
import { runScheduleCliCommand } from "../src/cli/schedule-commands.js";
import { createEmaTestHarness } from "../src/testing/harness.js";

const ROUTE = {
  world: "qqbot",
  channelId: "qqbot:group:TEST_GROUP",
  scope: "qqbot:group:TEST_GROUP",
};

describe("Self-Schedule Core Primitive & Physical Brakes", () => {
  it("parses relative (--in) and local wall-clock (--at) specs accurately", () => {
    expect(parseRelativeDelayMs("30m")).toBe(30 * 60_000);
    expect(parseRelativeDelayMs("2h")).toBe(2 * 3600_000);
    expect(parseRelativeDelayMs("1h30m")).toBe(90 * 60_000);
    expect(parseRelativeDelayMs("1d")).toBe(24 * 3600_000);

    // 2026-12-11 14:00:00+08:00
    const nowMs = Date.parse("2026-12-11T14:00:00+08:00");
    const sameDay = parseSelfScheduleTimeSpec({
      atSpec: "16:30",
      nowMs,
      timeZone: "Asia/Shanghai",
    });
    expect(sameDay).toBe(Date.parse("2026-12-11T16:30:00+08:00"));

    // Earlier time-of-day rolls over cleanly to next day
    const nextDay = parseSelfScheduleTimeSpec({
      atSpec: "09:00",
      nowMs,
      timeZone: "Asia/Shanghai",
    });
    expect(nextDay).toBe(Date.parse("2026-12-12T09:00:00+08:00"));

    // Explicit local datetime
    const explicit = parseSelfScheduleTimeSpec({
      atSpec: "2026-12-12 08:15",
      nowMs,
      timeZone: "Asia/Shanghai",
    });
    expect(explicit).toBe(Date.parse("2026-12-12T08:15:00+08:00"));

    // Rejects sub-minute delays (defer is for seconds)
    expect(() =>
      parseSelfScheduleTimeSpec({ inSpec: "20s", nowMs, timeZone: "Asia/Shanghai" }),
    ).toThrow(/at least 1 minute/i);
  });

  it("auto-supersedes cancelOnUserReply thoughts on user inbound while preserving commitments", () => {
    const store = new EmaActivityStore(":memory:");
    try {
      const t0 = Date.parse("2026-12-11T14:00:00+08:00");
      const thought = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "thought",
        fireAtMs: t0 + 2 * 3600_000,
        note: "问问开完会没",
        nowMs: t0,
      });
      const commitment = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "commitment",
        fireAtMs: t0 + 3 * 3600_000,
        note: "五点提醒交材料",
        nowMs: t0,
      });
      const selfAct = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "self_activity",
        fireAtMs: t0 + 4 * 3600_000,
        note: "去B站逛逛翻唱",
        nowMs: t0,
      });

      expect(thought.cancelOnUserReply).toBe(true);
      expect(commitment.cancelOnUserReply).toBe(false);
      expect(selfAct.cancelOnUserReply).toBe(false);

      // User comes back early at 15:10
      store.recordUserInbound({ ...ROUTE, nowMs: t0 + 70 * 60_000 });

      expect(store.getSelfScheduleById(thought.id)?.status).toBe("superseded_by_inbound");
      expect(store.getSelfScheduleById(commitment.id)?.status).toBe("pending");
      expect(store.getSelfScheduleById(selfAct.id)?.status).toBe("pending");
    } finally {
      store.dispose();
    }
  });

  it("enforces per-route pending cap and supports cancellation", () => {
    const store = new EmaActivityStore(":memory:");
    try {
      const t0 = Date.parse("2026-12-11T10:00:00+08:00");
      const ids: string[] = [];
      for (let i = 0; i < MAX_PENDING_SELF_SCHEDULES_PER_ROUTE; i++) {
        const rec = store.createSelfSchedule({
          personaId: "sakana",
          ...ROUTE,
          kind: "thought",
          fireAtMs: t0 + (i + 1) * 3600_000,
          note: `idea ${i}`,
          nowMs: t0,
        });
        ids.push(rec.id);
      }
      expect(() =>
        store.createSelfSchedule({
          personaId: "sakana",
          ...ROUTE,
          kind: "thought",
          fireAtMs: t0 + 10 * 3600_000,
          note: "overflow",
          nowMs: t0,
        }),
      ).toThrow(/limit reached/i);

      expect(store.cancelSelfSchedule(ids[0], t0 + 1000)).toBe(true);
      const added = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "thought",
        fireAtMs: t0 + 10 * 3600_000,
        note: "after cancel",
        nowMs: t0 + 2000,
      });
      expect(added.status).toBe("pending");
    } finally {
      store.dispose();
    }
  });

  it("postpones quiet-hours thoughts with 0 LLM calls while firing commitments on time", async () => {
    const store = new EmaActivityStore(":memory:");
    let currentMs = Date.parse("2026-12-12T02:00:00+08:00"); // 02:00 inside 23:30..07:30 quiet hours
    let actorCalls = 0;
    let receivedNote = "";
    const scheduler = new EmaActivityScheduler({
      store,
      registry: new EmaActivityRegistry(),
      pinnedRoute: ROUTE,
      policy: {
        timeZone: "Asia/Shanghai",
        quietHoursStartMinute: 23 * 60 + 30,
        quietHoursEndMinute: 7 * 60 + 30,
      },
      now: () => currentMs,
      random: () => 0.5,
      runIdleWakeupInActorSession: async (input) => {
        actorCalls += 1;
        receivedNote = input.dueSelfSchedule?.note || "";
        return { acted: true, postedProactive: true, messagePreview: "早呀" };
      },
    });
    try {
      const thought = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "thought",
        fireAtMs: currentMs - 1000,
        note: "半夜突然想到的闲聊",
        nowMs: currentMs - 60_000,
      });

      const quietRes = await scheduler.runTick();
      expect(quietRes.skipped).toBe(true);
      expect(quietRes.reason).toBe("self_schedule_postponed_quiet_hours");
      expect(actorCalls).toBe(0);

      // Postponed cleanly past 07:30 morning exit + jitter
      const updated = store.getSelfScheduleById(thought.id)!;
      expect(updated.status).toBe("pending");
      expect(updated.fireAtMs).toBeGreaterThan(Date.parse("2026-12-12T07:40:00+08:00"));

      // Explicit commitment at 06:30 fires even during quiet hours!
      currentMs = Date.parse("2026-12-12T06:30:00+08:00");
      const commit = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "commitment",
        fireAtMs: currentMs - 500,
        note: "六点半叫主人起床赶早班机",
        nowMs: currentMs - 60_000,
      });

      const commitRes = await scheduler.runTick();
      expect(commitRes.skipped).toBe(false);
      expect(commitRes.delivered).toBe(true);
      expect(commitRes.firedSelfScheduleId).toBe(commit.id);
      expect(actorCalls).toBe(1);
      expect(receivedNote).toContain("赶早班机");
      expect(store.getSelfScheduleById(commit.id)?.status).toBe("fired");
    } finally {
      await scheduler.disposeAsync();
    }
  });

  it("allows self_activity to wake quietly with canPostProactive=false when daily cap is hit", async () => {
    const store = new EmaActivityStore(":memory:");
    const currentMs = Date.parse("2026-12-11T15:00:00+08:00");
    let observedCanPost: boolean | null = null;
    const scheduler = new EmaActivityScheduler({
      store,
      registry: new EmaActivityRegistry(),
      pinnedRoute: ROUTE,
      policy: {
        timeZone: "Asia/Shanghai",
        dailyProactiveCap: 1,
      },
      now: () => currentMs,
      runIdleWakeupInActorSession: async (input) => {
        observedCanPost = input.canPostProactive;
        return { acted: true, postedProactive: false, summary: "安静听了两首歌" };
      },
    });
    try {
      // Fill daily cap
      store.commitProactiveDelivery({
        intentId: "prior_1",
        ...ROUTE,
        activityId: "self-schedule:thought",
        mood: "calm",
        title: "prior",
        messagePreview: "hi",
        diaryNote: "hi",
        nowMs: currentMs - 2 * 3600_000,
      });

      const act = store.createSelfSchedule({
        personaId: "sakana",
        ...ROUTE,
        kind: "self_activity",
        fireAtMs: currentMs - 1000,
        note: "下午去B站听听新曲",
        nowMs: currentMs - 3600_000,
      });

      const res = await scheduler.runTick();
      expect(res.skipped).toBe(false);
      expect(res.delivered).toBe(false);
      expect(res.firedSelfScheduleId).toBe(act.id);
      expect(observedCanPost).toBe(false);
      expect(store.getSelfScheduleById(act.id)?.status).toBe("fired");

      // Outbound brake rejects rogue --proactive when daily cap is reached
      const brake = scheduler.evaluateProactiveOutbound(ROUTE, currentMs);
      expect(brake.allow).toBe(false);
      expect(brake.reason).toContain("daily_cap_reached");
    } finally {
      await scheduler.disposeAsync();
    }
  });

  it("enforces commitment hard ceiling in evaluateQuietPolicy", () => {
    const nowMs = Date.parse("2026-12-11T03:00:00+08:00");
    const allowed = evaluateQuietPolicy({
      intent: {
        id: "c1",
        activityId: "self-schedule:commitment",
        kind: "proactive_message",
        ...ROUTE,
        commitment: true,
        mood: "calm",
        title: "c1",
        message: "wake up",
        diaryNote: "",
        reason: "commitment",
      },
      nowMs,
      sentTodayCount: 4,
      lastSentAtMs: nowMs - 5 * 60_000,
      consecutiveUnansweredCount: 2,
      lastUserInboundAtMs: null,
      policy: { timeZone: "Asia/Shanghai", dailyProactiveCap: 4 },
    });
    expect(allowed.allow).toBe(true);
    expect(allowed.reason).toBe("allowed_commitment");

    const capped = evaluateQuietPolicy({
      intent: {
        id: "c2",
        activityId: "self-schedule:commitment",
        kind: "proactive_message",
        ...ROUTE,
        commitment: true,
        mood: "calm",
        title: "c2",
        message: "wake up",
        diaryNote: "",
        reason: "commitment",
      },
      nowMs,
      sentTodayCount: 6, // dailyProactiveCap (4) + 2
      lastSentAtMs: nowMs - 5 * 60_000,
      consecutiveUnansweredCount: 0,
      lastUserInboundAtMs: null,
      policy: { timeZone: "Asia/Shanghai", dailyProactiveCap: 4 },
    });
    expect(capped.allow).toBe(false);
    expect(capped.reason).toContain("commitment_cap_reached");

    // Advisory (mechanism-only) mode never blocks on quiet hours, cap, cooldown, or unanswered streak
    const advisory = evaluateQuietPolicy({
      intent: {
        id: "adv1",
        activityId: "self-schedule:thought",
        kind: "proactive_message",
        ...ROUTE,
        mood: "calm",
        title: "adv1",
        message: "hi",
        diaryNote: "",
        reason: "self_schedule",
      },
      nowMs,
      sentTodayCount: 10,
      lastSentAtMs: nowMs - 60_000,
      consecutiveUnansweredCount: 5,
      lastUserInboundAtMs: null,
      policy: { mode: "advisory", timeZone: "Asia/Shanghai", dailyProactiveCap: 4 },
    });
    expect(advisory.allow).toBe(true);
    expect(advisory.reason).toBe("advisory_mechanism_only");
  });

  it("supports both positional <id> and --id <id> in ema schedule CLI", async () => {
    const harness = createEmaTestHarness({
      mode: "mock",
      mockActor: async () => {},
    });
    const origLog = console.log;
    console.log = () => {};
    try {
      await harness.start();
      await runScheduleCliCommand([
        "schedule",
        "set",
        "--url",
        harness.worldUrl,
        "--channel",
        harness.defaultChannelId,
        "--in",
        "2h",
        "--kind",
        "commitment",
        "--note",
        "四点半叫他一声",
      ]);
      const pending = harness.listSelfSchedules();
      expect(pending).toHaveLength(1);

      await runScheduleCliCommand([
        "schedule",
        "cancel",
        "--url",
        harness.worldUrl,
        "--id",
        pending[0].id,
      ]);
      expect(harness.listSelfSchedules()).toHaveLength(0);
    } finally {
      console.log = origLog;
      await harness.dispose();
    }
  });
});
