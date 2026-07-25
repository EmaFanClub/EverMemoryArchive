import { describe, expect, test } from "vitest";
import {
  authorizeW0ARead,
  w0aCapabilitySchema,
  w0aErrorEnvelopeSchema,
  w0aLineageEdgeSchema,
  w0aPageSchema,
  w0aQuerySchema,
  w0aStreamEventSchema,
} from "./w0a-read-contract";

const scope = {
  ownerId: "owner-1",
  realmId: "realm-1",
  worldId: "world-1",
  actorId: "actor-a",
  subject: { kind: "actor" as const, id: "actor-a" },
};
const requester = {
  kind: "actor_runtime" as const,
  principalId: "runtime-a",
  ownerId: "owner-1",
  actorId: "actor-a",
};
const capability = {
  capabilityId: "cap-1",
  principalId: "runtime-a",
  resource: "actor_knowledge" as const,
  actions: ["list" as const],
  ownerId: "owner-1",
  realmId: "realm-1",
  worldId: "world-1",
  actorId: "actor-a",
  subjectKind: "actor" as const,
  subjectId: "actor-a",
  authorityEpoch: 4,
  privacyRevision: 7,
};
const snapshot = {
  asOf: "2026-07-25T12:00:00.000Z",
  capturedAt: "2026-07-25T12:00:01.000Z",
  sourceEventId: "event-1",
  factSnapshotToken: "snapshot-token-0001",
  staleness: { state: "fresh" as const },
};

describe("W0A authorization contract", () => {
  test("allows only a fully bound operation-scoped capability", () => {
    expect(w0aCapabilitySchema.parse(capability)).toEqual(capability);
    expect(
      authorizeW0ARead({
        requester,
        scope,
        resource: "actor_knowledge",
        action: "list",
        capability,
        currentAuthorityEpoch: 4,
        currentPrivacyRevision: 7,
      }),
    ).toEqual({ allowed: true });
  });

  test.each([
    [
      "cross actor",
      {
        ...scope,
        actorId: "actor-b",
        subject: { kind: "actor" as const, id: "actor-b" },
      },
      capability,
      "ACTOR_ISOLATION_REQUIRED",
    ],
    [
      "cross realm",
      scope,
      { ...capability, realmId: "realm-2" },
      "CAPABILITY_SCOPE_MISMATCH",
    ],
    ["missing capability", scope, undefined, "CAPABILITY_REQUIRED"],
    ["old authority", scope, capability, "AUTHORITY_EPOCH_STALE", 5],
  ])(
    "fails closed for %s",
    (_name, candidateScope, candidateCapability, reasonCode, epoch = 4) => {
      expect(
        authorizeW0ARead({
          requester,
          scope: candidateScope,
          resource: "actor_knowledge",
          action: "list",
          capability: candidateCapability,
          currentAuthorityEpoch: epoch,
          currentPrivacyRevision: 7,
        }),
      ).toEqual({ allowed: false, reasonCode });
    },
  );

  test("fails closed for W8 multi-participant shape before any query", () => {
    expect(
      w0aQuerySchema.safeParse({
        filter: {},
        limit: 25,
        actorIds: ["actor-a", "actor-b"],
      }).success,
    ).toBe(false);
  });
});

describe("W0A query and DTO contract", () => {
  test("bounds pagination and rejects unknown filters", () => {
    expect(w0aQuerySchema.parse({}).limit).toBe(25);
    expect(w0aQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(
      w0aQuerySchema.safeParse({ filter: { actorId: "actor-b" } }).success,
    ).toBe(false);
  });

  test("distinguishes committed facts, subjective experience, proposals and degraded states", () => {
    const kinds = [
      {
        kind: "committed_fact",
        resourceKind: "canonical_event",
        id: "fact-1",
        revision: 1,
        snapshot,
        committedAt: snapshot.asOf,
        factType: "arrival",
        payload: {},
      },
      {
        kind: "subjective_experience",
        resourceKind: "subjective_experience",
        id: "exp-1",
        revision: 1,
        snapshot,
        actorId: "actor-a",
        sourceKnowledgeIds: ["knowledge-1"],
        involvement: "observer",
        appraisal: { valence: 0.2, arousal: 0.3, novelty: 0.4, agency: 0.5 },
      },
      {
        kind: "proposal",
        resourceKind: "proposal",
        id: "proposal-1",
        revision: 1,
        snapshot,
        proposalType: "visit",
        status: "pending",
        proposedPayload: {},
      },
      { kind: "unknown", reasonCode: "NOT_OBSERVED", snapshot },
      { kind: "stale", reasonCode: "PROJECTION_LAG", snapshot },
      { kind: "failed", reasonCode: "INTERNAL_READ_FAILED", retryable: true },
    ];
    expect(
      w0aPageSchema
        .parse({ data: kinds, page: { nextCursor: null, limit: 25 }, snapshot })
        .data.map((item) => item.kind),
    ).toEqual(kinds.map((item) => item.kind));
  });
});

describe("W0A one-way lineage", () => {
  test("accepts Event to Knowledge to Experience downstream edges", () => {
    expect(
      w0aLineageEdgeSchema.safeParse({
        sourceKind: "canonical_event",
        sourceId: "event-1",
        targetKind: "actor_knowledge",
        targetId: "knowledge-1",
        sourceRevision: 1,
      }).success,
    ).toBe(true);
    expect(
      w0aLineageEdgeSchema.safeParse({
        sourceKind: "actor_knowledge",
        sourceId: "knowledge-1",
        targetKind: "subjective_experience",
        targetId: "experience-1",
        sourceRevision: 1,
      }).success,
    ).toBe(true);
  });

  test("rejects reverse authority from memory to event", () => {
    expect(
      w0aLineageEdgeSchema.safeParse({
        sourceKind: "memory",
        sourceId: "memory-1",
        targetKind: "canonical_event",
        targetId: "event-1",
        sourceRevision: 1,
      }).success,
    ).toBe(false);
  });
});

describe("W0A SSE and errors", () => {
  test("invalidation events cannot carry private fact payloads", () => {
    const event = {
      type: "invalidation",
      eventId: "stream-event-0001",
      emittedAt: snapshot.capturedAt,
      factSnapshotToken: snapshot.factSnapshotToken,
      scope,
      resourceKind: "actor_knowledge",
      revision: 2,
      hint: "refetch_page",
    };
    expect(w0aStreamEventSchema.safeParse(event).success).toBe(true);
    expect(
      w0aStreamEventSchema.safeParse({ ...event, payload: { secret: true } })
        .success,
    ).toBe(false);
  });

  test("gap is terminal for incrementals and requires resync", () => {
    expect(
      w0aStreamEventSchema.parse({
        type: "gap",
        eventId: "stream-event-0002",
        emittedAt: snapshot.capturedAt,
        factSnapshotToken: snapshot.factSnapshotToken,
        reasonCode: "STREAM_GAP",
        resync: "required",
      }).resync,
    ).toBe("required");
  });

  test("uses a stable error envelope and closed reason vocabulary", () => {
    expect(
      w0aErrorEnvelopeSchema.safeParse({
        error: {
          code: "W0A_READ_ERROR",
          reasonCode: "MULTI_PARTICIPANT_NOT_AVAILABLE",
          message: "W8 is not enabled",
          retryable: false,
          requestId: "req-1",
        },
      }).success,
    ).toBe(true);
    expect(
      w0aErrorEnvelopeSchema.safeParse({
        error: {
          code: "oops",
          reasonCode: "NEW_RANDOM_CODE",
          message: "x",
          retryable: false,
          requestId: "req-1",
        },
      }).success,
    ).toBe(false);
  });
});
