import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoClient } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  LIFE_ACTIVITY_FACT_COLLECTIONS,
  MongoLifeActivityFactAuthority,
  type CommitActivityOutcome,
} from "../activity-fact-authority";

let rs: MongoMemoryReplSet;
let client: MongoClient;
let authority: MongoLifeActivityFactAuthority;
let currentOwnerId = 7;
let verifiedWithSession = false;
const scope = {
  realmId: "realm",
  worldId: "world",
  ownerId: 7,
  actorId: 11,
  bindingRevision: 1,
  bindingToken: "trusted-binding-token",
};
const commit = (
  activityId: number,
  outcome: CommitActivityOutcome["outcome"] = "completed",
): CommitActivityOutcome => ({
  ...scope,
  activityId,
  executionKey: `token-${activityId}`,
  generation: 1,
  attemptNumber: 1,
  occurredAt: 1_700_000_000_000 + activityId,
  outcome,
  summary: `${outcome} ${activityId}`,
  ...(outcome === "partial" || outcome === "rescheduled"
    ? { nextAttemptAt: 1_700_001_000_000 + activityId }
    : {}),
  privacy: "owner_visible",
  authorityEpoch: 2,
  privacyRevision: 3,
});
async function running(activityId: number) {
  await authority.db.collection("life_activities").insertOne({
    id: activityId,
    actorId: scope.actorId,
    status: "running",
    executionKey: `token-${activityId}`,
    activityGeneration: 1,
    leaseExpiresAt: 1_800_000_000_000,
  });
}

beforeAll(async () => {
  rs = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  client = new MongoClient(rs.getUri());
  await client.connect();
  authority = new MongoLifeActivityFactAuthority(
    client,
    "life_fact_test",
    "isolated-test-secret-key",
    {
      verifyCurrentScope: async (candidate, session) => {
        verifiedWithSession ||= session !== undefined;
        return (
          candidate.realmId === scope.realmId &&
          candidate.worldId === scope.worldId &&
          candidate.actorId === scope.actorId &&
          candidate.ownerId === currentOwnerId &&
          candidate.bindingRevision === scope.bindingRevision
        );
      },
    },
  );
}, 120_000);
afterAll(async () => {
  await client?.close();
  await rs?.stop();
}, 120_000);

