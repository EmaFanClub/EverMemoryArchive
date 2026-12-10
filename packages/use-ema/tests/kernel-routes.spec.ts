import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createWorldHubInstance,
  SqliteWorldStore,
  ensureEmaGlobalConfig,
  updateEmaWorldConfig,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  EmaBetaPlugin,
  closeAllKernelStores,
  createUseEmaRoutes,
  setDataRootOverride,
  setPersonasDirOverride,
  dispatchWorldInputToAgentSession,
  dispatchWorldIdleWakeupToAgentSession,
  dispatchWorldDeferElapsedToAgentSession,
  deliverProactiveIntentToWorld,
  resolveEmaConfig,
  getOrCreateKernelStore,
  getPersonaChatState,
  type WorkbenchHost,
} from "../src/index.js";
import { getAgentStateDir } from "../src/shared.js";

describe("测试版EMA Kernel Routes (/api/plugins/@local/ema-beta/kernel/*)", () => {
  let tmpRoot = "";

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-beta-kernel-"));
    setDataRootOverride(tmpRoot);
  });

  afterAll(() => {
    closeAllKernelStores();
    setDataRootOverride(null);
    setPersonasDirOverride(null);
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("drives create -> kernel snapshot -> intent -> goals -> proposals -> legacy snapshot import", async () => {
    const app = createUseEmaRoutes({ dataRoot: tmpRoot });
    const prefix = "/api/plugins/@local/ema-beta";

    const createRes = await app.request(`${prefix}/persona/create`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei", name: "小测", owner: "主人" }),
    });
    expect(createRes.status).toBe(200);

    const snapRes = await app.request(`${prefix}/kernel/snapshot?id=beta_rei`);
    expect(snapRes.status).toBe(200);
    const snapJson = (await snapRes.json()) as any;
    expect(snapJson.snapshot.presence.currentLocationId).toBe("home-living-room");
    const factToken = snapJson.snapshot.presence.factToken;

    const goalRes = await app.request(`${prefix}/kernel/goals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei", title: "在书桌读完一本书", targetCount: 2 }),
    });
    const goalJson = (await goalRes.json()) as any;
    expect(goalRes.status).toBe(200);
    const goalId = goalJson.goal.goalId;

    const intentRes = await app.request(`${prefix}/kernel/intent`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "beta_rei",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        goalId,
        idempotencyKey: "k-1",
        expectedFactToken: factToken,
        forgedOutcome: "hacked",
      }),
    });
    const intentJson = (await intentRes.json()) as any;
    expect(intentRes.status).toBe(200);
    expect(intentJson.receipt.accepted).toBe(true);
    expect(intentJson.receipt.forgedAttemptIgnored).toBe(true);
    expect(intentJson.snapshot.presence.currentLocationId).toBe("study-desk");
    expect(intentJson.snapshot.goals[0].progressCount).toBe(1);
    expect(intentJson.snapshot.episodes.length).toBe(1);

    // Proposal lifecycle
    const propRes = await app.request(`${prefix}/kernel/proposals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "beta_rei",
        title: "读一段短篇",
        suggestedActionId: "action:read_book",
      }),
    });
    const propJson = (await propRes.json()) as any;
    const acceptRes = await app.request(`${prefix}/kernel/proposals/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "beta_rei",
        proposalId: propJson.proposal.proposalId,
        decision: "accept",
      }),
    });
    const acceptJson = (await acceptRes.json()) as any;
    expect(acceptRes.status).toBe(200);
    expect(acceptJson.proposal.status).toBe("accepted");
    expect(acceptJson.receipt.accepted).toBe(true);

    // Disable actor -> fail closed + .ema_disabled lock marker + AGENTS.md banner
    const cfg = resolveEmaConfig({ dataRoot: tmpRoot });
    const agentStateDir = getAgentStateDir("beta_rei", cfg);
    const disRes = await app.request(`${prefix}/kernel/actor-enabled`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei", enabled: false }),
    });
    const disJson = (await disRes.json()) as any;
    expect(disJson.presence.enabled).toBe(false);
    expect(fs.existsSync(path.join(agentStateDir, ".ema_disabled"))).toBe(true);
    expect(fs.readFileSync(path.join(agentStateDir, "AGENTS.md"), "utf8")).toContain(
      "[ACTOR_DISABLED]",
    );

    // S3-PK-4: POST /persona/train (compileAndSyncPersona) must preserve [ACTOR_DISABLED] banner while .ema_disabled exists
    const trainDisabledRes = await app.request(`${prefix}/persona/train`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei" }),
    });
    expect(trainDisabledRes.status).toBe(200);
    expect(fs.readFileSync(path.join(agentStateDir, "AGENTS.md"), "utf8")).toContain(
      "[ACTOR_DISABLED]",
    );

    const blockedRes = await app.request(`${prefix}/kernel/intent`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "beta_rei",
        actionId: "action:read_book",
        idempotencyKey: "k-blocked",
        expectedFactToken: disJson.presence.factToken,
      }),
    });
    expect(blockedRes.status).toBe(409);

    // Safe read-only snapshot import preserves disabled actor state
    const snapFile = path.join(tmpRoot, "sample-mongo.ejson");
    fs.writeFileSync(
      snapFile,
      JSON.stringify({
        collections: {
          actors: [{ id: 1, canonicalName: "atori", enabled: false }],
          conversation_messages: [{ actorId: 1, kind: "user", contents: [{ type: "text", text: "早安" }], time: 1000 }],
          short_term_memories: [{ actorId: 1, summary: "记住了客厅灯光" }],
          long_term_memories: [],
        },
      }),
    );
    const impRes = await app.request(`${prefix}/kernel/import-legacy-apply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snapshotPath: snapFile, actorId: 1, targetPersonaId: "beta_atori" }),
    });
    const impJson = (await impRes.json()) as any;
    expect(impRes.status).toBe(200);
    expect(impJson.presence.enabled).toBe(false);
    expect(impJson.importedMessages).toBe(1);

    await expect(
      dispatchWorldInputToAgentSession(
        "beta_rei",
        [{ id: "m1", world: "qqbot", partId: "qqbot:c2c:1", sender: { id: "u1", name: "u" }, content: "hi", timestamp: Date.now() }],
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      ),
    ).rejects.toThrow(/ACTOR_DISABLED_FAIL_CLOSED/);

    await expect(
      dispatchWorldDeferElapsedToAgentSession(
        "beta_rei",
        { world: "qqbot", channelId: "qqbot:c2c:1", waitedSeconds: 5 },
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      ),
    ).rejects.toThrow(/ACTOR_DISABLED_FAIL_CLOSED/);

    await expect(
      dispatchWorldIdleWakeupToAgentSession(
        "beta_rei",
        { targetWorld: "qqbot", channelId: "qqbot:c2c:1", scope: "qqbot:c2c:1", openLoopCount: 0, memoryExcerpts: [], triggers: [] } as any,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot } },
      ),
    ).rejects.toThrow(/ACTOR_DISABLED_FAIL_CLOSED/);

    // Must fail closed EVEN when globalCfg parameter is omitted!
    const proactiveOutNoCfg = await deliverProactiveIntentToWorld(
      "beta_rei",
      { id: "p1", world: "qqbot", channelId: "qqbot:c2c:1", scope: "qqbot:c2c:1", message: "hello", kind: "proactive_message" } as any,
      {} as any,
      cfg.personasDir,
    );
    expect(proactiveOutNoCfg).toEqual({ status: "abstained", reason: "actor_disabled" });

    // Re-enable beta_rei -> removes .ema_disabled and [ACTOR_DISABLED] banner
    await app.request(`${prefix}/kernel/actor-enabled`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei", enabled: true }),
    });
    expect(fs.existsSync(path.join(agentStateDir, ".ema_disabled"))).toBe(false);
    expect(fs.readFileSync(path.join(agentStateDir, "AGENTS.md"), "utf8")).not.toContain(
      "[ACTOR_DISABLED]",
    );

    const kStore = getOrCreateKernelStore(cfg);
    const lease = kStore.tryAcquireExecution("world-idle:beta_rei:qqbot:qqbot:c2c:1:wk-1", 1, 30_000);
    expect(lease.admitted).toBe(true);
    expect(kStore.settleExecution(lease.tokenId!, "delivery_unknown")).toBe(true);
    await expect(
      dispatchWorldIdleWakeupToAgentSession(
        "beta_rei",
        { targetWorld: "qqbot", targetChannelId: "qqbot:c2c:1", wakeupKey: "wk-1", openLoopCount: 0, memoryExcerpts: [], triggers: [] } as any,
        cfg.personasDir,
        { globalCfg: cfg, runtime: { dataRoot: tmpRoot }, provider: "penguin-go", modelId: "gemini-4-argon" },
      ),
    ).rejects.toThrow(/EXECUTION_GUARD_BLOCKED: QUARANTINED_DELIVERY_UNKNOWN/);
  });

  it("supports POST /kernel/autonomous-cycle (multi-step move -> interact, rest, invalid JSON fail-closed) and POST /kernel/proactive-share", async () => {
    const cycleRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-beta-auto-"));
    setDataRootOverride(cycleRoot);
    let mockWorldHub: SharedWorldHub | null = null;
    try {
      const cfg = ensureEmaGlobalConfig({ dataRoot: cycleRoot });

      // Real WorldHub instance with mock qqbot message.post route
      const postedMessages: Array<{ channelId: string; message: string }> = [];
      mockWorldHub = createWorldHubInstance({ configPath: cfg.configPath });
      mockWorldHub.router.serve("/world/qqbot/actions/message.post", async (ctx) => {
        const body = (ctx.body || {}) as { channelId?: string; message?: string };
        postedMessages.push({
          channelId: String(body.channelId || ""),
          message: String(body.message || ""),
        });
        return { ok: true, id: `qq_msg_${postedMessages.length}` };
      });

      let hostCallCount = 0;
      let nextHostOutput = "not valid json";
      const mockHost: WorkbenchHost = {
        createSession: async () => ({ sessionId: "host-sess-1" }),
        run: async () => {
          hostCallCount += 1;
          return { sessionId: "host-sess-1", queued: true };
        },
        sessionResult: async () => ({
          status: "completed",
          text: nextHostOutput,
          error: null,
        }),
      };

      const app = createUseEmaRoutes({
        dataRoot: cycleRoot,
        worldHub: mockWorldHub,
        host: mockHost,
      });
      const prefix = "/api/plugins/@local/ema-beta";

      await app.request(`${prefix}/persona/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina", name: "日奈", owner: "主人" }),
      });

      // 1. 0 today events -> proactive-share returns no_candidate with 0 model calls
      const shareEmptyRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina" }),
      });
      expect(shareEmptyRes.status).toBe(200);
      const shareEmptyJson = (await shareEmptyRes.json()) as any;
      expect(shareEmptyJson.status).toBe("no_candidate");
      expect(shareEmptyJson.reason).toBe("no_committed_events_today");
      expect(hostCallCount).toBe(0);

      // 2. Invalid model JSON -> fails closed (invalid_model_choice, authorityDelta: 0)
      nextHostOutput = "我随便走去私密储藏室吧";
      const badCycleRes = await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina", cycleKey: "bad-json-1" }),
      });
      expect(badCycleRes.status).toBe(409);
      const badCycleJson = (await badCycleRes.json()) as any;
      expect(badCycleJson.reasonCode).toBe("invalid_model_choice");
      expect(badCycleJson.authorityDelta).toBe(0);
      expect(hostCallCount).toBe(1);

      // 3. Multi-step explicitChoices: move:study-desk -> interact:obj:journal-book
      const cycleRes = await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "auto_hina",
          cycleKey: "step-seq-1",
          explicitChoices: [
            { actionId: "move:study-desk", targetLocationId: "study-desk" },
            { actionId: "interact:obj:journal-book", note: "写下今天散步后记" },
          ],
        }),
      });
      expect(cycleRes.status).toBe(200);
      const cycleJson = (await cycleRes.json()) as any;
      expect(cycleJson.ok).toBe(true);
      expect(cycleJson.choicesApplied).toBe(2);
      expect(cycleJson.authorityDelta).toBe(2);
      expect(cycleJson.snapshot.presence.currentLocationId).toBe("study-desk");
      const journalObj = cycleJson.snapshot.objects.find(
        (o: any) => o.objectId === "obj:journal-book",
      );
      expect(journalObj.stateText).toBe("写下今天散步后记");
      expect(journalObj.interactionCount).toBe(1);
      expect(cycleJson.snapshot.recentEvents.length).toBeGreaterThanOrEqual(2);
      expect(cycleJson.snapshot.episodes.length).toBeGreaterThanOrEqual(2);

      // 4. rest / no_action creates zero substitute activity
      const beforeActivities = cycleJson.snapshot.recentActivities.length;
      const restRes = await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "auto_hina",
          cycleKey: "rest-1",
          explicitChoices: [{ actionId: "action:rest" }],
        }),
      });
      expect(restRes.status).toBe(200);
      const restJson = (await restRes.json()) as any;
      expect(restJson.ok).toBe(true);
      expect(restJson.snapshot.recentActivities.length).toBe(beforeActivities);

      // 5. Committed events exist, no qqbot c2c channel yet -> no_channel (0 model calls)
      const callsBeforeNoChannel = hostCallCount;
      const noChannelRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina" }),
      });
      expect(noChannelRes.status).toBe(200);
      const noChannelJson = (await noChannelRes.json()) as any;
      expect(noChannelJson.status).toBe("no_channel");
      expect(noChannelJson.reason).toBe("NO_QQBOT_C2C_CHANNEL");
      expect(hostCallCount).toBe(callsBeforeNoChannel);

      // 6. Seed qqbot:c2c channel in qqbot-world.sqlite -> proactive-share delivers via worldHub & records to chat-session.json
      const qqStore = SqliteWorldStore.open(cfg.world.qqbot!.dbPath, "qqbot");
      qqStore.upsertChannel({ channelId: "qqbot:c2c:owner-99", kind: "c2c", title: "主人" });
      qqStore.close();

      nextHostOutput = "刚才去了书房，翻开牛皮纸手账本记下了一点散步后的念头呀。";
      const shareRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina" }),
      });
      expect(shareRes.status).toBe(200);
      const shareJson = (await shareRes.json()) as any;
      expect(shareJson.ok).toBe(true);
      expect(shareJson.status).toBe("delivered");
      expect(shareJson.channelId).toBe("qqbot:c2c:owner-99");
      expect(shareJson.delivery.adapterMessageId).toBe("qq_msg_1");
      expect(postedMessages).toHaveLength(1);
      expect(postedMessages[0].channelId).toBe("qqbot:c2c:owner-99");
      expect(postedMessages[0].message).toContain("牛皮纸手账本");

      const chat = getPersonaChatState("auto_hina", cfg.personasDir);
      expect(
        chat.messages.some(
          (m) => m.world === "qqbot" && m.channel === "qqbot:c2c:owner-99" && m.text.includes("手账本"),
        ),
      ).toBe(true);

      // Duplicate proactive-share on same event set is blocked by ExecutionGuard (0 extra deliveries/calls)
      const callsAfterShare = hostCallCount;
      const dupShareRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina" }),
      });
      expect(dupShareRes.status).toBe(200);
      const dupShareJson = (await dupShareRes.json()) as any;
      expect(dupShareJson.status).toBe("abstained");
      expect(dupShareJson.reason).toContain("execution_guard_blocked:");
      expect(postedMessages).toHaveLength(1);
      expect(hostCallCount).toBe(callsAfterShare);

      // 7. Disabled actor fails closed on autonomous-cycle and proactive-share (0 model calls)
      await app.request(`${prefix}/kernel/actor-enabled`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina", enabled: false }),
      });
      const disabledCycleRes = await app.request(`${prefix}/kernel/autonomous-cycle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina", cycleKey: "disabled-1" }),
      });
      expect(disabledCycleRes.status).toBe(409);
      const disabledShareRes = await app.request(`${prefix}/kernel/proactive-share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "auto_hina" }),
      });
      expect(disabledShareRes.status).toBe(409);
      expect(hostCallCount).toBe(callsAfterShare);
    } finally {
      mockWorldHub?.dispose();
      closeAllKernelStores();
      setDataRootOverride(tmpRoot);
      fs.rmSync(cycleRoot, { recursive: true, force: true });
    }
  });

  it("natively mounts qqbot when world.installed includes qqbot and blocks /world/dream/trigger when actor disabled", async () => {
    const plugRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ema-beta-qqmount-"));
    setDataRootOverride(plugRoot);
    const disposers: Array<() => void | Promise<void>> = [];

    try {
      const preCfg = ensureEmaGlobalConfig({ dataRoot: plugRoot });
      updateEmaWorldConfig(preCfg.configPath, (world) => {
        world.installed = ["qqbot"];
        world.qqbot = {
          ...(typeof world.qqbot === "object" && world.qqbot ? (world.qqbot as Record<string, unknown>) : {}),
          db_path: preCfg.world.qqbot!.dbPath,
          app_id: "102000999",
          transport: "passive",
          sandbox: true,
        };
      });

      const plugin = new EmaBetaPlugin();
      (plugin as any).paths = { root: plugRoot };
      (plugin as any).appData = {
        dataPaths: async (projectId: string, appId: string) => {
          const dataDir = path.join(
            plugRoot,
            "projects",
            projectId,
            "agents",
            "system_agent",
            "app",
            "data",
            appId,
          );
          fs.mkdirSync(dataDir, { recursive: true });
          return {
            dataDir,
            cacheDir: path.join(plugRoot, "cache"),
            stateDir: path.join(plugRoot, "state"),
          };
        },
      };

      await plugin.setup({
        contributions: { personas: [], worlds: [] },
        effect: (fn: () => void | Promise<void>) => {
          disposers.push(fn);
        },
      } as any);

      expect((plugin as any).mountedWorlds.has("qqbot")).toBe(true);
      const mountedRoutes = plugin.worldHub.router.listRoutes().map((r) => r.prefix);
      expect(mountedRoutes).toContain("/world/qqbot/actions/message.post");

      // handleUpgrade should delegate for both /world/ema-beta/qqbot/observer/ws and /world/qqbot/observer/ws
      let upgradeCalls = 0;
      const qqInst = (plugin as any).mountedWorlds.get("qqbot");
      qqInst.handleObserverWsUpgrade = () => {
        upgradeCalls += 1;
        return true;
      };
      expect(plugin.handleUpgrade({ url: "/world/ema-beta/qqbot/observer/ws" }, {}, Buffer.alloc(0))).toBe(true);
      expect(plugin.handleUpgrade({ url: "/world/qqbot/observer/ws" }, {}, Buffer.alloc(0))).toBe(true);
      expect(plugin.handleUpgrade({ url: "/world/other/ws" }, {}, Buffer.alloc(0))).toBe(false);
      expect(upgradeCalls).toBe(2);

      // Disabled actor -> /world/dream/trigger returns 409 ACTOR_DISABLED_FAIL_CLOSED
      const createRes = await plugin.routes.request("/api/plugins/@local/ema-beta/persona/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "dream_off", name: "休眠", owner: "主人" }),
      });
      expect(createRes.status).toBe(200);

      await plugin.routes.request("/api/plugins/@local/ema-beta/kernel/actor-enabled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "dream_off", enabled: false }),
      });

      const dreamRes = await plugin.worldHub.router.app.fetch(
        new Request("http://localhost/world/dream/trigger", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ personaId: "dream_off", mode: "d1" }),
        }),
      );
      expect(dreamRes.status).toBe(409);
      const dreamJson = (await dreamRes.json()) as any;
      expect(dreamJson.error).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      for (const d of disposers) {
        await d();
      }
      closeAllKernelStores();
      setDataRootOverride(tmpRoot);
      fs.rmSync(plugRoot, { recursive: true, force: true });
    }
  });
});
