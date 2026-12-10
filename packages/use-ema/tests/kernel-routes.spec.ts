import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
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
} from "../src/index.js";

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

    // Disable actor -> fail closed
    const disRes = await app.request(`${prefix}/kernel/actor-enabled`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei", enabled: false }),
    });
    const disJson = (await disRes.json()) as any;
    expect(disJson.presence.enabled).toBe(false);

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

    const cfg = resolveEmaConfig({ dataRoot: tmpRoot });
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

    const proactiveOut = await deliverProactiveIntentToWorld(
      "beta_rei",
      { id: "p1", world: "qqbot", channelId: "qqbot:c2c:1", scope: "qqbot:c2c:1", message: "hello", kind: "check_in" } as any,
      {} as any,
      cfg.personasDir,
      cfg,
    );
    expect(proactiveOut).toEqual({ status: "abstained", reason: "actor_disabled" });

    // Re-enable beta_rei and verify ExecutionGuard blocks quarantined delivery_unknown keys before any provider call
    await app.request(`${prefix}/kernel/actor-enabled`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "beta_rei", enabled: true }),
    });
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
});
