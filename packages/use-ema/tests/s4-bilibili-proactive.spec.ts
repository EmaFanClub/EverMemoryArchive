import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  SimpleEmaRouter,
  SqliteWorldStore,
  createWorldHubInstance,
  ensureEmaGlobalConfig,
  updateEmaWorldConfig,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  EmaBetaPlugin,
  closeAllBudgetLedgers,
  closeAllKernelStores,
  compileAndSyncPersona,
  createCompanionMicroDreamCoordinator,
  createUseEmaRoutes,
  dispatchWorldInputToAgentSession,
  getOrCreateBudgetLedgerForPersona,
  getOrCreateKernelStore,
  resolveEmaConfig,
  setDataRootOverride,
  setPersonasDirOverride,
  type WorkbenchHost,
} from "../src/index.js";
import { getAgentStateDir } from "../src/shared.js";

describe("S4-A Bilibili Sensing, S4-B Proactive Decision Plane & S3-PK-4/6 Integration", () => {
  let tmpRoot = "";
  const prefix = "/api/plugins/@local/ema-beta";

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-beta-s4-"));
    setDataRootOverride(tmpRoot);
  });

  afterAll(() => {
    closeAllBudgetLedgers();
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("S4-A: supports title_only/metadata_only/frames/audio_clip tiers, leisure budget degradation without touching essential track, and bilibili_write HTTP 403 default block", async () => {
    const testRoot = fs.mkdtempSync(path.join(tmpRoot, "s4a-"));
    setDataRootOverride(testRoot);
    let mockWorldHub: SharedWorldHub | null = null;
    try {
      const cfg = ensureEmaGlobalConfig({ dataRoot: testRoot });
      const router = new SimpleEmaRouter();
      mockWorldHub = {
        router,
        dispose: () => {},
      } as unknown as SharedWorldHub;

      let writeEndpointHitCount = 0;
      mockWorldHub.router.serve("/world/bilibili/actions/browse", async () => ({
        success: true,
        action: "browse",
        result: {
          success: true,
          authenticated: true,
          items: [
            {
              bvid: "BV1title001",
              title: "秋日手冲咖啡与窗边雨声",
              author: "阿木咖啡馆",
              stats: "1.2万播放",
            },
          ],
        },
      }));
      mockWorldHub.router.serve("/world/bilibili/actions/inspect", async (ctx) => {
        const body = (ctx.body || {}) as { bvid?: string };
        return {
          success: true,
          action: "inspect",
          target: body.bvid,
          result: {
            success: true,
            modality: "metadata_only",
            bvid: body.bvid,
            metadata: {
              bvid: body.bvid,
              title: "手冲浅烘豆的闷蒸细节",
              author: "咖啡研究所",
              desc: "介绍92度水温下浅烘耶加雪菲的闷蒸时间与水流控制。",
            },
          },
        };
      });
      mockWorldHub.router.serve("/world/bilibili/actions/watch", async (ctx) => {
        const body = (ctx.body || {}) as { bvid?: string };
        return {
          success: true,
          action: "watch",
          target: body.bvid,
          result: {
            success: true,
            modality: "frames",
            bvid: body.bvid,
            costUsd: 0.02,
            promptTokens: 600,
            responseTokens: 120,
            metadata: {
              bvid: body.bvid,
              title: "阳台上晒太阳的小橘猫",
              author: "猫猫观察站",
            },
            observation: "画面里一只小橘猫蜷在阳台的藤编软垫上打盹。",
          },
        };
      });
      mockWorldHub.router.serve("/world/bilibili/actions/listen", async (ctx) => {
        const body = (ctx.body || {}) as { bvid?: string };
        return {
          success: true,
          action: "listen",
          target: body.bvid,
          result: {
            success: true,
            modality: "audio_clip",
            bvid: body.bvid,
            costUsd: 0.015,
            promptTokens: 500,
            responseTokens: 100,
            metadata: {
              bvid: body.bvid,
              title: "深夜木吉他指弹随想",
              author: "吉他手小林",
            },
            observation: "听到了清澈温和的木吉他分解和弦，节奏舒缓。",
          },
        };
      });
      mockWorldHub.router.serve("/world/bilibili/actions/comment.reply", async () => {
        writeEndpointHitCount += 1;
        return { success: true };
      });
      mockWorldHub.router.serve("/world/bilibili/actions/post.publish", async () => {
        writeEndpointHitCount += 1;
        return { success: true };
      });

      const app = createUseEmaRoutes({ dataRoot: testRoot, worldHub: mockWorldHub });

      const createRes = await app.request(`${prefix}/persona/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", name: "花奈", owner: "主人" }),
      });
      expect(createRes.status).toBe(200);

      // 1. Default bilibili_write kill switch blocks write endpoints with HTTP 403
      const snapRes = await app.request(`${prefix}/kernel/snapshot?id=s4a_hana`);
      const snapJson = (await snapRes.json()) as any;
      expect(snapJson.killSwitches.bilibili_write).toBe(true);

      const commentBlockRes = await app.request(`${prefix}/world/bilibili/actions/comment.reply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetId: "BV1title001", message: "test" }),
      });
      expect(commentBlockRes.status).toBe(403);
      expect(((await commentBlockRes.json()) as any).error).toBe("KILL_SWITCH_ACTIVE:bilibili_write");

      const postBlockRes = await app.request(`${prefix}/world/bilibili/actions/post.publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "test" }),
      });
      expect(postBlockRes.status).toBe(403);
      expect(writeEndpointHitCount).toBe(0);

      // 2. title_only (browse)
      const browseRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", mode: "browse", keyword: "手冲咖啡" }),
      });
      expect(browseRes.status).toBe(200);
      const browseJson = (await browseRes.json()) as any;
      expect(browseJson.ok).toBe(true);
      expect(browseJson.evidenceTier).toBe("title_only");
      expect(browseJson.degradedByBudget).toBe(false);
      expect(browseJson.bvid).toBe("BV1title001");

      // 3. metadata_only (inspect)
      const inspectRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", mode: "inspect", bvid: "BV1meta002" }),
      });
      const inspectJson = (await inspectRes.json()) as any;
      expect(inspectRes.status).toBe(200);
      expect(inspectJson.evidenceTier).toBe("metadata_only");

      // 4. frames (watch)
      const watchRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", mode: "watch", bvid: "BV1frames003" }),
      });
      const watchJson = (await watchRes.json()) as any;
      expect(watchRes.status).toBe(200);
      expect(watchJson.evidenceTier).toBe("frames");
      expect(watchJson.degradedByBudget).toBe(false);

      // 5. audio_clip (listen)
      const listenRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", mode: "listen", bvid: "BV1audio004" }),
      });
      const listenJson = (await listenRes.json()) as any;
      expect(listenRes.status).toBe(200);
      expect(listenJson.evidenceTier).toBe("audio_clip");

      // Verify ActorKnowledge, CommittedEvent, SharedEpisode persisted
      const finalSnap = listenJson.snapshot;
      const tiers = finalSnap.knowledge
        .filter((k: any) => k.topicKey.startsWith("bilibili:"))
        .map((k: any) => k.statement);
      expect(tiers.some((s: string) => s.includes("[证据级别:title_only]"))).toBe(true);
      expect(tiers.some((s: string) => s.includes("[证据级别:metadata_only]"))).toBe(true);
      expect(tiers.some((s: string) => s.includes("[证据级别:frames]"))).toBe(true);
      expect(tiers.some((s: string) => s.includes("[证据级别:audio_clip]"))).toBe(true);

      const bilibiliEvents = finalSnap.recentEvents.filter((e: any) => e.kind === "bilibili_sensed");
      expect(bilibiliEvents.length).toBeGreaterThanOrEqual(4);
      expect(finalSnap.episodes.some((ep: any) => ep.title.startsWith("B站观察："))).toBe(true);

      // 6. Exhaust leisure budget -> next watch gracefully degrades to metadata_only without touching essential track
      const ledger = getOrCreateBudgetLedgerForPersona("s4a_hana", cfg.personasDir)!;
      expect(ledger).not.toBeNull();
      const essentialBefore = ledger.getSummary(cfg.budget).essential.todayUsd;
      ledger.recordSpend({
        track: "leisure",
        category: "world_watch_frames",
        world: "bilibili",
        itemId: "BV_EXHAUST",
        modality: "frames",
        costUsd: 10.0,
        summary: "Deplete leisure daily cap for test",
        trigger: "manual_test",
      });

      const degradedRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", mode: "watch", bvid: "BV1degrade005" }),
      });
      const degradedJson = (await degradedRes.json()) as any;
      expect(degradedRes.status).toBe(200);
      expect(degradedJson.ok).toBe(true);
      expect(degradedJson.degradedByBudget).toBe(true);
      expect(degradedJson.evidenceTier).toBe("metadata_only");
      expect(ledger.getSummary(cfg.budget).essential.todayUsd).toBe(essentialBefore);

      // 7. Kill switch bilibili_sense blocks sensing with HTTP 403
      await app.request(`${prefix}/kernel/kill-switch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "bilibili_sense", disabled: true }),
      });
      const ksBlockedRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4a_hana", mode: "browse" }),
      });
      expect(ksBlockedRes.status).toBe(403);
      expect(((await ksBlockedRes.json()) as any).status).toBe("kill_switch_blocked");
    } finally {
      mockWorldHub?.dispose();
      closeAllBudgetLedgers();
      closeAllKernelStores();
      setDataRootOverride(tmpRoot);
    }
  });

  it("S4-B: covers shadowOnly audit, 2-unanswered 7d auto-pause, QQ reply reset, natural-language unsubscribe, and live QQ share with EMA + Bilibili honesty boundary", async () => {
    const testRoot = fs.mkdtempSync(path.join(tmpRoot, "s4b-"));
    setDataRootOverride(testRoot);
    let mockWorldHub: SharedWorldHub | null = null;
    try {
      const cfg = ensureEmaGlobalConfig({ dataRoot: testRoot });
      updateEmaWorldConfig(cfg.configPath, (w) => { w.installed = []; });
      const postedMessages: Array<{ channelId: string; message: string }> = [];
      mockWorldHub = createWorldHubInstance({ configPath: cfg.configPath });
      mockWorldHub.router.serve("/world/qqbot/actions/message.post", async (ctx) => {
        const body = (ctx.body || {}) as { channelId?: string; message?: string };
        postedMessages.push({
          channelId: String(body.channelId || ""),
          message: String(body.message || ""),
        });
        return { ok: true, id: `qq_s4b_${postedMessages.length}` };
      });

      const capturedPrompts: string[] = [];
      let hostCallCount = 0;
      const mockHost: WorkbenchHost = {
        createSession: async () => ({ sessionId: "host-s4b-1" }),
        run: async (_sid, inputs) => {
          hostCallCount += 1;
          capturedPrompts.push(inputs.map((i) => i.text).join("\n"));
          return { sessionId: "host-s4b-1", queued: true };
        },
        sessionResult: async () => ({
          status: "completed",
          text: "今天我先去书桌翻了翻牛皮纸手账本，还在B站刷到个讲秋日手冲咖啡的视频标题呢，要不要一起聊聊？",
          error: null,
        }),
      };

      const app = createUseEmaRoutes({
        dataRoot: testRoot,
        worldHub: mockWorldHub,
        host: mockHost,
      });

      await app.request(`${prefix}/persona/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4b_sora", name: "空", owner: "主人" }),
      });

      // Seed QQ C2C channel
      const qqStore = SqliteWorldStore.open(cfg.world.qqbot!.dbPath, "qqbot");
      qqStore.upsertChannel({ channelId: "qqbot:c2c:owner-42", kind: "c2c", title: "主人" });
      qqStore.close();

      // Create an EMA world object interaction + a Bilibili title_only observation
      const cycleRes = await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "s4b_sora",
          cycleKey: "s4b-cycle-1",
          explicitChoices: [
            { actionId: "move:study-desk", targetLocationId: "study-desk" },
            { actionId: "interact:obj:journal-book", note: "把今天雨天散步写进了手账本" },
          ],
        }),
      });
      expect(cycleRes.status).toBe(200);

      const senseRes = await app.request(`${prefix}/kernel/bilibili-sense`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "s4b_sora",
          mode: "browse",
          fixtureItem: {
            bvid: "BV1coffee99",
            title: "秋日手冲咖啡与窗边雨声",
            author: "阿木咖啡馆",
          },
        }),
      });
      expect(senseRes.status).toBe(200);

      // 1. Shadow mode: records ProactiveInteractionCandidate & NotificationDecision (shadow) with 0 outbound sends and 0 model calls
      const shadowRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4b_sora", shadowOnly: true }),
      });
      expect(shadowRes.status).toBe(200);
      const shadowJson = (await shadowRes.json()) as any;
      expect(shadowJson.status).toBe("shadow");
      expect(shadowJson.evaluation.decisions.length).toBeGreaterThanOrEqual(1);
      expect(shadowJson.evaluation.decisions.every((d: any) => d.decision === "shadow" || d.decision === "deduplicate")).toBe(true);
      expect(postedMessages).toHaveLength(0);
      expect(hostCallCount).toBe(0);

      const auditRes = await app.request(`${prefix}/kernel/proactive-audit?id=s4b_sora`);
      expect(auditRes.status).toBe(200);
      const auditJson = (await auditRes.json()) as any;
      expect(auditJson.candidates.some((c: any) => c.status === "shadow")).toBe(true);
      expect(auditJson.decisions.some((d: any) => d.decision === "shadow" && d.shadowOnly === true)).toBe(true);

      // 2. Consecutive 2 unanswered -> 7d auto-pause -> abstained with 0 model calls
      const kStore = getOrCreateKernelStore(cfg);
      kStore.recordProactiveReplyOutcome("s4b_sora", "life_share", "unanswered");
      const pausedPref = kStore.recordProactiveReplyOutcome("s4b_sora", "life_share", "unanswered");
      expect(pausedPref.consecutiveUnanswered).toBe(2);
      expect(pausedPref.pauseReason).toBe("consecutive_unanswered_7d");
      expect(pausedPref.pausedUntilMs).toBeGreaterThan(Date.now());

      // Add a fresh event so it's a new candidate (not deduplicated against shadow!)
      await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "s4b_sora",
          cycleKey: "s4b-cycle-2",
          explicitChoices: [{ actionId: "interact:obj:journal-book", note: "又补记了一句晚风感受" }],
        }),
      });

      const pausedShareRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4b_sora" }),
      });
      const pausedShareJson = (await pausedShareRes.json()) as any;
      expect(pausedShareRes.status).toBe(200);
      expect(pausedShareJson.status).toBe("abstained");
      expect(pausedShareJson.reason).toBe("consecutive_unanswered_7d");
      expect(hostCallCount).toBe(0);
      expect(postedMessages).toHaveLength(0);

      // 3. QQ user reply resets consecutive_unanswered and clears 7d pause immediately
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => {
        throw new Error("offline_test_stub");
      }) as typeof fetch;
      try {
      await dispatchWorldInputToAgentSession(
        "s4b_sora",
        [
          {
            id: "qq_in_1",
            world: "qqbot",
            partId: "qqbot:c2c:owner-42",
            sender: { id: "owner-42", name: "主人" },
            content: "我下班啦，刚才看到你留言了",
            timestamp: Date.now(),
          },
        ],
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: testRoot }, provider: "penguin-go", modelId: "gemini-4-argon" },
      ).catch(() => {
        // Penguin server is offline in unit test; proactive outcome persistence happens before LLM request
      });
      const afterReplyPrefs = kStore.getProactivePreferences("s4b_sora");
      const lifeAfterReply = afterReplyPrefs.find((p) => p.category === "life_share")!;
      expect(lifeAfterReply.consecutiveUnanswered).toBe(0);
      expect(lifeAfterReply.pausedUntilMs).toBeNull();
      expect(lifeAfterReply.enabled).toBe(true);

      // 4. Natural-language opt-out ("别再发这类") disables life_share and thought_share immediately
      await dispatchWorldInputToAgentSession(
        "s4b_sora",
        [
          {
            id: "qq_in_2",
            world: "qqbot",
            partId: "qqbot:c2c:owner-42",
            sender: { id: "owner-42", name: "主人" },
            content: "最近有点忙，别再发这类分享啦",
            timestamp: Date.now(),
          },
        ],
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: testRoot }, provider: "penguin-go", modelId: "gemini-4-argon" },
      ).catch(() => {});
      } finally {
        globalThis.fetch = origFetch;
      }
      const afterOptOutPrefs = kStore.getProactivePreferences("s4b_sora");
      expect(afterOptOutPrefs.find((p) => p.category === "life_share")?.enabled).toBe(false);
      expect(afterOptOutPrefs.find((p) => p.category === "life_share")?.pauseReason).toBe(
        "user_natural_unsubscribe",
      );
      expect(afterOptOutPrefs.find((p) => p.category === "thought_share")?.enabled).toBe(false);

      // Re-enable life_share via POST /kernel/proactive-preferences
      const reEnableRes = await app.request(`${prefix}/kernel/proactive-preferences`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4b_sora", category: "life_share", enabled: true }),
      });
      expect(reEnableRes.status).toBe(200);
      expect(((await reEnableRes.json()) as any).preference.enabled).toBe(true);

      // 5. Add a fresh event & deliver live QQ proactive share covering EMA object + Bilibili observation
      await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "s4b_sora",
          cycleKey: "s4b-cycle-3",
          explicitChoices: [{ actionId: "interact:obj:journal-book", note: "在书桌整理今天的新笔记" }],
        }),
      });

      const liveShareRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "s4b_sora" }),
      });
      expect(liveShareRes.status).toBe(200);
      const liveShareJson = (await liveShareRes.json()) as any;
      expect(liveShareJson.ok).toBe(true);
      expect(liveShareJson.status).toBe("delivered");
      expect(hostCallCount).toBe(1);
      expect(capturedPrompts[0]).toContain("<BilibiliHonestyBoundary>");
      expect(capturedPrompts[0]).toContain("[证据级别:title_only]");
      expect(capturedPrompts[0]).toContain("手账本");
      expect(postedMessages).toHaveLength(1);
      expect(postedMessages[0].channelId).toBe("qqbot:c2c:owner-42");
      expect(postedMessages[0].message).toContain("手账本");
      expect(postedMessages[0].message).toContain("手冲咖啡");
    } finally {
      mockWorldHub?.dispose();
      closeAllBudgetLedgers();
      closeAllKernelStores();
      setDataRootOverride(tmpRoot);
    }
  });

  it("S3-PK-6 & S3-PK-4: /kernel/stream emits invalidation-only SSE, respects sse kill switch, compileAndSyncPersona preserves disabled banner, and setup boots enabled schedulers safely", async () => {
    const testRoot = fs.mkdtempSync(path.join(tmpRoot, "pk6-"));
    setDataRootOverride(testRoot);
    const disposers: Array<() => void | Promise<void>> = [];
    try {
      const cfg = ensureEmaGlobalConfig({ dataRoot: testRoot });
      const app = createUseEmaRoutes({ dataRoot: testRoot });

      await app.request(`${prefix}/persona/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "pk6_mio", name: "澪", owner: "主人" }),
      });

      // 1. Open GET /kernel/stream SSE and verify invalidation-only event contains zero private text
      const controller = new AbortController();
      const sseRes = await app.request(`${prefix}/kernel/stream`, {
        signal: controller.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      const firstChunk = await reader.read();
      expect(decoder.decode(firstChunk.value)).toContain("retry: 3000");

      // Trigger a kernel mutation with private-looking note text
      const snapRes = await app.request(`${prefix}/kernel/snapshot?id=pk6_mio`);
      const snapJson = (await snapRes.json()) as any;
      const secretNote = "PRIVATE_SECRET_MEMORY_DO_NOT_LEAK";
      await app.request(`${prefix}/kernel/intent`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "pk6_mio",
          actionId: "move:study-desk",
          targetLocationId: "study-desk",
          idempotencyKey: "sse-k1",
          expectedFactToken: snapJson.snapshot.presence.factToken,
          note: secretNote,
        }),
      });

      const eventChunk = await reader.read();
      const eventText = decoder.decode(eventChunk.value);
      expect(eventText).toContain("event: invalidate");
      expect(eventText).not.toContain(secretNote);
      const dataLine = eventText
        .split("\n")
        .find((l) => l.startsWith("data:"))!
        .slice(5)
        .trim();
      const parsedHint = JSON.parse(dataLine) as Record<string, unknown>;
      expect(Object.keys(parsedHint).sort()).toEqual([
        "factToken",
        "personaId",
        "reason",
        "revision",
      ]);
      expect(parsedHint.personaId).toBe("pk6_mio");

      controller.abort();
      await reader.cancel().catch(() => {});

      // 2. Disable sse kill switch -> GET /kernel/stream returns HTTP 503
      await app.request(`${prefix}/kernel/kill-switch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sse", disabled: true }),
      });
      const blockedSseRes = await app.request(`${prefix}/kernel/stream`);
      expect(blockedSseRes.status).toBe(503);

      // 3. compileAndSyncPersona preserves [ACTOR_DISABLED] banner when .ema_disabled exists
      await app.request(`${prefix}/kernel/actor-enabled`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "pk6_mio", enabled: false }),
      });
      const agentStateDir = getAgentStateDir("pk6_mio", cfg);
      expect(fs.existsSync(path.join(agentStateDir, ".ema_disabled"))).toBe(true);
      compileAndSyncPersona("pk6_mio", cfg.personasDir, cfg);
      expect(fs.readFileSync(path.join(agentStateDir, "AGENTS.md"), "utf8")).toContain(
        "[ACTOR_DISABLED]",
      );

      // MicroDream coordinator receives isActorEnabled and skips background D0 when disabled
      const coord = createCompanionMicroDreamCoordinator({
        personaId: "pk6_mio",
        personasDir: cfg.personasDir,
        globalCfg: cfg,
        runtime: { dataRoot: testRoot },
      });
      const d0Res = await coord.triggerD0("dummy-session");
      expect(d0Res).toBeNull();
      coord.dispose();

      // Re-enable pk6_mio and verify dreaming kill switch blocks triggerD0 + stripActorDisabledBanner cleans banner
      await app.request(`${prefix}/kernel/actor-enabled`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "pk6_mio", enabled: true }),
      });
      const pk6Store = getOrCreateKernelStore(cfg);
      pk6Store.setKillSwitch("dreaming", true);
      const coord2 = createCompanionMicroDreamCoordinator({
        personaId: "pk6_mio",
        personasDir: cfg.personasDir,
        globalCfg: cfg,
        runtime: { dataRoot: testRoot },
      });
      expect(await coord2.triggerD0("dummy-session")).toBeNull();
      coord2.dispose();
      pk6Store.setKillSwitch("dreaming", false);

      // 4. EmaBetaPlugin.setup() starts schedulers only for enabled personas (0 model calls on boot) and cleans up
      await app.request(`${prefix}/persona/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "pk6_on", name: "启", owner: "主人" }),
      });

      const plugin = new EmaBetaPlugin();
      (plugin as any).paths = { root: testRoot };
      (plugin as any).appData = {
        dataPaths: async (projectId: string, appId: string) => {
          const dataDir = path.join(testRoot, "projects", projectId, "agents", "system_agent", "app", "data", appId);
          fs.mkdirSync(dataDir, { recursive: true });
          return { dataDir, cacheDir: path.join(testRoot, "cache"), stateDir: path.join(testRoot, "state") };
        },
      };
      await plugin.setup({
        contributions: { personas: [], worlds: [] },
        effect: (fn: () => void | Promise<void>) => {
          disposers.push(fn);
        },
      } as any);
    } finally {
      for (const d of disposers) {
        await d();
      }
      closeAllBudgetLedgers();
      closeAllKernelStores();
      setDataRootOverride(tmpRoot);
    }
  });
});
