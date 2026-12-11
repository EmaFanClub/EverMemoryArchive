import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { ensureEmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { createEmaBetaRoutes } from "../src/routes.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { closeAllKernelStores, getOrCreateKernelStore } from "../src/routes/kernel-world.js";
import { readCompanionActivityStatusSnapshot } from "../src/services/world-dispatch.js";
import { executeScheduledDailyStepOrLifeStep, generateDailyWorldPlan } from "../src/services/autonomous-life.js";

describe("Local-Day Proactive Share, Auto QQ Route, and Frequent Autonomous Life Rhythm", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    closeAllKernelStores();
    closeAllBudgetLedgers();
    for (const dir of tempRoots.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupApp() {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-life-"));
    tempRoots.push(dataRoot);
    const globalCfg = ensureEmaGlobalConfig({ dataRoot });
    const app = createEmaBetaRoutes({ dataRoot });
    return { dataRoot, globalCfg, app };
  }

  async function reqJson(
    app: ReturnType<typeof createEmaBetaRoutes>,
    method: string,
    subPath: string,
    body?: unknown,
  ) {
    const res = await app.request(`http://localhost/api/plugins/@local/ema-beta${subPath}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json()) as Record<string, any>;
    return { status: res.status, data };
  }

  it("keeps 07:30 CST events inside today at 08:42 CST across the UTC midnight boundary", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试",
    });

    const store = getOrCreateKernelStore(globalCfg);
    const presence = store.ensurePresence("atori");
    // 2026-12-11 07:30 CST = 2026-12-10T23:30:00.000Z
    const morning0730Cst = Date.parse("2026-12-10T23:30:00.000Z");
    const morning0842Cst = Date.parse("2026-12-11T00:42:00.000Z");

    store.submitIntent({
      personaId: "atori",
      actionId: "action:brew_tea",
      idempotencyKey: "cst-morning-1",
      expectedFactToken: presence.factToken,
      note: "早晨泡了杯热茶",
    });
    // Backdate occurred_at to 07:30 CST (previous UTC day)
    (store as any).db
      .prepare(`UPDATE committed_events SET occurred_at = ? WHERE persona_id = 'atori'`)
      .run(morning0730Cst);

    const todayEvents = store.listTodayCommittedEvents("atori", morning0842Cst, "Asia/Shanghai");
    expect(todayEvents.length).toBe(1);
    expect(todayEvents[0]?.summary).toContain("热茶");
  });

  it("auto-binds QQ C2C route with 20-45m organic wake band and supports frequent life-rhythm steps & forced manual share", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试",
    });

    // Seed qqbot-world.sqlite with a C2C channel and bind default_persona = "atori"
    fs.mkdirSync(path.dirname(globalCfg.world.qqbot!.dbPath), { recursive: true });
    const qdb = new DatabaseSync(globalCfg.world.qqbot!.dbPath);
    qdb.exec(`
      CREATE TABLE IF NOT EXISTS channels (
        channel_id TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL
      );
    `);
    qdb.prepare(`INSERT INTO channels (channel_id, updated_at) VALUES (?, ?)`).run(
      "qqbot:c2c:TEST_USER_OPENID",
      Date.now(),
    );
    qdb.close();

    // Update config.toml qqbot default_persona = "atori"
    const rawCfg = fs.readFileSync(globalCfg.configPath, "utf8");
    const patchedCfg = rawCfg.includes("default_persona")
      ? rawCfg.replace(/default_persona\s*=\s*"[^"]*"/, 'default_persona = "atori"')
      : rawCfg.replace("[world.qqbot]", '[world.qqbot]\ndefault_persona = "atori"');
    fs.writeFileSync(globalCfg.configPath, patchedCfg, "utf8");
    const reloadedCfg = ensureEmaGlobalConfig({ configPath: globalCfg.configPath });

    const snap = readCompanionActivityStatusSnapshot({
      personaId: "atori",
      personasDir: reloadedCfg.personasDir,
      globalCfg: reloadedCfg,
    });
    expect(snap).not.toBeNull();
    expect(snap!.status.pinnedRoute?.channelId).toBe("qqbot:c2c:TEST_USER_OPENID");
    expect(snap!.status.minWakeMinutes).toBe(20);
    expect(snap!.status.maxWakeMinutes).toBe(45);

    // Life rhythm endpoint: configure 2-4 min & triggerNow executes 0-LLM world step
    const lifeRes = await reqJson(app, "POST", "/kernel/life-rhythm", {
      id: "atori",
      enabled: true,
      minIntervalMinutes: 2,
      maxIntervalMinutes: 4,
      triggerNow: true,
    });
    expect(lifeRes.status).toBe(200);
    expect(lifeRes.data.minIntervalMinutes).toBe(2);
    expect(lifeRes.data.maxIntervalMinutes).toBe(4);
    expect(lifeRes.data.stepResult.ok).toBe(true);
    expect(lifeRes.data.snapshot.recentEvents.length).toBeGreaterThanOrEqual(1);

    // Forced manual proactive-share must succeed even without pre-existing candidates or on repeat shadow checks
    const shareRes = await reqJson(app, "POST", "/kernel/proactive-share", {
      id: "atori",
      force: true,
      shadowOnly: true,
    });
    expect(shareRes.status).toBe(200);
    expect(shareRes.data.status).toBe("shadow");
    expect(shareRes.data.eventsUsed.length).toBeGreaterThanOrEqual(1);
  });

  it("blocks forced manual share when life_share is paused (consecutive_unanswered_7d), disabled, or .ema_disabled exists", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试",
    });

    const store = getOrCreateKernelStore(globalCfg);
    const nowMs = Date.now();
    // Simulate 2 unanswered outbound proactive shares -> triggers 7-day auto-pause
    store.recordProactiveReplyOutcome("atori", "life_share", "sent", nowMs - 10_000);
    store.recordProactiveReplyOutcome("atori", "life_share", "sent", nowMs - 5_000);

    const pausedShare = await reqJson(app, "POST", "/kernel/proactive-share", {
      id: "atori",
      force: true,
      explicitMessage: "不应绕过7天暂停门禁",
    });
    expect(pausedShare.status).toBe(200);
    expect(pausedShare.data.status).toBe("abstained");
    expect(pausedShare.data.reason).toBe("consecutive_unanswered_7d");

    // Reset via user reply, then drop .ema_disabled disk lock -> still abstains
    store.recordProactiveReplyOutcome("atori", "life_share", "user_replied", nowMs);
    const agentStateDir = path.join(globalCfg.appDataDir, "agents", "ema_beta_atori", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    fs.writeFileSync(path.join(agentStateDir, ".ema_disabled"), "{}", "utf8");

    const diskDisabledShare = await reqJson(app, "POST", "/kernel/proactive-share", {
      id: "atori",
      force: true,
      explicitMessage: "不应绕过磁盘禁用锁",
    });
    expect(diskDisabledShare.status).toBe(409);
    expect(diskDisabledShare.data.error).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    expect(diskDisabledShare.data.status).toBe("abstained");
    expect(diskDisabledShare.data.reason).toBe("actor_disabled");
  });

  it("adjudicates morning daily LLM plan in World Kernel, rejects forged items, and executes due items with 0 extra LLM calls", async () => {
    const { globalCfg, app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试",
    });

    const nowMs = Date.now();
    const res = await generateDailyWorldPlan("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs,
      explicitItems: [
        { time: "08:00", placeId: "home-living-room", actionId: "interact:obj:window-plant", note: "给窗台绿植浇浇水" },
        { time: "09:00", placeId: "private-storage", actionId: "action:rest", note: "试图闯入私密储藏室" },
        { time: "10:00", placeId: "bookshop", actionId: "interact:obj:piano", note: "跨地点物体错误" },
        { time: "23:59", placeId: "home-living-room", actionId: "action:brew_tea", note: "睡前热茶" },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.plan?.items.length).toBe(4);
    expect(res.plan?.items[0]?.status).toBe("pending");
    expect(res.plan?.items[1]?.status).toBe("rejected");
    expect(res.plan?.items[1]?.rejectReason).toBe("FORBIDDEN_OR_UNKNOWN_PLACE");
    expect(res.plan?.items[2]?.status).toBe("rejected");
    expect(res.plan?.items[2]?.rejectReason).toBe("OBJECT_NOT_IN_PLACE");

    // Due item (08:00 <= midday) executes deterministically with 0 LLM calls
    const noonMs = Date.parse(new Date(nowMs).toISOString().slice(0, 10) + "T05:00:00.000Z"); // 13:00 CST
    const stepRes = executeScheduledDailyStepOrLifeStep("atori", {
      globalCfg,
      personasDir: globalCfg.personasDir,
      nowMs: noonMs,
      ignoreQuietHours: true,
    });
    expect(stepRes.ok).toBe(true);
    expect(stepRes.reason).toBe("daily_plan_executed");
    expect(stepRes.snapshot.recentEvents[0]?.summary).toContain("给窗台绿植浇浇水");

    const getPlan = await reqJson(app, "GET", "/kernel/daily-plan?id=atori");
    expect(getPlan.status).toBe(200);
    expect(getPlan.data.plan.items.some((i: { status: string }) => i.status === "completed")).toBe(true);
  });

  it("separates indoor window weather from outdoor seasonal weather on built-in and custom scenes", async () => {
    const { app } = setupApp();
    await reqJson(app, "POST", "/kernel/places", {
      placeId: "sunny-pier",
      name: "晴空栈桥",
      kind: "outdoor",
      autoGenerateAsset: false,
    });
    await reqJson(app, "POST", "/kernel/places", {
      placeId: "cozy-attic",
      name: "温馨阁楼",
      kind: "room",
      autoGenerateAsset: false,
    });

    const pierScene = await reqJson(app, "GET", "/kernel/world-scene?map=sunny-pier");
    expect(pierScene.status).toBe(200);
    expect(pierScene.data.scene.isOutdoor).toBe(true);
    expect(pierScene.data.furniture.some((f: { id: string }) => f.id === "custom_weather_sunny-pier")).toBe(true);

    const atticScene = await reqJson(app, "GET", "/kernel/world-scene?map=cozy-attic");
    expect(atticScene.status).toBe(200);
    expect(atticScene.data.scene.isOutdoor).toBe(false);
    expect(atticScene.data.furniture.some((f: { id: string }) => f.id === "custom_weather_cozy-attic")).toBe(false);
    expect(atticScene.data.scene.roomLight?.prop).toBe("customRoomLight");

    const livingScene = await reqJson(app, "GET", "/kernel/world-scene?map=living");
    const livWin = livingScene.data.furniture.find((f: { id: string }) => f.id === "living_window");
    expect(livWin.parts.some((p: { preset?: string }) => p.preset === "window_weather")).toBe(true);

    const bedroomScene = await reqJson(app, "GET", "/kernel/world-scene?map=bedroom");
    const bedWin = bedroomScene.data.furniture.find((f: { id: string }) => f.id === "window");
    expect(bedWin.parts.some((p: { preset?: string }) => p.preset === "window_weather")).toBe(true);
  });
});
