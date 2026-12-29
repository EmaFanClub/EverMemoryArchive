import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaActivityStore,
  EmaMicroDreamEngine,
  PenguinServerLLMClient,
  deliveryRoute,
  emptyMetrics,
  evaluateProactiveOutbound,
  evaluateQuietPolicy,
  ensureEmaGlobalConfig,
  getLocalTimeParts,
  isMinuteInQuietHours,
  loadEmaGlobalConfig,
  loadOrCreateCognitiveState,
  readCognitiveState,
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

describe("Delivery policy, receipts and historical records", () => {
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

  it("evaluates Quiet Policy guardrails: quiet hours, future-inbound non-grace, backoff & hard drop on scope mismatch", () => {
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

  it("only exempts a specific awaited follow-up from cooldown, and caps explicit commitments", () => {
    const nowMs = Date.parse("2026-12-11T15:00:00+08:00");
    const input = {
      scope: "private", nowMs, sentTodayCount: 1, lastSentAtMs: nowMs - 7 * 60_000,
      consecutiveUnansweredCount: 0, lastUserInboundAtMs: nowMs - 5 * 60_000,
      policy: { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, dailyProactiveCap: 4 },
    };
    const followUp = { id: "songs", scope: input.scope };
    expect(evaluateQuietPolicy({ ...input, followUp }).allow).toBe(true);
    expect(evaluateQuietPolicy(input).reason).toContain("cooldown_active");
    expect(evaluateQuietPolicy({ ...input, followUp, lastUserInboundAtMs: null }).allow).toBe(false);

    const night = Date.parse("2026-12-11T03:00:00+08:00");
    const commitment = {
      ...input, commitment: true, nowMs: night, lastUserInboundAtMs: null,
      lastSentAtMs: night - 5 * 60_000, consecutiveUnansweredCount: 2,
    };
    expect(evaluateQuietPolicy({ ...commitment, sentTodayCount: 4 }).reason).toBe("allowed_commitment");
    expect(evaluateQuietPolicy({ ...commitment, sentTodayCount: 6 }).reason).toContain("commitment_cap_reached");
  });

  it("keeps late receipts and out-of-order inbound on their exact route, even after reopening", () => {
    const file = path.join(mkTmpDir(), "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const route = { world: "qqbot", channelId: "qqbot:c2c:example", scope: "friends" };
    const day = getLocalTimeParts(now, "Asia/Shanghai");
    const snapshot = () => readActivityStoreSnapshot(file, day.dayStartMs, day.dayEndMs, route);
    expect(snapshot().exists).toBe(false);
    expect(fs.existsSync(file)).toBe(false);

    const first = { ...route, adapterMessageId: "p1", messagePreview: "早呀", nowMs: now - 3000 };
    const second = { ...route, adapterMessageId: "p2", messagePreview: "下午好", nowMs: now - 1000 };
    const store = new EmaActivityStore(file);
    try {
      store.recordUserInbound({ ...route, nowMs: now - 2000 });
      store.commitProactiveDelivery(second);
      store.commitProactiveDelivery(first); // Its receipt arrived after a newer inbound.
      store.recordUserInbound({ ...route, nowMs: now - 4000 });
      store.recordUserInbound({ ...route, scope: "elsewhere", nowMs: now });
      store.recordUserInbound({ ...route, world: "web", nowMs: now });
      expect(snapshot().deliveryStats).toMatchObject({
        personaSentTodayCount: 2, targetLastSentAtMs: second.nowMs,
        targetLastInboundAtMs: now - 2000, targetUnansweredStreak: 1,
      });
      store.recordUserInbound({ ...route, nowMs: second.nowMs });
      expect(snapshot().deliveryStats.targetUnansweredStreak).toBe(0);
    } finally {
      store.dispose();
    }

    const reopened = new EmaActivityStore(file);
    try {
      reopened.recordUserInbound({ ...route, nowMs: now + 1000 });
      reopened.commitProactiveDelivery({ ...second, nowMs: now + 2000, messagePreview: "duplicate" });
      reopened.commitProactiveDelivery({ ...second, nowMs: now + 3000, scope: "elsewhere" });
      expect(reopened.listRecentProactiveDeliveries(5, route)).toMatchObject([
        { adapterMessageId: "p2", messagePreview: "下午好", sentAtMs: second.nowMs },
        { adapterMessageId: "p1", messagePreview: "早呀", sentAtMs: first.nowMs },
      ]);
    } finally {
      reopened.dispose();
    }
    expect(snapshot()).toMatchObject({
      exists: true, journalCount: 0,
      deliveryStats: { personaSentTodayCount: 3, targetUnansweredStreak: 0, targetLastSentAtMs: second.nowMs },
    });
  });

  it("does not treat a due historical note as permission, a greeting as a follow-up, or a gate as a post", () => {
    const file = path.join(mkTmpDir(), "activities.sqlite");
    const now = Date.parse("2026-12-07T06:00:00Z");
    const route = { world: "qqbot", channelId: "qqbot:group:example", scope: "friends" };
    const policy = { timeZone: "Asia/Shanghai", minCooldownMinutes: 90, dailyProactiveCap: 1 };
    restoreFullActivityBackup(file, {
      openLoops: [route.scope, "other"].map(scope => ({
        ...route, id: scope, scope, title: scope, summary: scope, dueAtMs: now - 1, createdAtMs: now - 60_000,
      })),
    });
    const store = new EmaActivityStore(file);
    try {
      const gate = (at: number) => evaluateProactiveOutbound(store, route, { policy }, at);
      expect(gate(now).allow).toBe(true);
      expect(store.listRecentProactiveDeliveries()).toEqual([]);
      store.commitProactiveDelivery({ ...route, adapterMessageId: "confirmed", messagePreview: "你好", nowMs: now });
      store.recordUserInbound({ ...route, nowMs: now + 60_000 });
      expect(evaluateProactiveOutbound(store, route, {
        policy: { timeZone: policy.timeZone, minCooldownMinutes: 90 },
      }, now + 2 * 60_000).reason).toContain("cooldown_active");
      expect(gate(now + 2 * 3600_000).reason).toContain("daily_cap_reached");
      expect(evaluateProactiveOutbound(store, { ...route, scope: "other" }, { policy }, now)
        .reason).toContain("daily_cap_reached");
      expect(gate(now + 12 * 3600_000).reason).toBe("quiet_hours");
      expect(gate(now + 24 * 3600_000).allow).toBe(true);
      expect(store.listRecentProactiveDeliveries()).toMatchObject([{ adapterMessageId: "confirmed", loopId: null }]);
      expect(store.countJournalEntries()).toBe(0);
    } finally {
      store.dispose();
    }
    expect(exportFullActivityBackup(file).openLoops.map(loop => loop.status)).toEqual(["open", "open"]);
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
    const stored = readCognitiveState(statePath);
    expect(stored?.memoryIndex).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toContain("invented");
  });

  it("binds a QQ contact by world, channel and private scope, even under advisory policy", () => {
    const dir = mkTmpDir();
    const cfg = ensureEmaGlobalConfig({ dataRoot: dir, emaDataDir: path.join(dir, "ema") });
    const channel = "qqbot:group:example";
    updateEmaActivitiesPersonaSection(cfg.configPath, "sakana-kawaii", () => ({
      world: "qqbot", channel_id: channel, scope: "friends", label: "示例交流群",
      initiative: "outgoing", heartbeat_interval_minutes: 45,
      quiet_policy: { mode: "advisory", daily_proactive_cap: 0 },
    }));
    const pin = loadEmaGlobalConfig(cfg.configPath).activities!.personas["sakana-kawaii"];
    expect(pin).toMatchObject({
      label: "示例交流群", initiative: "outgoing", scope: "friends", heartbeatIntervalMinutes: 45,
    });
    const settings = { pinnedRoute: pin, policy: pin.quietPolicy };
    const route = deliveryRoute("qqbot", channel, pin);
    const dm = deliveryRoute("qqbot", "qqbot:c2c:example", pin);
    expect(route.scope).toBe("friends");
    expect(dm.scope).toBe(dm.channelId);
    expect(deliveryRoute("web", channel, pin).scope).toBe(channel);
    expect(deliveryRoute("qqbot", channel).scope).toBe(channel);

    const now = Date.parse("2026-12-07T02:00:00+08:00");
    const store = new EmaActivityStore(":memory:");
    try {
      store.recordUserInbound({ ...dm, nowMs: now - 1000 });
      expect(evaluateProactiveOutbound(store, route, settings, now)).toMatchObject({
        allow: true, reason: "advisory_mechanism_only",
      });
      for (const target of [dm, { ...route, world: "web" }, { ...route, channelId: "other" }, { ...route, scope: "other" }]) {
        expect(evaluateProactiveOutbound(store, target, settings, now)).toMatchObject({
          allow: false, reason: "route_mismatch", action: "drop",
        });
      }
      const enforce = { pinnedRoute: pin, policy: { timeZone: "Asia/Shanghai" } };
      expect(evaluateProactiveOutbound(store, route, enforce, now).reason).toBe("quiet_hours");
      store.recordUserInbound({ ...route, nowMs: now - 1000 });
      expect(evaluateProactiveOutbound(store, route, enforce, now).allow).toBe(true);
      expect(store.listRecentProactiveDeliveries()).toEqual([]);
    } finally {
      store.dispose();
    }
  });
});
