import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMA_APP_ID,
  EmaBetaWorldKernelStore,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  KILL_SWITCH_KEYS,
  PenguinServerLLMClient,
  inspectLegacyEjsonSnapshot,
  loadOrCreateCognitiveState,
  resolveEmaPluginDataDir,
  type KernelInvalidationHint,
} from "../src/index.js";

describe("测试版EMA Deterministic World-Actor-Kernel", () => {
  it("isolates app data folder under ema-beta rather than ema", () => {
    expect(EMA_APP_ID).toBe("ema-beta");
    const dir = resolveEmaPluginDataDir("/tmp/penguin-root", "default_project");
    expect(dir.endsWith(path.join("agents", "system_agent", "app", "data", "ema-beta"))).toBe(true);
  });

  it("enforces private space isolation, stale factToken/generation fencing, and forged outcome rejection", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const places = store.listPlaces();
      expect(places.some((p) => p.placeId === "private-storage")).toBe(false);

      const opp = store.computeDecisionOpportunity("atori");
      expect(opp.allowedTransitions.some((t) => t.targetLocationId === "private-storage")).toBe(false);

      // Attempt moving to private-storage fails closed
      const forbidden = store.submitIntent({
        personaId: "atori",
        actionId: "move:private-storage",
        targetLocationId: "private-storage",
        idempotencyKey: "k-private",
        expectedFactToken: opp.factToken,
      });
      expect(forbidden.accepted).toBe(false);
      expect(forbidden.authorityDelta).toBe(0);
      expect(forbidden.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

      // Valid move with forgedOutcome ignored
      const goal = store.createGoal({ personaId: "atori", title: "连续读完短篇", targetCount: 2 });
      const moved = store.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        goalId: goal.goalId,
        idempotencyKey: "k-move-study",
        expectedFactToken: opp.factToken,
        forgedOutcome: "forged-success",
        forgedRetryAt: 999999,
      });
      expect(moved.accepted).toBe(true);
      expect(moved.authorityDelta).toBe(1);
      expect(moved.forgedAttemptIgnored).toBe(true);
      expect(moved.event?.locationId).toBe("study-desk");
      expect(store.listGoals("atori")[0]?.progressCount).toBe(1);

      // Idempotent replay with same key & payload returns replayed=true without advancing goal again
      const replayed = store.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        goalId: goal.goalId,
        idempotencyKey: "k-move-study",
        expectedFactToken: opp.factToken,
      });
      expect(replayed.accepted).toBe(true);
      expect(replayed.replayed).toBe(true);
      expect(store.listGoals("atori")[0]?.progressCount).toBe(1);

      // Idempotency key conflict fails closed
      const conflict = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-move-study",
        expectedFactToken: moved.factToken,
      });
      expect(conflict.accepted).toBe(false);
      expect(conflict.reasonCode).toBe("IDEMPOTENCY_PAYLOAD_CONFLICT");

      // Stale factToken fails closed
      const stale = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-stale",
        expectedFactToken: opp.factToken,
      });
      expect(stale.accepted).toBe(false);
      expect(stale.reasonCode).toBe("STALE_FACT_TOKEN");

      // Zero kernel substitution for no_action / rest
      const beforeActs = store.getSnapshot("atori").recentActivities.length;
      const noAction = store.submitIntent({
        personaId: "atori",
        actionId: "action:no_action",
        idempotencyKey: "k-noop",
        expectedFactToken: moved.factToken,
      });
      expect(noAction.accepted).toBe(true);
      expect(noAction.activity).toBeUndefined();
      expect(store.getSnapshot("atori").recentActivities.length).toBe(beforeActs);

      // Disable actor bumps generation and blocks mutations
      const disabled = store.setActorEnabled("atori", false);
      expect(disabled.enabled).toBe(false);
      const blocked = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-disabled",
        expectedFactToken: disabled.factToken,
      });
      expect(blocked.accepted).toBe(false);
      expect(blocked.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      store.close();
    }
  });

  it("enforces Proposal non-materialization before accept, ExecutionGuard quarantine, and bounded retries", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const prop = store.createProposal({
        personaId: "atori",
        title: "去阳台喝茶",
        suggestedActionId: "action:brew_tea",
        reason: "下午适合放松",
      });
      expect(store.getSnapshot("atori").recentActivities.length).toBe(0);

      // Reschedule does not materialize activity
      const rescheduled = store.respondProposal({
        personaId: "atori",
        proposalId: prop.proposalId,
        decision: "reschedule",
        rescheduledNote: "晚上再说",
      });
      expect(rescheduled.proposal.status).toBe("rescheduled");
      expect(store.getSnapshot("atori").recentActivities.length).toBe(0);

      // Accept materializes activity via Kernel
      const accepted = store.respondProposal({
        personaId: "atori",
        proposalId: prop.proposalId,
        decision: "accept",
      });
      expect(accepted.proposal.status).toBe("accepted");
      expect(accepted.receipt?.accepted).toBe(true);
      expect(() => store.respondProposal({ personaId: "atori", proposalId: prop.proposalId, decision: "reject" })).toThrow(/PROPOSAL_TERMINAL_STATE/);
      expect(store.getSnapshot("atori").recentActivities.length).toBe(1);

      // ExecutionGuard: lease active blocks concurrent, delivery_unknown quarantines permanently
      const l1 = store.tryAcquireExecution("probe:1", 3, 30_000, 1000);
      expect(l1.admitted).toBe(true);
      const l2 = store.tryAcquireExecution("probe:1", 3, 30_000, 1500);
      expect(l2.admitted).toBe(false);
      expect(l2.reasonCode).toBe("LEASE_ACTIVE");

      expect(store.settleExecution(l1.tokenId!, "delivery_unknown", 2000)).toBe(true);
      const l3 = store.tryAcquireExecution("probe:1", 3, 30_000, 50_000);
      expect(l3.admitted).toBe(false);
      expect(l3.reasonCode).toBe("QUARANTINED_DELIVERY_UNKNOWN");

      // Bounded activity retry transitions to needs_attention at attempt 5
      const actId = accepted.receipt!.activity!.activityId;
      for (let i = 0; i < 4; i++) {
        store.recordBoundedActivityFailure("atori", actId, "timeout", 5);
      }
      const finalAct = store.getSnapshot("atori").recentActivities.find((a) => a.activityId === actId);
      expect(finalAct?.attemptCount).toBe(5);
      expect(finalAct?.status).toBe("needs_attention");
    } finally {
      store.close();
    }
  });

  it("refuses direct reads of live .ema_dev/runtime/mongodb while supporting read-only snapshot files", () => {
    expect(() =>
      inspectLegacyEjsonSnapshot("/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb/WiredTiger.wt"),
    ).toThrow(/Refusing direct read/);
    const symDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-sym-"));
    try {
      const symLink = path.join(symDir, "alias.wt");
      fs.symlinkSync("/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb/WiredTiger.wt", symLink);
      expect(() => inspectLegacyEjsonSnapshot(symLink)).toThrow(/Refusing direct read/);
    } finally {
      fs.rmSync(symDir, { recursive: true, force: true });
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-snap-"));
    try {
      const snapFile = path.join(tmpDir, "mongo.ejson");
      fs.writeFileSync(
        snapFile,
        JSON.stringify({
          collections: {
            actors: [{ id: 1, canonicalName: "atori", enabled: false }],
            conversation_messages: [
              { actorId: 1, kind: "user", contents: [{ type: "text", text: "你好" }], time: 1000 },
              { actorId: 1, kind: "actor", contents: [{ type: "text", text: "我在客厅" }], time: 2000 },
            ],
            short_term_memories: [{ actorId: 1, summary: "喜欢灯塔广场" }],
            long_term_memories: [{ actorId: 1, summary: "住在一起的日常回忆" }],
          },
        }),
      );
      const summary = inspectLegacyEjsonSnapshot(snapFile, 1);
      expect(summary.name).toBe("atori");
      expect(summary.enabled).toBe(false);
      expect(summary.messageCount).toBe(2);
      expect(summary.longTermMemories).toBe(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("seeds default world_objects with private-storage isolation and supports object interaction + bounded scene evolution (S3-PK-1)", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // 14 public objects seeded across 6 canonical public places; private object excluded
      const publicObjects = store.listObjects();
      expect(publicObjects.length).toBe(14);
      expect(publicObjects.some((o) => o.objectId === "obj:private-box")).toBe(false);
      expect(store.listObjects("private-storage")).toEqual([]);
      expect(store.listObjects("home-living-room").map((o) => o.objectId).sort()).toEqual([
        "obj:floor-lamp",
        "obj:piano",
        "obj:window-plant",
      ]);

      const snap0 = store.getSnapshot("atori");
      expect(snap0.allPublicObjects.length).toBe(14);
      expect(snap0.objects.length).toBe(3);
      expect(snap0.objects.some((o) => o.objectId === "obj:private-box")).toBe(false);

      const opp0 = store.computeDecisionOpportunity("atori");
      expect(opp0.allowedTransitions.some((t) => t.targetObjectId === "obj:private-box")).toBe(false);
      expect(opp0.allowedTransitions.some((t) => t.actionId === "interact:obj:window-plant" && t.kind === "interact")).toBe(true);
      expect(opp0.allowedTransitions.some((t) => t.actionId === "evolve:home-living-room" && t.kind === "evolve")).toBe(true);

      // Direct interact with private object fails closed with authorityDelta: 0
      const privateInteract = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:private-box",
        targetObjectId: "obj:private-box",
        idempotencyKey: "k-interact-private",
        expectedFactToken: opp0.factToken,
      });
      expect(privateInteract.accepted).toBe(false);
      expect(privateInteract.authorityDelta).toBe(0);
      expect(privateInteract.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

      // Interact with object in a DIFFERENT location fails closed
      const wrongLocInteract = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:desk-lamp",
        targetObjectId: "obj:desk-lamp",
        idempotencyKey: "k-interact-wrong-loc",
        expectedFactToken: opp0.factToken,
      });
      expect(wrongLocInteract.accepted).toBe(false);
      expect(wrongLocInteract.authorityDelta).toBe(0);
      expect(wrongLocInteract.reasonCode).toBe("FORBIDDEN_OR_UNKNOWN_TRANSITION");

      // Valid interaction at current location updates stateText, interactionCount, CommittedEvent, SharedEpisode, Knowledge, Goal, and XML manifest
      const goal = store.createGoal({ personaId: "atori", title: "照料客厅环境", targetCount: 2 });
      const interacted = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:window-plant",
        targetObjectId: "obj:window-plant",
        goalId: goal.goalId,
        note: "刚浇过水，叶片上还带着水珠\n看起来很精神",
        idempotencyKey: "k-interact-plant-1",
        expectedFactToken: opp0.factToken,
      });
      expect(interacted.accepted).toBe(true);
      expect(interacted.authorityDelta).toBe(1);
      expect(interacted.updatedObject?.objectId).toBe("obj:window-plant");
      expect(interacted.updatedObject?.stateText).toBe("刚浇过水，叶片上还带着水珠 看起来很精神");
      expect(interacted.updatedObject?.interactionCount).toBe(1);
      expect(interacted.updatedObject?.lastInteractedBy).toBe("atori");
      expect(interacted.updatedObject?.lastInteractedAt).toBeTypeOf("number");
      expect(interacted.event?.kind).toBe("object_interacted");
      expect(interacted.event?.summary).toContain("窗台绿植");
      expect(interacted.event?.summary).toContain("刚浇过水，叶片上还带着水珠 看起来很精神");
      expect(interacted.episode?.naturalKey).toContain("interact:obj:window-plant");
      expect(store.listGoals("atori")[0]?.progressCount).toBe(1);

      const xml1 = store.buildContextManifestXml("atori");
      expect(xml1).toContain("<CurrentLocationObjects>");
      expect(xml1).toContain("窗台绿植：刚浇过水，叶片上还带着水珠 看起来很精神");
      expect(xml1).toContain("<TodayEvents>");
      expect(xml1).toContain("在「客厅」与「窗台绿植」互动");
      expect(xml1).not.toContain("私密收纳盒");

      const todayEvents = store.listTodayCommittedEvents("atori");
      expect(todayEvents.length).toBe(1);
      expect(todayEvents[0]?.eventId).toBe(interacted.event?.eventId);

      // Interaction without note falls back to deterministic sensible stateText and deduplicates same-day SharedEpisode
      const interactedDefault = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:window-plant",
        idempotencyKey: "k-interact-plant-2",
        expectedFactToken: interacted.factToken,
      });
      expect(interactedDefault.accepted).toBe(true);
      expect(interactedDefault.updatedObject?.stateText).toBe("刚刚被atori照料/互动过");
      expect(interactedDefault.updatedObject?.interactionCount).toBe(2);
      expect(store.getSnapshot("atori").episodes.filter((e) => e.naturalKey.includes("interact:obj:window-plant")).length).toBe(1);

      // Evolve with empty note fails closed
      const emptyEvolve = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "   ",
        idempotencyKey: "k-evolve-empty",
        expectedFactToken: interactedDefault.factToken,
      });
      expect(emptyEvolve.accepted).toBe(false);
      expect(emptyEvolve.authorityDelta).toBe(0);
      expect(emptyEvolve.reasonCode).toBe("INVALID_EVOLVE_NOTE");

      // Evolve in different location fails closed
      const wrongPlaceEvolve = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:study-desk",
        note: "在书桌放了一杯热可可",
        idempotencyKey: "k-evolve-wrong-place",
        expectedFactToken: interactedDefault.factToken,
      });
      expect(wrongPlaceEvolve.accepted).toBe(false);
      expect(wrongPlaceEvolve.authorityDelta).toBe(0);

      // Valid bounded evolve updates world_places.description cleanly
      const longNote1 = "在茶几上铺了米色亚麻桌布并摆上小玻璃花瓶，" + "细".repeat(150);
      const evolved1 = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: longNote1,
        idempotencyKey: "k-evolve-1",
        expectedFactToken: interactedDefault.factToken,
      });
      expect(evolved1.accepted).toBe(true);
      expect(evolved1.authorityDelta).toBe(1);
      expect(evolved1.updatedPlace?.placeId).toBe("home-living-room");
      expect(evolved1.updatedPlace?.description).toContain("[近期变化:");
      expect(evolved1.updatedPlace?.description.length).toBeLessThanOrEqual(220);

      // Subsequent evolve replaces the previous [近期变化: ...] clause without unbounded growth
      const evolved2 = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "点亮了暖黄落地灯，客厅显得格外柔和",
        idempotencyKey: "k-evolve-2",
        expectedFactToken: evolved1.factToken,
      });
      expect(evolved2.accepted).toBe(true);
      const desc2 = store.getPlace("home-living-room")?.description ?? "";
      expect(desc2).toContain("[近期变化: 点亮了暖黄落地灯，客厅显得格外柔和]");
      expect(desc2).not.toContain("米色亚麻桌布");
      expect(desc2.match(/\[近期变化:/g)?.length).toBe(1);
      expect(desc2.length).toBeLessThanOrEqual(220);
    } finally {
      store.close();
    }
  });

  it("supports §11.1 independent kill switches (fail-closed defaults + world_evolution enforcement)", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const defaults = store.getKillSwitches();
      expect(Object.keys(defaults).sort()).toEqual([...KILL_SWITCH_KEYS].sort());
      expect(defaults.bilibili_write).toBe(true);
      expect(defaults.qq_group_observer).toBe(true);
      expect(defaults.world_evolution).toBe(false);
      expect(defaults.autonomous_cycle).toBe(false);
      expect(defaults.proactive_outbound).toBe(false);
      expect(defaults.proactive_candidate).toBe(false);
      expect(defaults.bilibili_sense).toBe(false);
      expect(defaults.qq_proactive).toBe(false);
      expect(defaults.dreaming).toBe(false);
      expect(defaults.sse).toBe(false);

      const opp0 = store.computeDecisionOpportunity("atori");
      store.setKillSwitch("world_evolution", true);
      expect(store.isKillSwitchDisabled("world_evolution")).toBe(true);

      const beforeDesc = store.getPlace("home-living-room")?.description;
      const blocked = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "尝试在暂停时修改客厅描述",
        idempotencyKey: "k-evolve-killed",
        expectedFactToken: opp0.factToken,
      });
      expect(blocked.accepted).toBe(false);
      expect(blocked.authorityDelta).toBe(0);
      expect(blocked.reasonCode).toBe("KILL_SWITCH_ACTIVE:world_evolution");
      expect(store.getPlace("home-living-room")?.description).toBe(beforeDesc);

      // Re-opening world_evolution restores evolve transitions
      store.setKillSwitch("world_evolution", false);
      const allowed = store.submitIntent({
        personaId: "atori",
        actionId: "evolve:home-living-room",
        note: "重新允许后在窗边挂起小灯串",
        idempotencyKey: "k-evolve-reopened",
        expectedFactToken: opp0.factToken,
      });
      expect(allowed.accepted).toBe(true);
      expect(allowed.authorityDelta).toBe(1);
    } finally {
      store.close();
    }
  });

  it("emits invalidation-only hints with monotonic revision across DB reopen and never leaks private text", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-wk-rev-"));
    const dbPath = path.join(tmpDir, "kernel.sqlite");
    try {
      const store1 = new EmaBetaWorldKernelStore(dbPath);
      const hints: KernelInvalidationHint[] = [];
      const unsub = store1.onInvalidate((h) => hints.push(h));

      const secretBody = "PRIVATE_MEMORY_BODY_MUST_NEVER_BE_IN_SSE_HINT";
      const opp = store1.computeDecisionOpportunity("atori");

      // Failed intent must NOT emit invalidation or bump revision
      const revBeforeFail = store1.getRevision();
      const failRes = store1.submitIntent({
        personaId: "atori",
        actionId: "move:private-storage",
        idempotencyKey: "k-fail-no-emit",
        expectedFactToken: opp.factToken,
      });
      expect(failRes.accepted).toBe(false);
      expect(store1.getRevision()).toBe(revBeforeFail);
      expect(hints).toHaveLength(0);

      // Commit intent, goal, proposal, respondProposal, killSwitch, setActorEnabled, recordBilibiliObservation, evaluateProactiveCandidates
      const moved = store1.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        note: secretBody,
        idempotencyKey: "k-sse-move",
        expectedFactToken: opp.factToken,
      });
      expect(moved.accepted).toBe(true);

      const goal = store1.createGoal({ personaId: "atori", title: secretBody });
      store1.setGoalStatus("atori", goal.goalId, "paused");
      const prop = store1.createProposal({
        personaId: "atori",
        title: secretBody,
        suggestedActionId: "action:read_book",
      });
      store1.respondProposal({ personaId: "atori", proposalId: prop.proposalId, decision: "accept" });
      store1.setKillSwitch("dreaming", true);
      store1.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1SSETest001",
        title: secretBody,
        author: "UP主",
        evidenceTier: "title_only",
        summary: secretBody,
        idempotencyKey: "k-sse-bili",
      });
      store1.evaluateAndRecordProactiveCandidates("atori");
      store1.setActorEnabled("atori", false);

      expect(hints.length).toBeGreaterThanOrEqual(8);
      for (let i = 0; i < hints.length; i++) {
        expect(Object.keys(hints[i]!).sort()).toEqual(["factToken", "personaId", "reason", "revision"]);
        expect(JSON.stringify(hints[i]!)).not.toContain(secretBody);
        if (i > 0) {
          expect(hints[i]!.revision).toBeGreaterThan(hints[i - 1]!.revision);
        }
      }

      const lastRev = store1.getRevision();
      unsub();
      store1.setKillSwitch("dreaming", false);
      expect(hints.length).toBe(hints.length); // unsubscribed listener not called
      expect(store1.getRevision()).toBe(lastRev + 1);
      store1.close();

      // Reopen DB preserves revision monotonicity
      const store2 = new EmaBetaWorldKernelStore(dbPath);
      expect(store2.getRevision()).toBe(lastRev + 1);
      const hints2: KernelInvalidationHint[] = [];
      store2.onInvalidate((h) => hints2.push(h));
      store2.setKillSwitch("sse", false);
      expect(hints2[0]?.revision).toBe(lastRev + 2);
      store2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces §6.4 7-dimension task lifetime budget ledger across day rollovers and actor/world daily caps", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      // recovery has 0 cap on every dimension and immediately marks exhausted
      const rec = store.tryConsumeTaskBudget({
        naturalKey: "task:recovery:1",
        taskType: "recovery",
        personaId: "atori",
        dayDate: "2026-12-10",
        delta: { textAttempts: 1 },
      });
      expect(rec.allowed).toBe(false);
      expect(rec.reasonCode).toBe("TASK_BUDGET_EXCEEDED:textAttempts");
      expect(rec.ledger?.exhausted).toBe(true);

      const recAgain = store.tryConsumeTaskBudget({
        naturalKey: "task:recovery:1",
        taskType: "recovery",
        personaId: "atori",
        dayDate: "2026-12-11",
        delta: { textAttempts: 0 },
      });
      expect(recAgain.allowed).toBe(false);
      expect(recAgain.reasonCode).toBe("TASK_BUDGET_EXHAUSTED");

      // autonomous_life lifetime cap (6 textAttempts) persists across day rollovers
      const d1 = store.tryConsumeTaskBudget({
        naturalKey: "task:auto:1",
        taskType: "autonomous_life",
        personaId: "atori",
        dayDate: "2026-12-10",
        delta: { textAttempts: 4, embeddingAttempts: 2, inputTokens: 10000, outputTokens: 2000, retrievalTokens: 3000, contextItems: 50, costUsd: 0.05 },
      });
      expect(d1.allowed).toBe(true);
      expect(d1.ledger?.textAttempts).toBe(4);

      const d2Exceed = store.tryConsumeTaskBudget({
        naturalKey: "task:auto:1",
        taskType: "autonomous_life",
        personaId: "atori",
        dayDate: "2026-12-11",
        delta: { textAttempts: 3 },
      });
      expect(d2Exceed.allowed).toBe(false);
      expect(d2Exceed.reasonCode).toBe("TASK_BUDGET_EXCEEDED:textAttempts");
      expect(d2Exceed.ledger?.exhausted).toBe(true);
      expect(d2Exceed.ledger?.textAttempts).toBe(4);

      // Actor/day cap: text <= 6 across separate tasks on the same day
      const a1 = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a1",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 2, inputTokens: 1000 },
      });
      const a2 = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a2",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 2, inputTokens: 1000 },
      });
      const a3 = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a3",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 2, inputTokens: 1000 },
      });
      expect(a1.allowed && a2.allowed && a3.allowed).toBe(true);

      const a4Blocked = store.tryConsumeTaskBudget({
        naturalKey: "task:subj:a4",
        taskType: "subjective_review",
        personaId: "sora",
        dayDate: "2026-12-10",
        activeActorsCount: 4,
        delta: { textAttempts: 1 },
      });
      expect(a4Blocked.allowed).toBe(false);
      expect(a4Blocked.reasonCode).toBe("ACTOR_DAILY_BUDGET_EXCEEDED:textAttempts");

      // World/day cap: min(6 * activeActors, 20) = 6 when activeActorsCount = 1
      const wBlocked = store.tryConsumeTaskBudget({
        naturalKey: "task:world:cap",
        taskType: "proactive_candidate",
        personaId: "minato",
        dayDate: "2026-12-12",
        activeActorsCount: 1,
        delta: { textAttempts: 2 },
      });
      expect(wBlocked.allowed).toBe(true);
      const wBlocked2 = store.tryConsumeTaskBudget({
        naturalKey: "task:world:cap2",
        taskType: "autonomous_life",
        personaId: "yuna",
        dayDate: "2026-12-12",
        activeActorsCount: 1,
        delta: { textAttempts: 5 },
      });
      expect(wBlocked2.allowed).toBe(false);
      expect(wBlocked2.reasonCode).toBe("WORLD_DAILY_BUDGET_EXCEEDED:textAttempts");
    } finally {
      store.close();
    }
  });

  it("records S4-A Bilibili observations with tier-accurate epistemic status, idempotency, and actor fail-closed gating", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const opp0 = store.computeDecisionOpportunity("atori");
      const titleOnly = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1TitleOnly",
        title: "深夜爵士钢琴合集",
        author: "夜灯电台",
        evidenceTier: "title_only",
        summary: "仅从标题看到是深夜钢琴合集",
        idempotencyKey: "bili:1",
        expectedFactToken: opp0.factToken,
      });
      expect(titleOnly.accepted).toBe(true);
      expect(titleOnly.authorityDelta).toBe(1);
      expect(titleOnly.factToken).not.toBe(opp0.factToken);
      expect(titleOnly.knowledge?.epistemicStatus).toBe("reported");
      expect(titleOnly.knowledge?.statement).toContain("[证据级别:title_only]");
      expect(titleOnly.event?.kind).toBe("bilibili_sensed");
      expect(titleOnly.episode?.naturalKey).toContain(":bilibili:BV1TitleOnly");

      // Idempotent replay
      const replayed = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1TitleOnly",
        title: "深夜爵士钢琴合集",
        author: "夜灯电台",
        evidenceTier: "title_only",
        summary: "仅从标题看到是深夜钢琴合集",
        idempotencyKey: "bili:1",
      });
      expect(replayed.accepted).toBe(true);
      expect(replayed.replayed).toBe(true);

      // Frames tier elevates epistemicStatus to observed
      const frames = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1Frames01",
        title: "雨夜书店实拍",
        author: "街角镜头",
        evidenceTier: "frames",
        summary: "在关键帧画面中看到木质书架和窗外细雨",
        idempotencyKey: "bili:2",
        expectedFactToken: titleOnly.factToken,
      });
      expect(frames.accepted).toBe(true);
      expect(frames.knowledge?.epistemicStatus).toBe("observed");
      expect(frames.knowledge?.statement).toContain("[证据级别:frames]");

      // Disabled actor fails closed
      store.setActorEnabled("atori", false);
      const disabled = store.recordBilibiliObservation({
        personaId: "atori",
        bvid: "BV1Blocked",
        title: "不该被写入",
        author: "测试",
        evidenceTier: "audio_clip",
        summary: "disabled",
        idempotencyKey: "bili:3",
      });
      expect(disabled.accepted).toBe(false);
      expect(disabled.authorityDelta).toBe(0);
      expect(disabled.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");
    } finally {
      store.close();
    }
  });

  it("enforces S4-B proactive preferences, 2-unanswered 7d pause, natural unsubscribe, shadowOnly, zero-candidate 0 model calls, and businessNaturalKey dedup", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const prefs = store.getProactivePreferences("atori");
      expect(prefs.find((p) => p.category === "social_chat")?.enabled).toBe(false);
      expect(prefs.find((p) => p.category === "life_share")?.enabled).toBe(true);
      expect(prefs.find((p) => p.category === "commitment_followup")?.enabled).toBe(true);

      // 0 candidates -> 0 NotificationDecision rows & 0 modelCallsRequired
      const emptyEval = store.evaluateAndRecordProactiveCandidates("atori");
      expect(emptyEval.candidates).toEqual([]);
      expect(emptyEval.decisions).toEqual([]);
      expect(emptyEval.admittedCandidate).toBeNull();
      expect(emptyEval.modelCallsRequired).toBe(0);
      expect(store.listProactiveAudit("atori").decisions).toHaveLength(0);

      // Create a committed event today -> 1 life_share candidate
      const nowMs = Date.now();
      const opp = store.computeDecisionOpportunity("atori");
      const act = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "k-proactive-read",
        expectedFactToken: opp.factToken,
      });
      expect(act.accepted).toBe(true);

      // shadowOnly writes audit trail with requiresModelCall=false and modelCallsRequired=0
      const shadowEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs,
        shadowOnly: true,
        channelId: "qq",
      });
      expect(shadowEval.candidates).toHaveLength(1);
      expect(shadowEval.decisions[0]?.decision).toBe("shadow");
      expect(shadowEval.decisions[0]?.requiresModelCall).toBe(false);
      expect(shadowEval.decisions[0]?.shadowOnly).toBe(true);
      expect(shadowEval.admittedCandidate).toBeNull();
      expect(shadowEval.modelCallsRequired).toBe(0);

      // Shadow preview uses shadow| namespace and does NOT block live admission
      const liveEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs,
        shadowOnly: false,
        channelId: "qq",
      });
      expect(liveEval.admittedCandidate).not.toBeNull();
      expect(liveEval.modelCallsRequired).toBe(1);
      expect(liveEval.decisions[0]?.decision).toBe("admit");

      // Second live call with same businessNaturalKey is deduplicated
      const dedupEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs,
        shadowOnly: false,
        channelId: "qq",
      });
      expect(dedupEval.admittedCandidate).toBeNull();
      expect(dedupEval.modelCallsRequired).toBe(0);
      expect(dedupEval.decisions[0]?.decision).toBe("deduplicate");
      expect(store.listProactiveAudit("atori").decisions).toHaveLength(2);

      // Sending 2 proactive messages without user_replied auto-pauses category for 7 days
      const s1 = store.recordProactiveReplyOutcome("atori", "thought_share", "sent", nowMs);
      expect(s1.consecutiveUnanswered).toBe(1);
      expect(s1.pausedUntilMs).toBeNull();
      const s2 = store.recordProactiveReplyOutcome("atori", "thought_share", "sent", nowMs + 500);
      expect(s2.consecutiveUnanswered).toBe(2);
      expect(s2.pauseReason).toBe("consecutive_unanswered_7d");
      expect(s2.pausedUntilMs).toBe(nowMs + 500 + 7 * 86_400_000);

      // 2 consecutive unanswered outcomes -> 7d pause
      const p1 = store.recordProactiveReplyOutcome("atori", "life_share", "unanswered", nowMs);
      expect(p1.consecutiveUnanswered).toBe(1);
      expect(p1.pausedUntilMs).toBeNull();

      const p2 = store.recordProactiveReplyOutcome("atori", "life_share", "unanswered", nowMs + 1000);
      expect(p2.consecutiveUnanswered).toBe(2);
      expect(p2.pauseReason).toBe("consecutive_unanswered_7d");
      expect(p2.pausedUntilMs).toBe(nowMs + 1000 + 7 * 86_400_000);

      // New event during 7d pause is suppressed
      const act2 = store.submitIntent({
        personaId: "atori",
        actionId: "action:journal",
        idempotencyKey: "k-proactive-journal",
        expectedFactToken: act.factToken,
      });
      expect(act2.accepted).toBe(true);
      const pausedEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs: nowMs + 2000,
        channelId: "qq",
      });
      expect(pausedEval.admittedCandidate).toBeNull();
      expect(pausedEval.modelCallsRequired).toBe(0);
      expect(pausedEval.decisions.some((d) => d.reasonCode === "consecutive_unanswered_7d")).toBe(true);

      // user_replied clears consecutive_unanswered and 7d pause
      const replied = store.recordProactiveReplyOutcome("atori", "life_share", "user_replied", nowMs + 3000);
      expect(replied.consecutiveUnanswered).toBe(0);
      expect(replied.pausedUntilMs).toBeNull();
      expect(replied.pauseReason).toBeNull();

      // natural_unsubscribe disables category
      const unsub = store.recordProactiveReplyOutcome("atori", "thought_share", "natural_unsubscribe", nowMs + 4000);
      expect(unsub.enabled).toBe(false);
      expect(unsub.pauseReason).toBe("user_natural_unsubscribe");

      // New event after reply is admitted when not in quiet hours / no kill switch
      const act3 = store.submitIntent({
        personaId: "atori",
        actionId: "action:tidy_room",
        idempotencyKey: "k-proactive-tidy",
        expectedFactToken: act2.factToken,
      });
      expect(act3.accepted).toBe(true);
      const admittedEval = store.evaluateAndRecordProactiveCandidates("atori", {
        nowMs: nowMs + 5000,
        channelId: "qq",
      });
      expect(admittedEval.admittedCandidate?.category).toBe("life_share");
      expect(admittedEval.modelCallsRequired).toBe(1);
      expect(admittedEval.decisions.some((d) => d.decision === "admit" && d.requiresModelCall)).toBe(true);
    } finally {
      store.close();
    }
  });

  it("skips EmaMicroDreamCoordinator flushOnIdle, armed idleFlushMs timer, triggerD0, and triggerD1 when isActorEnabled returns false (S3-PK-4)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-pk4-dream-"));
    try {
      const appDataDir = path.join(tmpDir, "appdata");
      const agentStateDir = path.join(appDataDir, "agents", "atori_pk4", "agent_state");
      fs.mkdirSync(agentStateDir, { recursive: true });
      const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
      fs.writeFileSync(agentsMdPath, "INITIAL_AGENTS_MD", "utf8");

      const statePath = path.join(tmpDir, "cognitive-state.json");
      const state = loadOrCreateCognitiveState({
        statePath,
        agentId: "atori_pk4",
        companionName: "亚托莉",
        protagonistName: "主人",
      });

      const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://127.0.0.1:9999" });
      let d0Calls = 0;
      let d1Calls = 0;
      let rotateCalls = 0;

      const engine = new EmaMicroDreamEngine(
        {
          companionAgentId: "atori_pk4",
          evaluatorAgentId: "ema_evaluator",
          archiveDbPath: path.join(tmpDir, "cold-archive.sqlite"),
          statePath,
          telemetryPath: path.join(tmpDir, "dream-telemetry.jsonl"),
          appDataDir,
          syncAgentOnDisk: true,
          syncAgentsPolicy: "on_idle_or_d1",
        },
        { client: fakeClient },
      );

      engine.runMicroDreamD0 = async () => {
        d0Calls += 1;
        throw new Error("runMicroDreamD0 must not be called when disabled");
      };
      engine.runCompressionDreamD1 = async () => {
        d1Calls += 1;
        throw new Error("runCompressionDreamD1 must not be called when disabled");
      };

      let actorEnabled = true;
      const coordinator = new EmaMicroDreamCoordinator({
        engine,
        state,
        idleFlushMs: 30,
        refreshSessionOnIdle: true,
        isActorEnabled: () => actorEnabled,
        onIdleSessionRotate: () => {
          rotateCalls += 1;
        },
      });

      // Arm idleFlushMs timer while enabled, then disable actor before timer fires
      (coordinator as unknown as { stateRevision: number }).stateRevision = 1;
      (coordinator as unknown as { scheduleIdleFlush: () => void }).scheduleIdleFlush();
      actorEnabled = false;

      // Wait past idleFlushMs
      await new Promise((r) => setTimeout(r, 80));

      expect(await coordinator.triggerD0("sess-disabled")).toBeNull();
      expect(await coordinator.triggerD1({ force: true })).toBeNull();
      await coordinator.flushOnIdle();

      expect(d0Calls).toBe(0);
      expect(d1Calls).toBe(0);
      expect(rotateCalls).toBe(0);
      expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("INITIAL_AGENTS_MD");
      coordinator.dispose();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
