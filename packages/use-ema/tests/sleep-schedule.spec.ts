import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EmaActivityRegistry,
  EmaActivityScheduler,
  EmaActivityStore,
  ensureEmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { createEmaBetaRoutes } from "../src/routes.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { closeAllKernelStores, getOrCreateKernelStore } from "../src/routes/kernel-world.js";
import { syncActorSleepScheduleTransition } from "../src/services/autonomous-life.js";

describe("Scheduled Sleep Transition, Micro-Dream Trigger, In-Bed Sprite & Bedroom Lights", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    closeAllKernelStores();
    closeAllBudgetLedgers();
    for (const dir of tempRoots.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupApp() {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-sleep-"));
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

  it("verifies atori-inbed.png, bed.json sleep anchor, and bedroom/scene.json bedroomLight toggle exist", () => {
    const assetsRoot = path.resolve(import.meta.dirname, "../world-assets");
    const inbedPath = path.join(assetsRoot, "packs/bigfish-adult/atori-inbed.png");
    expect(fs.existsSync(inbedPath)).toBe(true);
    expect(fs.statSync(inbedPath).size).toBeGreaterThan(2000);

    const bedJson = JSON.parse(
      fs.readFileSync(path.join(assetsRoot, "maps/bedroom/furniture/bed.json"), "utf8"),
    ) as { animations?: Array<{ id: string; animation?: string }> };
    const sleepAnim = bedJson.animations?.find((a) => a.id === "sleep");
    expect(sleepAnim?.animation).toBe("inbed");

    const bedroomScene = JSON.parse(
      fs.readFileSync(path.join(assetsRoot, "maps/bedroom/scene.json"), "utf8"),
    ) as {
      roomLight?: { mode?: string; prop?: string };
      controls?: Array<{ kind?: string; key?: string }>;
    };
    expect(bedroomScene.roomLight).toEqual({ mode: "prop", prop: "bedroomLight" });
    expect(bedroomScene.controls?.some((c) => c.key === "bedroomLight")).toBe(true);
  });

  it("fires onQuietHoursTransition when starting inside quiet hours and transitions actor to study-desk + sleeping + dream", async () => {
    const { dataRoot, globalCfg, app } = setupApp();
    const created = await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试角色",
    });
    expect(created.status).toBe(200);

    // Move atori far out to bookshop first
    const moveRes = await reqJson(app, "POST", "/kernel/move-to", {
      id: "atori",
      targetLocationId: "bookshop",
    });
    expect(moveRes.status).toBe(200);
    expect(moveRes.data.snapshot.presence.currentLocationId).toBe("bookshop");

    const triggerD0 = vi.fn(async () => null);
    const triggerD1 = vi.fn(async () => null);
    const transitions: boolean[] = [];

    // 23:45 Asia/Shanghai = 2026-12-10T15:45:00.000Z
    const nightNowMs = Date.parse("2026-12-10T15:45:00.000Z");
    const store = new EmaActivityStore(path.join(dataRoot, "activities-test.sqlite"));
    const scheduler = new EmaActivityScheduler({
      store,
      registry: new EmaActivityRegistry(),
      policy: {
        quietHoursStartMinute: 23 * 60 + 30,
        quietHoursEndMinute: 7 * 60 + 30,
        timeZone: "Asia/Shanghai",
      },
      now: () => nightNowMs,
      onQuietHoursTransition: async ({ inQuietHours, nowMs }) => {
        transitions.push(inQuietHours);
        await syncActorSleepScheduleTransition("atori", {
          inQuietHours,
          nowMs,
          globalCfg,
          personasDir: globalCfg.personasDir,
          coordinator: { triggerD0, triggerD1 } as any,
        });
      },
    });

    scheduler.start();
    // Allow microtask/promise from onQuietHoursTransition to settle
    await new Promise((r) => setTimeout(r, 80));
    scheduler.dispose();

    expect(transitions).toEqual([true]);
    const kStore = getOrCreateKernelStore(globalCfg);
    const snapNight = kStore.getSnapshot("atori");
    expect(snapNight.presence.currentLocationId).toBe("study-desk");
    expect(snapNight.presence.posture).toBe("sleeping");
    expect(triggerD1).toHaveBeenCalledTimes(1);

    // Calling sync again after 00:00 on the SAME overnight sleep cycle (02:00 CST) must NOT re-trigger D1
    const afterMidnightSameNightMs = Date.parse("2026-12-10T18:00:00.000Z"); // 2026-12-11 02:00 CST
    const secondSync = await syncActorSleepScheduleTransition("atori", {
      inQuietHours: true,
      nowMs: afterMidnightSameNightMs,
      globalCfg,
      personasDir: globalCfg.personasDir,
      coordinator: { triggerD0, triggerD1 } as any,
    });
    expect(secondSync.action).toBe("already_sleeping");
    expect(secondSync.dreamTriggered).toBe(false);
    expect(triggerD1).toHaveBeenCalledTimes(1);

    // Next night (2026-12-11 23:45 CST) MUST run D1 once for the new night
    const nextNightMs = Date.parse("2026-12-11T15:45:00.000Z");
    const nextNightSync = await syncActorSleepScheduleTransition("atori", {
      inQuietHours: true,
      nowMs: nextNightMs,
      globalCfg,
      personasDir: globalCfg.personasDir,
      coordinator: { triggerD0, triggerD1 } as any,
    });
    expect(nextNightSync.dreamTriggered).toBe(true);
    expect(triggerD1).toHaveBeenCalledTimes(2);

    // Morning wake transition sets posture back to idle
    const wakeRes = await syncActorSleepScheduleTransition("atori", {
      inQuietHours: false,
      nowMs: Date.parse("2026-12-11T00:00:00.000Z"),
      globalCfg,
      personasDir: globalCfg.personasDir,
    });
    expect(wakeRes.action).toBe("woke_up");
    expect(wakeRes.snapshot.presence.posture).toBe("idle");
  });

  it("persists sleep schedule via POST /kernel/sleep-schedule and fails closed for disabled actors", async () => {
    const { app } = setupApp();
    await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试角色",
    });

    // Configure an all-day sleep window except 1 minute (always covers nowMs!) -> applyNow puts atori to sleep
    const now = new Date();
    const curMin = now.getHours() * 60 + now.getMinutes();
    const startMin = (curMin + 1440 - 10) % 1440;
    const endMin = (curMin + 10) % 1440;

    const saveRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      quietHoursStartMinute: startMin,
      quietHoursEndMinute: endMin,
      applyNow: true,
    });
    expect(saveRes.status).toBe(200);
    expect(saveRes.data.isInQuietHours).toBe(true);
    expect(saveRes.data.snapshot.presence.currentLocationId).toBe("study-desk");
    expect(saveRes.data.snapshot.presence.posture).toBe("sleeping");


    // While posture === "sleeping", ALL user operations on the actor fail closed with 409 ACTOR_SLEEPING_LOCKED
    const lockedMove = await reqJson(app, "POST", "/kernel/move-to", {
      id: "atori",
      targetLocationId: "home-living-room",
    });
    expect(lockedMove.status).toBe(409);
    expect(lockedMove.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    const lockedIntent = await reqJson(app, "POST", "/kernel/intent", {
      id: "atori",
      actionId: "action:read_book",
      idempotencyKey: "sleep-locked-intent-1",
      expectedFactToken: saveRes.data.snapshot.presence.factToken,
    });
    expect(lockedIntent.status).toBe(409);
    expect(lockedIntent.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    const lockedCycle = await reqJson(app, "POST", "/kernel/autonomous-cycle", {
      id: "atori",
      cycleKey: "sleep-locked-cycle",
    });
    expect(lockedCycle.status).toBe(409);
    expect(lockedCycle.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    const lockedChat = await reqJson(app, "POST", "/persona/chat", {
      id: "atori",
      message: "醒醒陪我聊天",
    });
    expect(lockedChat.status).toBe(409);
    expect(lockedChat.data.reasonCode).toBe("ACTOR_SLEEPING_LOCKED");

    const getRes = await reqJson(app, "GET", "/kernel/sleep-schedule?id=atori");
    expect(getRes.status).toBe(200);
    expect(getRes.data.quietHoursStartMinute).toBe(startMin);
    expect(getRes.data.quietHoursEndMinute).toBe(endMin);

    // applyNow: false persists schedule WITHOUT mutating actor location/posture
    const awakeRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      quietHoursStartMinute: (curMin + 120) % 1440,
      quietHoursEndMinute: (curMin + 240) % 1440,
      applyNow: true,
    });
    expect(awakeRes.status).toBe(200);
    expect(awakeRes.data.snapshot.presence.posture).toBe("idle");
    const noApplyRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      quietHoursStartMinute: startMin,
      quietHoursEndMinute: endMin,
      applyNow: false,
    });
    expect(noApplyRes.status).toBe(200);
    expect(noApplyRes.data.sleepTransition).toBeNull();
    expect(noApplyRes.data.snapshot.presence.posture).toBe("idle");

    // Disable actor -> POST /kernel/sleep-schedule fails closed with HTTP 409
    await reqJson(app, "POST", "/kernel/actor-enabled", { id: "atori", enabled: false });
    const disRes = await reqJson(app, "POST", "/kernel/sleep-schedule", {
      id: "atori",
      quietHoursStartMinute: startMin,
      quietHoursEndMinute: endMin,
      applyNow: true,
    });
    expect(disRes.status).toBe(409);
    expect(disRes.data.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
  });
});
