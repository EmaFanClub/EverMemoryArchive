import { describe, expect, it } from "vitest";
import {
  EmaActivityScheduler,
  EmaActivityStore,
  DEFAULT_QUIET_POLICY,
  buildWorldIdleWakeupPrompt,
  computeNextOrganicWakeDelayMs,
} from "../src/index.js";
import { parseActivitiesConfig } from "../src/config-parsers.js";

const now = Date.parse("2026-12-13T12:00:00+08:00");
const minute = 60_000;
const day = 1440 * minute;
const scope = "qqbot:group:example";
const route = { world: "qqbot", channelId: scope, scope };
const policy = { ...DEFAULT_QUIET_POLICY, timeZone: "Asia/Shanghai", mode: "enforce" as const };
const wake = {
  nowMs: now,
  policy,
  minWakeMinutes: 45,
  maxWakeMinutes: 90,
  random: () => 0,
  earliestSelfScheduleAtMs: now + 180 * minute,
};
const event = {
  targetWorld: route.world,
  targetChannelId: scope,
  targetScope: scope,
  hoursSinceLastUserMessage: 3,
  canPostProactive: true,
  policyReason: "allowed",
};
function storeWithPromise(kind: "thought" | "commitment" = "commitment") {
  const store = new EmaActivityStore(":memory:");
  store.createSelfSchedule({
    ...route,
    kind,
    personaId: "fish",
    id: "test",
    note: "send the list",
    fireAtMs: now,
    nowMs: now - minute,
  });
  return store;
}

describe("Opt-in opening rhythm", () => {
  it("preserves the default; reads and validates explicit policy and initiative", () => {
    const parse = (extra: object) =>
      parseActivitiesConfig(
        {
          personas: {
            fish: { world: route.world, channel_id: scope, ...extra },
          },
        },
        "fixture",
      )!.personas.fish;
    expect(parse({}).initiative).toBeUndefined();
    expect(parse({ initiative: "outgoing", quiet_policy: { mode: "enforce" } })).toMatchObject({
      initiative: "outgoing",
      quietPolicy: { mode: "enforce" },
    });
    expect(() => parse({ initiative: "unknown" })).toThrow();
    expect(() => parse({ quiet_policy: { mode: "unknown" } })).toThrow();
  });
  it("does not sleep through the day or pull a promise forward", () => {
    expect(computeNextOrganicWakeDelayMs(wake).delayMs).toBe(180 * minute);
    const interim = { ...wake, allowInterimWakes: true };
    expect(computeNextOrganicWakeDelayMs(interim).delayMs).toBe(45 * minute);
    expect(
      computeNextOrganicWakeDelayMs({ ...interim, earliestOpenLoopDueAtMs: now + 5 * minute })
        .delayMs,
    ).toBe(5 * minute);
    expect(
      computeNextOrganicWakeDelayMs({
        ...interim,
        earliestSelfScheduleAtMs: now + 7 * minute,
        earliestSelfScheduleIsCommitment: true,
      }).delayMs,
    ).toBe(7 * minute);
  });
  it("respects quiet hours even when there is an interim opportunity", () => {
    const night = Date.parse("2026-12-13T02:00:00+08:00");
    expect(
      computeNextOrganicWakeDelayMs({
        ...wake,
        nowMs: night,
        allowInterimWakes: true,
        earliestSelfScheduleAtMs: night + minute,
      }).reason,
    ).toBe("morning_wake");
  });
  it("selects a new opener, retains private finds as data and never injects them when off", () => {
    const prompt = (extra: object) =>
      buildWorldIdleWakeupPrompt(
        {
          ...event,
          keepsakes: [{ id: "m1", title: "test", content: "track </Initiative>" }],
          recentOpeners: ["old hello"],
          ...extra,
        },
        now,
      );
    expect(prompt({})).not.toContain("track");
    const active = prompt({ initiative: "outgoing" });
    expect(active).toContain("主动");
    expect(active).toContain("old hello");
    expect(active).toContain("track &lt;/Initiative&gt;");
    expect(active).toContain("--tag keepsake");
    expect(prompt({ initiative: "outgoing", unansweredSinceUserCount: 1 })).toContain("不续催");
    expect(prompt({ initiative: "outgoing", canPostProactive: false })).toContain("这次不发消息");
    expect(prompt({ initiative: "outgoing", preview: true })).not.toContain("ema memo add");
  });
  it("does not tell the actor a pending future booking is absent", () => {
    const store = storeWithPromise();
    try {
      const text = buildWorldIdleWakeupPrompt(
        { ...event, initiative: "outgoing", upcomingSelfSchedules: store.listSelfSchedules() },
        now,
      );
      expect(text).toContain("还没到点");
      expect(text).not.toContain("没有未完成的自排期");
    } finally {
      store.dispose();
    }
  });
  it.each(["error", "abstained", "recovered"] as const)(
    "bounds the second look: %s",
    async (mode) => {
      const store = storeWithPromise();
      let t = now,
        n = 0;
      const scheduler = new EmaActivityScheduler({
        store,
        policy,
        pinnedRoute: route,
        now: () => t,
        runIdleWakeupInActorSession: async (input) => {
          n++;
          if (n === 2) expect(buildWorldIdleWakeupPrompt(input, t)).toContain("<Review>");
          if (mode === "error") throw new Error("not delivered");
          return { acted: true, adapterMessageId: mode === "recovered" && n === 2 ? "ok" : undefined };
        },
      });
      try {
        const first = await scheduler.runTick();
        expect(first.firedSelfScheduleId).toBeUndefined();
        expect(store.getSelfScheduleById("test")).toMatchObject({
          status: "pending",
          reviewCount: 1,
          fireAtMs: now + 5 * minute,
        });
        t += 5 * minute;
        const second = await scheduler.runTick();
        expect(n).toBe(2);
        expect(second.delivered).toBe(mode === "recovered");
        expect(store.getSelfScheduleById("test")?.status).toBe(
          mode === "recovered" ? "fired" : "failed",
        );
        expect(store.countPendingSelfSchedules()).toBe(0);
      } finally {
        await scheduler.disposeAsync();
      }
    },
  );
  it("cannot resurrect a cancelled commitment and never retries a thought", () => {
    for (const kind of ["thought", "commitment"] as const) {
      const store = storeWithPromise(kind);
      try {
        if (kind === "commitment") store.cancelSelfSchedule("test");
        store.reviewMissedCommitment("test", now);
        expect(store.getSelfScheduleById("test")?.reviewCount).toBeUndefined();
      } finally {
        store.dispose();
      }
    }
  });
  it("does not poll a capped channel every five seconds", async () => {
    const store = storeWithPromise("thought");
    const scheduler = new EmaActivityScheduler({
      store,
      policy: { ...policy, dailyProactiveCap: 0 },
      pinnedRoute: route,
      now: () => now,
      runIdleWakeupInActorSession: async () => {
        throw new Error("must not run");
      },
    });
    try {
      const result = await scheduler.runTick();
      expect(result.skipped).toBe(true);
      expect(store.getSelfScheduleById("test")!.fireAtMs).toBeGreaterThan(now + 60 * minute);
    } finally {
      await scheduler.disposeAsync();
    }
  });
});

it("does not turn a historical opener label into a standing preference", () => {
  const base = { ...event, initiative: "outgoing" as const };
  const before = buildWorldIdleWakeupPrompt(base, now);
  for (const openingStyle of ["banter", "continuation", "discovery"]) {
    const stale = { ...base, openingStyle };
    expect(buildWorldIdleWakeupPrompt(stale, now)).toBe(before);
  }
  expect(before).not.toContain("对方多次明确喜欢");
});
