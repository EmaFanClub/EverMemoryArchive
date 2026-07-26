import { describe, expect, it } from "vitest";
import {
  IsolatedS3ActorPolicyCanary,
  computeFreeWindowAllowedSet,
  syntheticActorPolicySelect,
  type ActorPolicyIntent,
  type FreeWindowSnapshot,
} from "../index";

const snapshot = (): FreeWindowSnapshot => ({
  realmId: "synthetic",
  worldId: "canonical-primary",
  actorId: 101,
  authorityEpoch: 7,
  freeWindowId: "window:evening",
  freeWindowRevision: 2,
  factSnapshotToken: "snapshot:stable:1",
  availableFrom: 1_000,
  expiresAt: 5_000,
  actorGoals: [
    {
      goalId: "goal:read-for-myself",
      status: "active",
      preferredActivityKind: "read_short_book",
      ownerCentered: false,
      source: "actor_intrinsic",
    },
  ],
  userOpenLoops: [
    { openLoopId: "user:keep-running", source: "user_open_loop" },
  ],
});

const accepted = (
  canary: IsolatedS3ActorPolicyCanary,
  kind: "read_short_book" | "creative_sketch",
) => {
  const set = computeFreeWindowAllowedSet(snapshot());
  const intent = syntheticActorPolicySelect(
    set,
    "choose",
    kind,
    "my own quiet-time choice",
  );
  const result = canary.admit(intent, set, 2_000);
  if (result.disposition !== "accepted" && result.disposition !== "replayed")
    throw new Error("expected accepted");
  return { set, intent, result };
};

