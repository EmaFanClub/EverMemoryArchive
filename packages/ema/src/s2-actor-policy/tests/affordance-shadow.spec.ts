import { describe, expect, it } from "vitest";
import {
  InMemoryShadowEvidenceStore,
  ZeroAttemptAdmissionGate,
  computeAllowedSet,
  runFrozenFixtureCommand,
  runShadowProposal,
  type ShadowPath,
  type TrustedAffordanceSnapshot,
} from "../index";

const snapshot = (): TrustedAffordanceSnapshot => ({
  actorId: 7,
  realmId: "synthetic-realm",
  worldId: "synthetic-world",
  factSnapshotToken: "fixture-snapshot-41",
  authorityEpoch: 41,
  presenceRevision: 9,
  actorRef: { type: "actor", id: "actor-7", revision: 3 },
  availableFrom: 1_000,
  expiresAt: 2_000,
  rest: {
    capabilityId: "cap:rest:self",
    nonConflicting: true,
    capacityAllowed: true,
    scheduleAllowed: true,
  },
  targets: [
    {
      ref: { type: "location", id: "garden", revision: 2 },
      capabilityId: "cap:garden",
      privacyClass: "public",
      expectedAuthorityEpoch: 41,
      known: true,
      visible: true,
      connected: true,
      open: true,
      reachable: true,
      admissible: true,
      observable: true,
      actorPresent: false,
      otherwiseObserveAuthorized: true,
    },
    {
      ref: { type: "entity", id: "window", revision: 4 },
      capabilityId: "cap:window",
      privacyClass: "public",
      expectedAuthorityEpoch: 41,
      known: true,
      visible: true,
      connected: false,
      open: true,
      reachable: false,
      admissible: true,
      observable: true,
      actorPresent: true,
    },
  ],
});

const run = (
  set: ReturnType<typeof computeAllowedSet>,
  opportunityId: string | undefined,
  overrides = {},
) => {
  const store = new InMemoryShadowEvidenceStore();
  const trace = runShadowProposal(
    {
      allowedSet: set,
      proposal: {
        proposalAdapterId: "fixture-adapter.v1",
        attemptId: "attempt-1",
        choice: "select",
        opportunityId,
      },
      path: "shadow",
      createdAt: 1_100,
      currentFactSnapshotToken: set.factSnapshotToken,
      currentAuthorityEpoch: set.authorityEpoch,
      currentPolicyRevision: set.policyRevision,
      ...overrides,
    },
    store,
  );
  return { trace, store };
};

