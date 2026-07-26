import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ActionEnvelopeSchema,
  AllowedTransitionSetSchema,
  CommitReceiptSchema,
  DecisionOpportunitySchema,
  ExecutionObservationSchema,
  IntentSchema,
  hashPrimitivePlan,
  type ActionEnvelope,
  type AllowedTransitionSet,
  type CommitReceipt,
  type ExecutionObservation,
} from "../contracts";
import { admitIntent, reduceActivityOutcome } from "../policy";
import { IsolatedReceiptRepository } from "../repository";

const opportunity = {
  schemaVersion: "rb2.decision-opportunity.v1",
  opportunityId: "walk",
  naturalKey: "realm|actor|walk",
  actorId: 7,
  realmId: "r",
  worldId: "w",
  sourceRefs: [],
  goalRefs: [],
  factSnapshotToken: "fact:4",
  authorityEpoch: 2,
  policyRevision: "p1",
  allowedIntentTypes: ["walk"],
  parameterSchemaRef: "walk.v1",
  constraintDigest: "digest",
  reasonCodes: [],
  availableFrom: 100,
  expiresAt: 200,
  privacyClass: "actor_private",
  budgetKey: "task:walk",
  riskLevel: "L2",
  confirmation: "none",
} as const;
const set = {
  schemaVersion: "rb2.allowed-transition-set.v1",
  actorId: 7,
  realmId: "r",
  worldId: "w",
  factSnapshotToken: "fact:4",
  authorityEpoch: 2,
  policyRevision: "p1",
  computedAt: 100,
  expiresAt: 200,
  maxOpportunities: 8,
  opportunities: [opportunity],
  includesRest: true,
  includesNoAction: true,
} as AllowedTransitionSet;
const intent = {
  schemaVersion: "rb2.intent.v1",
  intentId: "i",
  actorId: 7,
  realmId: "r",
  worldId: "w",
  opportunityId: "walk",
  factSnapshotToken: "fact:4",
  authorityEpoch: 2,
  policyRevision: "p1",
  choice: "choose",
  intentType: "walk",
  parameters: {},
  claimedOutcome: "completed",
  claimedRetryAt: 1,
  claimedEvidence: "invented",
} as const;
const primitives = [
  {
    primitiveId: "p1",
    primitiveType: "move",
    naturalKey: "effect:p1",
    parameters: {},
  },
  {
    primitiveId: "p2",
    primitiveType: "arrive",
    naturalKey: "effect:p2",
    parameters: {},
  },
];
const envelope = (patch: Partial<ActionEnvelope> = {}): ActionEnvelope =>
  ActionEnvelopeSchema.parse({
    schemaVersion: "rb2.action-envelope.v1",
    actionId: "a",
    requestId: "req",
    correlationId: "corr",
    realmId: "r",
    worldId: "w",
    actorId: 7,
    intentId: "i",
    opportunityId: "walk",
    actionType: "walk",
    primitivePlan: primitives,
    primitivePlanHash: hashPrimitivePlan(primitives),
    expectedPrimitiveIds: ["p1", "p2"],
    targetRefs: [],
    expectedRevisions: [{ ref: { type: "actor", id: "7" }, revision: 4 }],
    factSnapshotToken: "fact:4",
    capabilityId: "walk:v1",
    authorityEpoch: 2,
    idempotencyKey: "key:a",
    payloadHash: "a".repeat(64),
    attemptPolicy: {
      maxAttempts: 2,
      lifetimeExpiresAt: 999,
      retryScheduleMs: [1000],
    },
    budgetKey: "task:walk",
    compilerRevision: "c1",
    reducerRevision: "r1",
    ...patch,
  });