describe("S3 isolated zero-paid L2 Actor Policy canary", () => {
  it("offers five distinct low-risk actions plus rest/no_action and meaningful agency", () => {
    const set = computeFreeWindowAllowedSet(snapshot());
    expect(set.opportunities.map((o) => o.intentType)).toEqual([
      "read_short_book",
      "reflective_journal",
      "creative_sketch",
      "quiet_walk",
      "organize_personal_notes",
      "rest",
      "no_action",
    ]);
    expect(set.opportunities.every((o) => o.riskLevel === "L2")).toBe(true);
    expect(set).toMatchObject({
      meaningfulChoiceCount: 5,
      agencyCredit: true,
      includesRest: true,
      includesNoAction: true,
    });
    expect(
      set.opportunities.find((o) => o.intentType === "read_short_book")?.goalId,
    ).toBe("goal:read-for-myself");
    expect(JSON.stringify(set)).not.toContain("user:keep-running");
  });

  it("preserves Actor Policy authorship while Kernel veto returns only reason and never substitutes", () => {
    const canary = new IsolatedS3ActorPolicyCanary();
    const set = computeFreeWindowAllowedSet(snapshot());
    const chosen = syntheticActorPolicySelect(set, "choose", "creative_sketch");
    expect(chosen.selectedBy).toEqual({
      author: "actor_policy",
      actorId: 101,
      adapterId: "synthetic:zero-paid-actor-policy:v1",
    });
    const forged = { ...chosen, opportunityId: "outside" };
    expect(canary.admit(forged, set, 2_000)).toEqual({
      disposition: "vetoed",
      reason: "OUTSIDE_ALLOWED_SET",
    });
    expect(canary.counters).toMatchObject({
      activities: 0,
      receipts: 0,
      replacementActivities: 0,
      kernelVetoes: 1,
    });
  });

  it.each([
    ["actor id", { actorId: 202 }],
    ["unknown actor id", { actorId: 999 }],
    ["author", { author: "caller" }],
    ["adapter", { adapterId: "synthetic:forged-policy:v1" }],
  ] as const)(
    "vetoes forged or cross-actor selectedBy %s before every authority effect",
    (_label, selectedByPatch) => {
      const canary = new IsolatedS3ActorPolicyCanary();
      const set = computeFreeWindowAllowedSet(snapshot());
      const selected = syntheticActorPolicySelect(
        set,
        "choose",
        "creative_sketch",
      );
      const forged = {
        ...selected,
        selectedBy: { ...selected.selectedBy, ...selectedByPatch },
      } as ActorPolicyIntent;
      expect(canary.admit(forged, set, 2_000)).toEqual({
        disposition: "vetoed",
        reason: "CHOICE_AUTHORSHIP_INVALID",
      });
      expect(canary.counters).toMatchObject({
        activities: 0,
        receipts: 0,
        envelopes: 0,
        tracedAcceptedActions: 0,
        replacementActivities: 0,
        canonicalEvents: 0,
        kernelVetoes: 1,
      });
    },
  );

  it("vetoes a cross-actor top-level intent without changing or replacing its choice", () => {
    const canary = new IsolatedS3ActorPolicyCanary();
    const set = computeFreeWindowAllowedSet(snapshot());
    const selected = syntheticActorPolicySelect(
      set,
      "choose",
      "creative_sketch",
    );
    const crossActor = {
      ...selected,
      actorId: 202,
      selectedBy: { ...selected.selectedBy, actorId: 202 },
    };
    expect(canary.admit(crossActor, set, 2_000)).toEqual({
      disposition: "vetoed",
      reason: "SCOPE_MISMATCH",
    });
    expect(crossActor.intentType).toBe("creative_sketch");
    expect(canary.counters).toMatchObject({
      activities: 0,
      receipts: 0,
      envelopes: 0,
      replacementActivities: 0,
    });
  });

  it.each(["rest", "decline", "no_action"] as const)(
    "%s creates no Activity or replacement",
    (choice) => {
      const canary = new IsolatedS3ActorPolicyCanary();
      const set = computeFreeWindowAllowedSet(snapshot());
      const intent = syntheticActorPolicySelect(
        set,
        choice,
        choice === "rest" || choice === "no_action" ? choice : null,
      );
      expect(canary.admit(intent, set, 2_000).disposition).toBe(
        choice === "decline" ? "declined" : choice,
      );
      expect(canary.counters).toMatchObject({
        activities: 0,
        receipts: 0,
        canonicalEvents: 0,
        replacementActivities: 0,
      });
    },
  );

  it("traces every accepted discretionary action through envelope, receipt and trusted outcome", () => {
    const canary = new IsolatedS3ActorPolicyCanary();
    canary.createIntrinsicGoal({
      ...snapshot(),
      goalId: "goal:read-for-myself",
      title: "Read for my own curiosity",
      targetUnits: 2,
      source: "actor_intrinsic",
      ownerCentered: false,
    });
    const { result } = accepted(canary, "read_short_book");
    const outcome = canary.settle(result.receipt, {
      observationId: "obs:read:1",
      outcome: "partial",
      progressUnits: 1,
      occurredAt: 3_000,
    });
    expect(outcome.causalTrace).toMatchObject({
      snapshotToken: "snapshot:stable:1",
      intentId: result.receipt.envelope.intentId,
      actionEnvelopeId: result.receipt.envelope.actionEnvelopeId,
      commandNaturalKey: result.receipt.activityReceipt.commandNaturalKey,
      selectedBy: { author: "actor_policy", actorId: 101 },
    });
    expect(outcome).toMatchObject({
      outcome: "partial",
      activity: { kind: "read_short_book", status: "partial" },
      goal: { progressUnits: 1 },
    });
    expect(canary.counters).toMatchObject({
      tracedAcceptedActions: 1,
      activities: 1,
      receipts: 1,
      canonicalEvents: 1,
      providerAttempts: 0,
      channelAttempts: 0,
      toolAttempts: 0,
      agenda: 0,
      reservations: 0,
    });
  });

  it("same snapshot different intents make different Activities; identical command replay is stable", () => {
    const canary = new IsolatedS3ActorPolicyCanary();
    canary.createIntrinsicGoal({
      ...snapshot(),
      goalId: "goal:read-for-myself",
      title: "Read for my own curiosity",
      targetUnits: 2,
      source: "actor_intrinsic",
      ownerCentered: false,
    });
    const read = accepted(canary, "read_short_book");
    const replay = canary.admit(read.intent, read.set, 2_000);
    const sketch = accepted(canary, "creative_sketch");
    expect(replay.disposition).toBe("replayed");
    if (replay.disposition !== "replayed") throw new Error("expected replay");
    expect(replay.receipt.activityReceipt.receiptId).toBe(
      read.result.receipt.activityReceipt.receiptId,
    );
    expect(sketch.result.receipt.envelope.activityId).not.toBe(
      read.result.receipt.envelope.activityId,
    );
    expect(canary.counters).toMatchObject({
      activities: 2,
      receipts: 2,
      tracedAcceptedActions: 2,
    });
  });

  it("type-contracts goals as actor-intrinsic and keeps user open loops outside Goal evidence", () => {
    const canary = new IsolatedS3ActorPolicyCanary();
    const set = computeFreeWindowAllowedSet({ ...snapshot(), actorGoals: [] });
    expect(set.opportunities.every((o) => o.goalId === undefined)).toBe(true);
    expect(JSON.stringify(set)).not.toContain("user:keep-running");
    expect(canary.counters.goalEvidenceWrites).toBe(0);
  });
});

describe("S3 Actor Policy epoch race", () => {
  it("returns a bounded veto when the authority epoch changes before Activity admission", () => {
    const canary = new IsolatedS3ActorPolicyCanary();
    const set = computeFreeWindowAllowedSet(snapshot());
    const intent = syntheticActorPolicySelect(set, "choose", "read_short_book");
    canary.repository.store.compareAndSetAuthorityEpoch(snapshot(), 7, 8);
    const before = structuredClone(canary.counters);
    const result = canary.admit(intent, set, 2_000);
    expect(result).toEqual({
      disposition: "vetoed",
      reason: "AUTHORITY_EPOCH_STALE",
    });
    expect(canary.counters).toMatchObject({
      activities: before.activities,
      receipts: before.receipts,
      replacementActivities: before.replacementActivities,
      tracedAcceptedActions: before.tracedAcceptedActions,
    });
  });
});