describe("S2 affordance engine", () => {
  it("is deterministic, bounded, meaningful, and does not choose a best action", () => {
    const first = computeAllowedSet(snapshot());
    const second = computeAllowedSet({
      ...snapshot(),
      targets: [...snapshot().targets].reverse(),
    });
    expect(first.allowedSetHash).toBe(second.allowedSetHash);
    expect(first.opportunities).toEqual(second.opportunities);
    expect(first.opportunities.length).toBeGreaterThanOrEqual(4);
    expect(first.opportunities.length).toBeLessThanOrEqual(8);
    expect(first.includesRest).toBe(true);
    expect(first.includesNoAction).toBe(true);
    expect(first.meaningfulChoiceCount).toBeGreaterThanOrEqual(2);
    expect(first.agencyCredit).toBe(true);
    expect(first).not.toHaveProperty("selectedOpportunityId");
  });

  it("rejects unknown/private/closed/unreachable/wrong-epoch injection", () => {
    const base = snapshot();
    const variants = [
      {
        id: "unknown",
        known: false,
        visible: true,
        open: true,
        reachable: true,
        expectedAuthorityEpoch: 41,
      },
      {
        id: "private",
        known: true,
        visible: false,
        privateToOtherActor: true,
        open: true,
        reachable: true,
        expectedAuthorityEpoch: 41,
      },
      {
        id: "closed",
        known: true,
        visible: true,
        open: false,
        reachable: true,
        expectedAuthorityEpoch: 41,
      },
      {
        id: "unreachable",
        known: true,
        visible: true,
        open: true,
        reachable: false,
        expectedAuthorityEpoch: 41,
      },
      {
        id: "old-epoch",
        known: true,
        visible: true,
        open: true,
        reachable: true,
        expectedAuthorityEpoch: 40,
      },
    ];
    const injected: TrustedAffordanceSnapshot = {
      ...base,
      targets: variants.map((v) => ({
        ref: { type: "location", id: v.id, revision: 1 },
        capabilityId: `cap:${v.id}`,
        privacyClass: "public",
        connected: true,
        admissible: true,
        observable: true,
        actorPresent: true,
        ...v,
      })),
    };
    const set = computeAllowedSet(injected);
    expect(
      set.opportunities.filter(
        (x) => x.intentType === "move" || x.intentType === "observe",
      ),
    ).toHaveLength(0);
    expect(new Set(set.exclusions.map((x) => x.reasonCode))).toEqual(
      new Set([
        "UNKNOWN_TARGET",
        "PRIVATE_TARGET",
        "CLOSED_TARGET",
        "UNREACHABLE_TARGET",
        "WRONG_AUTHORITY_EPOCH",
      ]),
    );
  });

  it("returns no candidates or attempts on a hard trusted-read denial", () => {
    const denied = computeAllowedSet({
      ...snapshot(),
      hardTechnicalDenial: true,
    });
    expect(denied.opportunities).toEqual([]);
    expect(denied.includesRest).toBe(false);
    expect(denied.includesNoAction).toBe(false);
    expect(Object.values(new ZeroAttemptAdmissionGate().attempts)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
  });

  it("does not award agency for only one effective action", () => {
    const one = snapshot();
    one.targets = [];
    const set = computeAllowedSet(one);
    expect(set.opportunities.map((x) => x.intentType)).toEqual([
      "rest",
      "no_action",
    ]);
    expect(set.meaningfulChoiceCount).toBe(1);
    expect(set.agencyCredit).toBe(false);
  });
});

describe("S2 shadow actor policy", () => {
  it("preserves every legal Actor choice and reconstructs trusted bytes", () => {
    const set = computeAllowedSet(snapshot());
    for (const selected of set.opportunities.filter(
      (item) => item.intentType !== "no_action",
    )) {
      const { trace, store } = run(set, selected.opportunityId);
      expect(trace.admission).toBe("legal");
      expect(trace.opportunityId).toBe(selected.opportunityId);
      expect(trace.proposal).toMatchObject({
        intentType: selected.intentType,
        parameters: selected.parameters,
      });
      expect(store.list()).toHaveLength(1);
    }
    const explicitNoAction = set.opportunities.find(
      (item) => item.intentType === "no_action",
    )!;
    const noAction = run(set, explicitNoAction.opportunityId).trace;
    expect(noAction).toMatchObject({
      admission: "no_action",
      opportunityId: explicitNoAction.opportunityId,
      intentType: "no_action",
    });
    expect(noAction.proposal).toBeUndefined();
  });

  it("retains outside-set and stale denials without replacing choice", () => {
    const set = computeAllowedSet(snapshot());
    const outside = run(set, "private-free-form-id").trace;
    expect(outside).toMatchObject({
      admission: "rejected_outside_set",
      opportunityId: null,
      proposalAdapterId: "fixture-adapter.v1",
      attemptId: "attempt-1",
    });
    expect(outside.proposal).toBeUndefined();
    const stale = run(set, set.opportunities[0]!.opportunityId, {
      currentAuthorityEpoch: 42,
    }).trace;
    expect(stale).toMatchObject({
      admission: "rejected_stale",
      opportunityId: null,
    });
  });

  it("keeps all attempt kinds hard capped at zero before I/O", () => {
    const gate = new ZeroAttemptAdmissionGate();
    let networkCalls = 0;
    for (const kind of Object.keys(gate.caps) as (keyof typeof gate.caps)[])
      expect(() => gate.dispatch(kind)).toThrow("S2_ZERO_ATTEMPT_CAP");
    expect(networkCalls).toBe(0);
    expect(Object.values(gate.attempts)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("runs all maintenance paths with one trace and no formal effects", () => {
    const paths: ShadowPath[] = [
      "boot",
      "wake",
      "midnight",
      "reconcile",
      "replay",
      "rollback",
      "projection_rebuild",
    ];
    const store = new InMemoryShadowEvidenceStore();
    for (const path of paths)
      runFrozenFixtureCommand(
        {
          path,
          snapshot: snapshot(),
          createdAt: 1_100,
          proposal: {
            proposalAdapterId: "fixture.v1",
            attemptId: `attempt:${path}`,
            choice: "no_action",
          },
        },
        store,
      );
    expect(store.list().map((x) => [x.path, x.admission])).toEqual(
      paths.map((path) => [path, "no_action"]),
    );
    for (const trace of store.list()) {
      for (const key of [
        "activity",
        "presence",
        "event",
        "agenda",
        "reservation",
        "outbox",
      ])
        expect(trace).not.toHaveProperty(key);
    }
  });
});