const unsignedObservation = (
  receipt: CommitReceipt,
  primitiveId = "p1",
  patch: Partial<ExecutionObservation> = {},
): ExecutionObservation =>
  ExecutionObservationSchema.parse({
    schemaVersion: "rb2.execution-observation.v1",
    observationId: `o:${primitiveId}`,
    actionId: receipt.actionId,
    primitiveId,
    primitivePlanHash: receipt.primitivePlanHash,
    attemptToken: receipt.attemptToken!,
    generation: receipt.generation,
    authorityEpoch: receipt.authorityEpoch,
    sourceNaturalKey: receipt.expectedPrimitiveNaturalKeys[primitiveId],
    sourceKind: "trusted_tool",
    evidenceHash: (primitiveId === "p1" ? "b" : "c").repeat(64),
    status: "succeeded",
    observedAt: 120,
    facts: {},
    ...patch,
  });
const context = (
  repo: IsolatedReceiptRepository,
  patch: Partial<{
    now: number;
    currentAggregateRevision: number;
    currentAuthorityEpoch: number;
  }> = {},
) => ({
  now: 1000,
  currentAggregateRevision: 4,
  currentAuthorityEpoch: 2,
  verifyAuthorityProof: (o: ExecutionObservation) => repo.verifies(o),
  ...patch,
});
const setup = () => {
  const repo = new IsolatedReceiptRepository();
  const admitted = repo.admit(envelope());
  if (admitted.disposition !== "accepted")
    throw new Error("fixture admission failed");
  return { repo, receipt: admitted.receipt };
};
const issued = (
  repo: IsolatedReceiptRepository,
  receipt: CommitReceipt,
  id: string,
  patch: Partial<ExecutionObservation> = {},
) =>
  repo.issueObservation(
    receipt,
    "tool:fixture:v1",
    unsignedObservation(receipt, id, patch),
  );

const matrix = JSON.parse(
  readFileSync(
    new URL("../fixtures/adversarial-transition-matrix.json", import.meta.url),
    "utf8",
  ),
) as {
  cases: Array<{
    id: string;
    operation: string;
    input: Record<string, any>;
    expected: Record<string, any>;
  }>;
};

function execute(row: (typeof matrix.cases)[number]): Record<string, unknown> {
  if (row.operation === "admit")
    return {
      disposition: admitIntent({ ...intent, ...row.input }, set, 150)
        .disposition,
    };
  if (row.operation === "l3")
    return {
      disposition: admitIntent(
        intent,
        {
          ...set,
          opportunities: [
            { ...opportunity, riskLevel: "L3", confirmation: "user" },
          ],
        },
        150,
      ).disposition,
    };
  const { repo, receipt } = setup();
  if (row.operation === "same_key_same_payload")
    return {
      disposition: repo.admit(envelope()).disposition,
      ...repo.counters,
    };
  if (row.operation === "same_key_different_payload")
    return {
      disposition: repo.admit(envelope(row.input)).disposition,
      ...repo.counters,
    };
  if (row.operation === "reduce") {
    const p1 = issued(repo, receipt, "p1");
    return {
      ...reduceActivityOutcome(
        receipt,
        [p1],
        context(repo, {
          currentAggregateRevision: row.input.contextRevision ?? 4,
          currentAuthorityEpoch: row.input.contextEpoch ?? 2,
        }),
      ),
      ...repo.counters,
    };
  }
  if (row.operation === "takeover") {
    const p1 = issued(repo, receipt, "p1");
    const next = repo.takeover(receipt.idempotencyKey);
    return {
      ...reduceActivityOutcome(next, [p1], context(repo)),
      generation: next.generation,
      ...repo.counters,
    };
  }
  if (row.operation === "unknown_reread") {
    const unknown = issued(repo, receipt, "p1", { status: "unknown" });
    const p2 = issued(repo, receipt, "p2");
    const first = reduceActivityOutcome(receipt, [unknown, p2], context(repo));
    repo.recordEffect(issued(repo, receipt, "p1"));
    repo.recordEffect(p2);
    const reread = repo.resolveUnknown(receipt)!;
    return {
      before: first.disposition,
      after: reduceActivityOutcome(receipt, reread, context(repo)).disposition,
      ...repo.counters,
    };
  }
  if (row.operation === "forged_trusted_kind")
    return {
      ...reduceActivityOutcome(
        receipt,
        [unsignedObservation(receipt, "p1", row.input)],
        context(repo),
      ),
      ...repo.counters,
    };
  if (row.operation === "wrong_natural_key")
    return {
      ...reduceActivityOutcome(
        receipt,
        [issued(repo, receipt, "p1", row.input)],
        context(repo),
      ),
      ...repo.counters,
    };
  if (row.operation === "complete_plan")
    return {
      ...reduceActivityOutcome(
        receipt,
        [issued(repo, receipt, "p1"), issued(repo, receipt, "p2")],
        context(repo),
      ),
      ...repo.counters,
    };
  if (row.operation === "fail_closed_primitive_matrix") {
    const p1 = issued(repo, receipt, "p1");
    const p2 = issued(repo, receipt, "p2");
    const duplicate = issued(repo, receipt, "p1");
    const variants: Record<string, ExecutionObservation[]> = {
      missing: [p1],
      duplicate: [p1, duplicate, p2],
      wrong_source: [
        p1,
        unsignedObservation(receipt, "p1", { sourceKind: "trusted_tool" }),
        p2,
      ],
      wrong_natural_key: [
        issued(repo, receipt, "p1", { sourceNaturalKey: "effect:wrong" }),
        p2,
      ],
      mixed_outcomes: [p1, issued(repo, receipt, "p2", { status: "partial" })],
    };
    const results = (row.input.variants as string[]).map((name) =>
      reduceActivityOutcome(receipt, variants[name]!, context(repo)),
    );
    return {
      dispositions: results.map((r) => r.disposition),
      completedCount: results.filter((r) => r.activityOutcome === "completed")
        .length,
      ...repo.counters,
    };
  }
  throw new Error(`unknown matrix operation ${row.operation}`);
}

