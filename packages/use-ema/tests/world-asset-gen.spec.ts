import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  authorizeBudgetSpend,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  validateBudgetPolicyConfig,
} from "@prism-shadow/EverMemoryArchive";
import { createEmaBetaRoutes } from "../src/routes.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { closeAllKernelStores } from "../src/routes/kernel-world.js";
import {
  setWorldAssetImageGenRunnerForTests,
  type ImageGenRunInput,
} from "../src/services/world-asset-gen.js";

// Minimal valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Dynamic World Expansion, Auto Penguin t2i Texture Generation & Image-Gen Budget", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    setWorldAssetImageGenRunnerForTests(null);
    closeAllKernelStores();
    closeAllBudgetLedgers();
    for (const dir of tempRoots.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupApp() {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-asset-gen-"));
    tempRoots.push(dataRoot);
    const cfg = ensureEmaGlobalConfig({ dataRoot });
    const app = createEmaBetaRoutes({ dataRoot });
    return { dataRoot, configPath: cfg.configPath, app };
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

  it("verifies all 15 Atori state sprites exist and actions/animations use 320x360 aligned frames", () => {
    const packDir = path.resolve(
      import.meta.dirname,
      "../world-assets/packs/bigfish-adult",
    );
    const expectedStates = [
      "idle",
      "walk",
      "sit",
      "lounge",
      "read",
      "work",
      "sleep",
      "doze",
      "play",
      "stretch",
      "stargaze",
      "cook",
      "eat",
      "tea",
      "swing",
    ];
    for (const st of expectedStates) {
      const p = path.join(packDir, `atori-${st}.png`);
      expect(fs.existsSync(p), `Missing atori-${st}.png`).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(1000);
    }
    for (const th of ["living", "bedroom", "garden", "kitchen", "lighthouse-square", "bookshop", "atori-pin"]) {
      const tp = path.join(packDir, `thumb-${th}.png`);
      expect(fs.existsSync(tp), `Missing thumb-${th}.png`).toBe(true);
      expect(fs.statSync(tp).size).toBeGreaterThan(1000);
    }
    const animations = JSON.parse(
      fs.readFileSync(path.join(packDir, "animations.json"), "utf8"),
    ) as Array<{ id: string; frames: Array<{ rect: number[] }> }>;
    for (const anim of animations) {
      for (const frame of anim.frames) {
        expect(frame.rect).toEqual([0, 0, 320, 360]);
      }
    }
  });

  it("auto-generates textures for new place/object/action, records image_gen budget, and respects daily caps", async () => {
    const { configPath, app } = setupApp();
    const t2iCalls: ImageGenRunInput[] = [];
    setWorldAssetImageGenRunnerForTests(async (input) => {
      t2iCalls.push(input);
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        promptTokens: 120,
        responseTokens: 1120,
        costUsd: 0.02,
      };
    });

    const createdPersona = await reqJson(app, "POST", "/persona/create", {
      id: "atori",
      name: "亚托莉",
      displayName: "亚托莉",
      gender: "female",
      relationship: "伴侣",
      summary: "测试角色亚托莉",
    });
    expect(createdPersona.status).toBe(200);

    // 1. Create a new place -> auto-generates scene backdrop & merges into world-scene
    const placeRes = await reqJson(app, "POST", "/kernel/places", {
      placeId: "seaside-cafe",
      name: "海边咖啡馆",
      description: "温暖的木质海景咖啡馆",
      personaId: "atori",
    });
    expect(placeRes.status).toBe(200);
    expect(placeRes.data.ok).toBe(true);
    expect(placeRes.data.assetGen.generated).toBe(true);
    expect(t2iCalls[0]?.kind).toBe("place");
    expect(t2iCalls[0]?.aspectRatio).toBe("16:9");

    const customSceneRes = await reqJson(app, "GET", "/kernel/world-scene?map=seaside-cafe");
    expect(customSceneRes.status).toBe(200);
    expect(
      customSceneRes.data.mapsIndex.maps.some((m: { id: string }) => m.id === "seaside-cafe"),
    ).toBe(true);
    expect(customSceneRes.data.characterThumb).toBe("thumb-atori-pin.png");
    expect(customSceneRes.data.placeThumbs?.["home-living-room"]).toBe("thumb-living.png");
    expect(customSceneRes.data.placeThumbs?.["seaside-cafe"]).toBeTruthy();

    // 2. Create a new object in that place -> auto-generates object sprite & serves via /assets/*
    const objRes = await reqJson(app, "POST", "/kernel/objects", {
      placeId: "seaside-cafe",
      name: "复古留声机",
      description: "黄铜喇叭黑胶留声机",
      personaId: "atori",
    });
    expect(objRes.status).toBe(200);
    expect(objRes.data.assetGen.generated).toBe(true);
    expect(t2iCalls[1]?.kind).toBe("object");
    expect(t2iCalls[1]?.aspectRatio).toBe("1:1");

    const assetHttpRes = await app.request(
      `http://localhost${objRes.data.assetGen.assetUrl}`,
    );
    expect(assetHttpRes.status).toBe(200);
    expect(assetHttpRes.headers.get("content-type")).toBe("image/png");

    // 3. Create a new interaction action -> auto-generates character pose sprite & usable via /kernel/intent
    const actRes = await reqJson(app, "POST", "/kernel/actions", {
      actionId: "action:paint_watercolor",
      title: "画海景水彩画",
      posture: "organizing",
      personaId: "atori",
    });
    expect(actRes.status).toBe(200);
    expect(actRes.data.assetGen.generated).toBe(true);
    expect(t2iCalls[2]?.kind).toBe("action");

    const sceneAfterAct = await reqJson(app, "GET", "/kernel/world-scene?map=seaside-cafe");
    expect(sceneAfterAct.data.actions.paint_watercolor).toBeDefined();
    expect(sceneAfterAct.data.furniture.some((f: { name?: { zh?: string } }) => f.name?.zh === "复古留声机")).toBe(true);

    const snapBefore = await reqJson(app, "GET", "/kernel/snapshot?id=atori");
    const intentRes = await reqJson(app, "POST", "/kernel/intent", {
      id: "atori",
      actionId: "action:paint_watercolor",
      idempotencyKey: "test-paint-1",
      expectedFactToken: snapBefore.data.snapshot.presence.factToken,
    });
    expect(intentRes.status).toBe(200);
    expect(intentRes.data.receipt.accepted).toBe(true);

    // 4. Verify Image-Gen Budget Track recorded 3 images ($0.06)
    const budgetRes = await reqJson(app, "GET", "/budget?personaId=atori");
    expect(budgetRes.status).toBe(200);
    expect(budgetRes.data.summary.imageGen.countToday).toBe(3);
    expect(budgetRes.data.summary.imageGen.todayUsd).toBeCloseTo(0.06, 4);

    // 5. Tighten imageGenDailyCapUsd to $0.06 -> next creation MUST NOT invoke t2i!
    const capRes = await reqJson(app, "PUT", "/budget", {
      personaId: "atori",
      policy: { imageGenDailyCapUsd: 0.06 },
    });
    expect(capRes.status).toBe(200);
    expect(capRes.data.summary.imageGen.dailyCapped).toBe(true);

    const blockedObjRes = await reqJson(app, "POST", "/kernel/objects", {
      placeId: "seaside-cafe",
      name: "海螺风铃",
      personaId: "atori",
    });
    expect(blockedObjRes.status).toBe(200);
    expect(blockedObjRes.data.assetGen.generated).toBe(false);
    expect(blockedObjRes.data.assetGen.skippedReason).toContain("image_gen_daily_cap_reached");
    expect(t2iCalls.length).toBe(3);

    // Verify TOML persistence retained imageGen budget settings across reload
    const reloadedCfg = loadEmaGlobalConfig(configPath);
    const policy = validateBudgetPolicyConfig(reloadedCfg.budget);
    expect(policy.imageGenDailyCapUsd).toBe(0.06);
    expect(policy.imageGenEnabled).toBe(true);
    expect(authorizeBudgetSpend).toBeTypeOf("function");
  });

  it("blocks private-storage overwrite, enforces fail-closed budget without persona & under concurrency, and prevents 404 on budget-skipped places", async () => {
    const { configPath, app } = setupApp();
    let calls = 0;
    setWorldAssetImageGenRunnerForTests(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return {
        pngBytes: TINY_PNG,
        provider: "penguin-go",
        model: "gemini-nano-banana-2.1",
        costUsd: 0.02,
      };
    });

    // 1. Private place overwrite blocked (403) + invalid placeId rejected (400)
    const privRes = await reqJson(app, "POST", "/kernel/places", {
      placeId: "private-storage",
      name: "偷看收纳室",
    });
    expect(privRes.status).toBe(403);
    expect(privRes.data.error).toBe("FORBIDDEN_PRIVATE_PLACE");

    const badRes = await reqJson(app, "POST", "/kernel/places", {
      placeId: "../escape",
      name: "非法路径",
    });
    expect(badRes.status).toBe(400);

    // 2. Cap to 2 images/day via /budget BEFORE any persona exists -> fail-closed & concurrency-safe
    const putCap = await reqJson(app, "PUT", "/budget", {
      policy: { maxImageGenPerDay: 2, imageGenDailyCapUsd: 1.0 },
    });
    expect(putCap.status).toBe(200);

    const concurrent = await Promise.all([
      reqJson(app, "POST", "/kernel/objects", { placeId: "home-living-room", name: "复古台灯" }),
      reqJson(app, "POST", "/kernel/objects", { placeId: "home-living-room", name: "陶瓷花瓶" }),
      reqJson(app, "POST", "/kernel/objects", { placeId: "home-living-room", name: "香薰蜡烛" }),
      reqJson(app, "POST", "/kernel/objects", { placeId: "home-living-room", name: "小地球仪" }),
    ]);
    const generatedCount = concurrent.filter((r) => r.data.assetGen?.generated).length;
    expect(generatedCount).toBe(2);
    expect(calls).toBe(2);
    expect(
      concurrent.filter((r) => !r.data.assetGen?.generated).every((r) =>
        String(r.data.assetGen?.skippedReason || "").includes("image_gen_count_cap_reached"),
      ),
    ).toBe(true);

    // Verify all 2 generated objects persisted into world-scene without lost update
    const livingScene = await reqJson(app, "GET", "/kernel/world-scene?map=living");
    expect(livingScene.status).toBe(200);
    const customNames = livingScene.data.furniture
      .filter((f: { id?: string }) => String(f.id || "").startsWith("custom_"))
      .map((f: { name?: { zh?: string } }) => f.name?.zh);
    expect(customNames.length).toBe(2);

    // 3. New place created while image_gen is capped MUST still load 200 in /kernel/world-scene (no 404)
    const cappedPlace = await reqJson(app, "POST", "/kernel/places", {
      placeId: "rooftop-garden",
      name: "天台花园",
      description: "微风吹拂的顶楼天台",
    });
    expect(cappedPlace.status).toBe(200);
    expect(cappedPlace.data.assetGen.generated).toBe(false);

    const rooftopScene = await reqJson(app, "GET", "/kernel/world-scene?map=rooftop-garden");
    expect(rooftopScene.status).toBe(200);
    expect(rooftopScene.data.mapsIndex.maps.some((m: { id: string }) => m.id === "rooftop-garden")).toBe(true);
    expect(loadEmaGlobalConfig(configPath).budget?.maxImageGenPerDay).toBe(2);
  });
});
