import { describe, expect, it } from "vitest";
import {
  EmaBetaWorldKernelStore,
  requestMultiParticipantJointActivity,
} from "../src/index.js";

describe("§8.2 Dual-Actor Matrix, W8 Fail-Closed Gate & 100/1000 Scale", () => {
  it("isolates atori and sora across one canonical world, handles concurrent move races, and enforces W8 0-side-effect rejection", () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const atoriOpp0 = store.computeDecisionOpportunity("atori");
      const soraOpp0 = store.computeDecisionOpportunity("sora");

      // Both start at canonical home-living-room with independent factTokens
      expect(atoriOpp0.currentLocation.placeId).toBe("home-living-room");
      expect(soraOpp0.currentLocation.placeId).toBe("home-living-room");
      expect(atoriOpp0.factToken).not.toBe(soraOpp0.factToken);

      // Isolated goals & proposals per actor
      const atoriGoal = store.createGoal({ personaId: "atori", title: "读完客厅书桌短篇", targetCount: 2 });
      const soraGoal = store.createGoal({ personaId: "sora", title: "在厨房泡两壶花果茶", targetCount: 2 });
      expect(store.listGoals("atori").map((g) => g.goalId)).toEqual([atoriGoal.goalId]);
      expect(store.listGoals("sora").map((g) => g.goalId)).toEqual([soraGoal.goalId]);

      const atoriProp = store.createProposal({
        personaId: "atori",
        title: "去书桌旁看书",
        suggestedActionId: "move:study-desk",
        targetLocationId: "study-desk",
      });
      expect(store.listProposals("atori")).toHaveLength(1);
      expect(store.listProposals("sora")).toHaveLength(0);

      // atori interacts with canonical shared object in home-living-room
      const plantInteract = store.submitIntent({
        personaId: "atori",
        actionId: "interact:obj:window-plant",
        targetObjectId: "obj:window-plant",
        note: "atori刚刚给窗台绿植喷了水雾",
        idempotencyKey: "dual:atori:plant",
        expectedFactToken: atoriOpp0.factToken,
      });
      expect(plantInteract.accepted).toBe(true);
      expect(plantInteract.updatedObject?.stateText).toBe("atori刚刚给窗台绿植喷了水雾");

      // sora sees canonical world object state in home-living-room, but sora's ActorKnowledge remains isolated
      const soraSnap = store.getSnapshot("sora");
      expect(
        soraSnap.objects.find((o) => o.objectId === "obj:window-plant")?.stateText,
      ).toBe("atori刚刚给窗台绿植喷了水雾");
      expect(store.listKnowledge("atori").some((k) => k.topicKey === "object:obj:window-plant")).toBe(true);
      expect(store.listKnowledge("sora").some((k) => k.topicKey === "object:obj:window-plant")).toBe(false);

      // Move race: atori moves to study-desk, then stale atoriOpp0 token fails while sora's token still succeeds
      const atoriMove = store.submitIntent({
        personaId: "atori",
        actionId: "move:study-desk",
        targetLocationId: "study-desk",
        goalId: atoriGoal.goalId,
        idempotencyKey: "dual:atori:move1",
        expectedFactToken: plantInteract.factToken,
      });
      expect(atoriMove.accepted).toBe(true);

      const atoriStaleRace = store.submitIntent({
        personaId: "atori",
        actionId: "move:kitchen",
        targetLocationId: "kitchen",
        idempotencyKey: "dual:atori:stale-race",
        expectedFactToken: plantInteract.factToken,
      });
      expect(atoriStaleRace.accepted).toBe(false);
      expect(atoriStaleRace.authorityDelta).toBe(0);
      expect(atoriStaleRace.reasonCode).toBe("STALE_FACT_TOKEN");

      // sora uses soraOpp0.factToken cleanly without interference from atori's commits
      const soraMove = store.submitIntent({
        personaId: "sora",
        actionId: "move:kitchen",
        targetLocationId: "kitchen",
        goalId: soraGoal.goalId,
        idempotencyKey: "dual:sora:move1",
        expectedFactToken: soraOpp0.factToken,
      });
      expect(soraMove.accepted).toBe(true);
      expect(store.getSnapshot("atori").presence.currentLocationId).toBe("study-desk");
      expect(store.getSnapshot("sora").presence.currentLocationId).toBe("kitchen");

      // SharedEpisode isolation per actor
      expect(store.getSnapshot("atori").episodes.every((e) => e.personaId === "atori")).toBe(true);
      expect(store.getSnapshot("sora").episodes.every((e) => e.personaId === "sora")).toBe(true);

      // Disabling atori blocks atori only; sora remains operational
      store.setActorEnabled("atori", false);
      const atoriBlocked = store.submitIntent({
        personaId: "atori",
        actionId: "action:read_book",
        idempotencyKey: "dual:atori:disabled",
        expectedFactToken: store.getSnapshot("atori").presence.factToken,
      });
      expect(atoriBlocked.accepted).toBe(false);
      expect(atoriBlocked.reasonCode).toBe("ACTOR_DISABLED_FAIL_CLOSED");

      const soraTea = store.submitIntent({
        personaId: "sora",
        actionId: "action:brew_tea",
        idempotencyKey: "dual:sora:tea",
        expectedFactToken: soraMove.factToken,
      });
      expect(soraTea.accepted).toBe(true);
      expect(store.listProposals("atori")[0]?.proposalId).toBe(atoriProp.proposalId);

      // W8 multi-participant rejection proof: 0 Activity + 0 Event + 0 Provider calls
      const atoriActsBefore = store.getSnapshot("atori").recentActivities.length;
      const soraActsBefore = store.getSnapshot("sora").recentActivities.length;
      const atoriEventsBefore = store.getSnapshot("atori").recentEvents.length;
      const soraEventsBefore = store.getSnapshot("sora").recentEvents.length;
      let providerCalls = 0;

      const w8Rejected = requestMultiParticipantJointActivity(store, {
        participantPersonaIds: ["atori", "sora"],
        actionId: "action:brew_tea",
        locationId: "kitchen",
        idempotencyKey: "w8:joint:1",
        w8Approved: false,
        providerCall: () => {
          providerCalls += 1;
          return { ok: true };
        },
      });
      expect(w8Rejected.accepted).toBe(false);
      expect(w8Rejected.reasonCode).toBe("W8_MULTI_ACTOR_NOT_APPROVED");
      expect(w8Rejected.authorityDelta).toBe(0);
      expect(w8Rejected.providerCalls).toBe(0);
      expect(providerCalls).toBe(0);
      expect(store.getSnapshot("atori").recentActivities.length).toBe(atoriActsBefore);
      expect(store.getSnapshot("sora").recentActivities.length).toBe(soraActsBefore);
      expect(store.getSnapshot("atori").recentEvents.length).toBe(atoriEventsBefore);
      expect(store.getSnapshot("sora").recentEvents.length).toBe(soraEventsBefore);
    } finally {
      store.close();
    }
  });

  it("handles 100 intents (with duplicate idempotency & stale token contention) and 1000 backlog executions within bounded latency and zero duplicates", async () => {
    const store = new EmaBetaWorldKernelStore(":memory:");
    try {
      const startIntentsMs = Date.now();
      let atoriToken = store.computeDecisionOpportunity("atori").factToken;
      let soraToken = store.computeDecisionOpportunity("sora").factToken;

      let committedCount = 0;
      let replayedCount = 0;

      for (let i = 0; i < 100; i++) {
        const isAtori = i % 2 === 0;
        const personaId = isAtori ? "atori" : "sora";
        const token = isAtori ? atoriToken : soraToken;
        const actionId = i % 4 === 0 ? "action:read_book" : i % 4 === 1 ? "action:brew_tea" : i % 4 === 2 ? "action:tidy_room" : "action:journal";
        const key = `scale-intent:${personaId}:${i}`;

        const res = store.submitIntent({
          personaId,
          actionId,
          idempotencyKey: key,
          expectedFactToken: token,
        });
        expect(res.accepted).toBe(true);
        expect(res.replayed).toBe(false);
        committedCount += 1;

        if (isAtori) {
          atoriToken = res.factToken;
        } else {
          soraToken = res.factToken;
        }

        // Replay every 5th intent and confirm zero duplicate commits
        if (i % 5 === 0) {
          const replay = store.submitIntent({
            personaId,
            actionId,
            idempotencyKey: key,
            expectedFactToken: token,
          });
          expect(replay.accepted).toBe(true);
          expect(replay.replayed).toBe(true);
          expect(replay.receiptId).toBe(res.receiptId);
          replayedCount += 1;
        }
      }

      // Also test concurrent Promise.all race with stale token where only 1 winner commits
      const raceToken = atoriToken;
      const raceResults = await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          Promise.resolve().then(() =>
            store.submitIntent({
              personaId: "atori",
              actionId: "action:read_book",
              idempotencyKey: `race-winner:${idx}`,
              expectedFactToken: raceToken,
            }),
          ),
        ),
      );
      const winners = raceResults.filter((r) => r.accepted);
      const losers = raceResults.filter((r) => !r.accepted);
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(9);
      for (const l of losers) {
        expect(l.reasonCode).toBe("STALE_FACT_TOKEN");
        expect(l.authorityDelta).toBe(0);
      }

      const intentElapsedMs = Date.now() - startIntentsMs;
      expect(committedCount).toBe(100);
      expect(replayedCount).toBe(20);
      expect(intentElapsedMs).toBeLessThan(5000);

      // 1000 backlog ExecutionGuard + bounded TaskBudget executions
      const startBacklogMs = Date.now();
      const baseNow = Date.now();
      for (let i = 0; i < 1000; i++) {
        const naturalKey = `backlog:item:${i}`;
        const lease = store.tryAcquireExecution(naturalKey, 3, 30_000, baseNow + i);
        expect(lease.admitted).toBe(true);
        expect(lease.attemptNumber).toBe(1);

        // Concurrent duplicate acquire while leased must be rejected
        const dupLease = store.tryAcquireExecution(naturalKey, 3, 30_000, baseNow + i + 1);
        expect(dupLease.admitted).toBe(false);
        expect(dupLease.reasonCode).toBe("LEASE_ACTIVE");

        const settled = store.settleExecution(lease.tokenId!, "completed", baseNow + i + 2);
        expect(settled).toBe(true);

        // Re-acquiring after completion must fail closed
        const afterDone = store.tryAcquireExecution(naturalKey, 3, 30_000, baseNow + i + 3);
        expect(afterDone.admitted).toBe(false);
        expect(afterDone.reasonCode).toBe("ALREADY_COMPLETED");
      }
      const backlogElapsedMs = Date.now() - startBacklogMs;

      const snap = store.getSnapshot("atori");
      expect(snap.guardSummary.totalRecords).toBe(1000);
      expect(snap.guardSummary.completed).toBe(1000);
      expect(snap.guardSummary.leased).toBe(0);
      expect(snap.guardSummary.deliveryUnknown).toBe(0);
      expect(backlogElapsedMs).toBeLessThan(5000);
    } finally {
      store.close();
    }
  });
});