describe("RB2 World–Actor contracts", () => {
  it("binds the envelope and receipt to exact primitive plan identity", () => {
    const valid = envelope();
    expect(
      hashPrimitivePlan([{ ...primitives[0]!, parameters: { a: 1, b: 2 } }]),
    ).toBe(
      hashPrimitivePlan([{ ...primitives[0]!, parameters: { b: 2, a: 1 } }]),
    );
    expect(
      ActionEnvelopeSchema.safeParse({
        ...valid,
        primitivePlanHash: "0".repeat(64),
      }).success,
    ).toBe(false);
    expect(
      ActionEnvelopeSchema.safeParse({ ...valid, expectedPrimitiveIds: ["p1"] })
        .success,
    ).toBe(false);
    const { receipt } = setup();
    expect(
      CommitReceiptSchema.safeParse({
        ...receipt,
        expectedPrimitiveNaturalKeys: { p1: "effect:p1" },
      }).success,
    ).toBe(false);
  });
  it("validates bounded model opportunities", () => {
    expect(AllowedTransitionSetSchema.parse(set).opportunities).toHaveLength(1);
    expect(
      DecisionOpportunitySchema.safeParse({ ...opportunity, riskLevel: "L0" })
        .success,
    ).toBe(false);
    expect(
      AllowedTransitionSetSchema.safeParse({
        ...set,
        maxOpportunities: 1,
        opportunities: [opportunity, { ...opportunity, opportunityId: "x" }],
      }).success,
    ).toBe(false);
    expect(IntentSchema.parse(intent).claimedOutcome).toBe("completed");
  });
  it.each(matrix.cases)("executes $id $operation", (row) => {
    const actual = execute(row);
    for (const [key, value] of Object.entries(row.expected))
      expect(actual[key], `${row.id}.${key}`).toEqual(value);
  });
  it("rejects forged or tampered repository proofs even when trusted kind is claimed", () => {
    const { repo, receipt } = setup();
    const genuine = issued(repo, receipt, "p1");
    expect(repo.verifies(genuine)).toBe(true);
    expect(repo.verifies({ ...genuine, status: "partial" })).toBe(false);
    expect(() =>
      repo.issueObservation(
        receipt,
        "not-allowlisted",
        unsignedObservation(receipt),
      ),
    ).toThrow("not authority-capable");
  });
});