describe("committed LifeActivity fact authority", () => {
  it("supports idempotent dry-run/apply migration", async () => {
    expect(await authority.migrate()).toMatchObject({
      dryRun: true,
      applicable: true,
    });
    expect(await authority.migrate({ apply: true })).toMatchObject({
      dryRun: false,
      applicable: true,
    });
    await expect(authority.migrate({ apply: true })).resolves.toMatchObject({
      dryRun: false,
      applicable: true,
    });
    await authority.setReadControl(scope, {
      authorityEpoch: 2,
      privacyRevision: 3,
    });
  });

  it.each(["completed", "partial", "rescheduled", "not_achieved"] as const)(
    "atomically commits and projects %s",
    async (outcome) => {
      const id = { completed: 1, partial: 2, rescheduled: 3, not_achieved: 4 }[
        outcome
      ];
      await running(id);
      const result = await authority.commitOutcome(commit(id, outcome));
      expect(result.replayed).toBe(false);
      expect(verifiedWithSession).toBe(true);
      expect(
        await authority.db
          .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
          .findOne({ eventId: result.eventId }),
      ).not.toHaveProperty("executionKey");
      expect(
        (await authority.commitOutcome(commit(id, outcome))).replayed,
      ).toBe(true);
      expect(await authority.projectKnowledge()).toBeGreaterThan(0);
      const page = await authority.readVerifiedFacts({
        ...scope,
        requester: { kind: "actor", actorId: 11, ownerId: 7 },
        authorityEpoch: 2,
        privacyRevision: 3,
      });
      expect(
        page.facts.some(
          (fact) => fact.eventId === result.eventId && fact.outcome === outcome,
        ),
      ).toBe(true);
      expect(
        authority.verifySnapshotToken(page.snapshot.factSnapshotToken),
      ).toMatchObject({ actorId: 11, authorityEpoch: 2 });
    },
  );

  it("binds immutable scope revision/token inside the commit transaction", async () => {
    await running(40);
    const altered = { ...commit(40), bindingToken: "different-binding-token" };
    await expect(authority.commitOutcome(altered)).rejects.toMatchObject({
      code: "CURRENT_ACTIVITY_SCOPE_NOT_VERIFIED",
    });
    expect(
      await authority.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
        .countDocuments({ activityId: 40 }),
    ).toBe(0);
    expect(
      (await authority.db.collection("life_activities").findOne({ id: 40 }))
        ?.status,
    ).toBe("running");
  });

  it("aborts event, outbox and cursor atomically when the activity fence fails", async () => {
    const beforeEvents = await authority.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
      .countDocuments();
    const beforeOutbox = await authority.db
      .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox)
      .countDocuments();
    await expect(authority.commitOutcome(commit(500))).rejects.toMatchObject({
      code: "ACTIVITY_COMMIT_FENCE_LOST",
    });
    expect(
      await authority.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
        .countDocuments(),
    ).toBe(beforeEvents);
    expect(
      await authority.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.outbox)
        .countDocuments(),
    ).toBe(beforeOutbox);
    expect(
      await authority.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.cursors)
        .findOne({ realmId: scope.realmId, worldId: scope.worldId }),
    ).toMatchObject({ cursor: 4 });
  });

  it("has one concurrent commit and restart-safe projection", async () => {
    await running(5);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => authority.commitOutcome(commit(5))),
    );
    expect(new Set(results.map((x) => x.eventId)).size).toBe(1);
    const restarted = new MongoLifeActivityFactAuthority(
      client,
      "life_fact_test",
      "isolated-test-secret-key",
      {
        verifyCurrentScope: async (candidate) =>
          candidate.realmId === scope.realmId &&
          candidate.worldId === scope.worldId &&
          candidate.actorId === scope.actorId &&
          candidate.ownerId === currentOwnerId,
      },
    );
    await restarted.projectKnowledge();
    expect(
      await restarted.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.events)
        .countDocuments({ activityId: 5 }),
    ).toBe(1);
    expect(
      await restarted.db
        .collection(LIFE_ACTIVITY_FACT_COLLECTIONS.knowledge)
        .countDocuments({ actorId: 11, sourceEventId: results[0]!.eventId }),
    ).toBe(1);
  });

  it("fails closed for old mutable rows and wrong owner/world", async () => {
    await authority.db.collection("life_activities").insertOne({
      id: 99,
      actorId: 11,
      status: "completed",
      result: "legacy claim",
    });
    const page = await authority.readVerifiedFacts({
      ...scope,
      requester: { kind: "owner", ownerId: 7 },
      authorityEpoch: 2,
      privacyRevision: 3,
    });
    expect(page.facts.some((x) => x.activityId === 99)).toBe(false);
    await expect(
      authority.readVerifiedFacts({
        ...scope,
        worldId: "other",
        requester: { kind: "owner", ownerId: 7 },
        authorityEpoch: 2,
        privacyRevision: 3,
      }),
    ).rejects.toMatchObject({ code: "CURRENT_ACTIVITY_SCOPE_NOT_VERIFIED" });
  });

  it("enforces privacy, correction, invalidation and as-of", async () => {
    await running(6);
    const privateEvent = await authority.commitOutcome({
      ...commit(6),
      privacy: "actor_private",
    });
    await authority.projectKnowledge();
    const owner = await authority.readVerifiedFacts({
      ...scope,
      requester: { kind: "owner", ownerId: 7 },
      authorityEpoch: 2,
      privacyRevision: 3,
    });
    expect(owner.facts.some((x) => x.eventId === privateEvent.eventId)).toBe(
      false,
    );
    const correctionInput = {
      ...scope,
      sourceEventId: privateEvent.eventId,
      state: "corrected" as const,
      summary: "corrected",
      authorityEpoch: 2,
      privacyRevision: 3,
      at: 1_700_000_100_000,
    };
    const correctionId = await authority.reviseEvent(correctionInput);
    expect(await authority.reviseEvent(correctionInput)).toBe(correctionId);
    await expect(
      authority.reviseEvent({ ...correctionInput, summary: "conflicting" }),
    ).rejects.toMatchObject({ code: "ACTIVITY_REVISION_IDEMPOTENCY_CONFLICT" });
    const actor = await authority.readVerifiedFacts({
      ...scope,
      requester: { kind: "actor", actorId: 11, ownerId: 7 },
      authorityEpoch: 2,
      privacyRevision: 3,
      asOf: 1_700_000_200_000,
    });
    expect(
      actor.facts.find((x) => x.eventId === privateEvent.eventId)?.summary,
    ).toBe("corrected");
    await authority.reviseEvent({
      ...scope,
      sourceEventId: privateEvent.eventId,
      state: "invalidated",
      authorityEpoch: 2,
      privacyRevision: 3,
      at: 1_700_000_300_000,
    });
    const invalidated = await authority.readVerifiedFacts({
      ...scope,
      requester: { kind: "actor", actorId: 11, ownerId: 7 },
      authorityEpoch: 2,
      privacyRevision: 3,
      asOf: 1_700_000_400_000,
    });
    expect(
      invalidated.facts.some((x) => x.eventId === privateEvent.eventId),
    ).toBe(false);
  });

  it("revocation and privacy revision fail closed", async () => {
    await authority.setReadControl(scope, {
      authorityEpoch: 2,
      privacyRevision: 4,
      revoked: true,
    });
    await expect(
      authority.readVerifiedFacts({
        ...scope,
        requester: { kind: "actor", actorId: 11, ownerId: 7 },
        authorityEpoch: 2,
        privacyRevision: 3,
      }),
    ).rejects.toMatchObject({ code: "FACT_AUTHORITY_SCOPE_STALE_OR_REVOKED" });
    currentOwnerId = 8;
    await expect(
      authority.readVerifiedFacts({
        ...scope,
        requester: { kind: "owner", ownerId: 7 },
        authorityEpoch: 2,
        privacyRevision: 4,
      }),
    ).rejects.toMatchObject({ code: "CURRENT_ACTIVITY_SCOPE_NOT_VERIFIED" });
  });
});
