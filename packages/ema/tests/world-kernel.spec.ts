import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMA_APP_ID,
  EmaBetaWorldKernelStore,
  inspectLegacyEjsonSnapshot,
  resolveEmaPluginDataDir,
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
});
