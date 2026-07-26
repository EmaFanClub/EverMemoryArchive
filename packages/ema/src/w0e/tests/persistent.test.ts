import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import { MongoPersistentMutationRepository, W0E_COLLECTIONS } from "../mongo-persistent-repository";

let rs: MongoMemoryReplSet, client: MongoClient, repo: MongoPersistentMutationRepository;
beforeAll(async () => {
  rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  client = new MongoClient(rs.getUri()); await client.connect();
  repo = new MongoPersistentMutationRepository(client, "w0e_isolated_test");
}, 120_000);
afterAll(async () => { await client?.close(); await rs?.stop(); }, 120_000);

describe("isolated persistent W0E repository", () => {
  it("defaults dry-run and applies additive migration idempotently only while sandbox is empty", async () => {
    expect((await repo.migrate()).dryRun).toBe(true);
    expect((await repo.migrate({ apply: true })).applicable).toBe(true);
    await expect(repo.migrate({ apply: true })).resolves.toMatchObject({ dryRun: false, applicable: true });
  });
  it("has one cross-client natural-key winner and conflicts a different payload", async () => {
    const input = { realmId: "r", worldId: "w", idempotencyKey: "k", payloadHash: "same" };
    const results = await Promise.all(Array.from({ length: 100 }, () => repo.admit(input)));
    expect(results.filter(x => x.winner)).toHaveLength(1);
    expect(new Set(results.map(x => x.actionId)).size).toBe(1);
    await expect(repo.admit({ ...input, payloadHash: "different" })).rejects.toMatchObject({ reasonCode: "IDEMPOTENCY_PAYLOAD_CONFLICT" });
  });
  it("does not charge retry budget before retryAt and fences an expired old worker", async () => {
    const admitted = await repo.admit({ realmId: "r", worldId: "w", idempotencyKey: "retry", payloadHash: "h" });
    const first = await repo.claim(admitted.actionId, new Date(1000), 100, 2); expect(first).toBeTruthy();
    await repo.failRetryable(admitted.actionId, first!.token, new Date(2000));
    expect(await repo.claim(admitted.actionId, new Date(1500), 100, 2)).toBeUndefined();
    const second = await repo.claim(admitted.actionId, new Date(2000), 100, 2); expect(second?.attemptCount).toBe(2);
    await expect(repo.heartbeat(admitted.actionId, first!.token, new Date(2001), 100)).rejects.toMatchObject({ reasonCode: "FENCE_LOST" });
  });
  it("resolves unknown commit and restart from durable natural keys without duplicate events", async () => {
    const admitted = await repo.admit({ realmId: "r", worldId: "w", idempotencyKey: "unknown", payloadHash: "h" });
    await expect(repo.commitFixture(admitted.actionId, [{ fact: 1 }], "unknown_after_commit")).rejects.toMatchObject({ reasonCode: "UNKNOWN_TRANSACTION_COMMIT_RESULT" });
    const restarted = new MongoPersistentMutationRepository(client, "w0e_isolated_test");
    await expect(restarted.resolveFixtureCommit(admitted.actionId)).resolves.toEqual({ actionId: admitted.actionId, eventCount: 1 });
    await restarted.commitFixture(admitted.actionId, [{ fact: 1 }]);
    expect(await restarted.db.collection(W0E_COLLECTIONS.events).countDocuments({ actionId: admitted.actionId })).toBe(1);
    const before = await restarted.db.collection(W0E_COLLECTIONS.events).countDocuments();
    await expect(restarted.commitFixture(admitted.actionId, [{ fact: 2 }], "before_commit")).rejects.toMatchObject({ reasonCode: "INJECTED_CRASH" });
    expect(await restarted.db.collection(W0E_COLLECTIONS.events).countDocuments()).toBe(before);
  });
  it("atomically enforces attempt/token/retrieval/context/money ledgers across failures", async () => {
    const base = { task: "t", actor: 1, world: "w", global: "g", day: "2026-07-25", kind: "text" as const };
    await repo.chargeProviderAttempt({ ...base, inputTokens: 2_000, outputTokens: 500, retrievalTokens: 1_000, contextItems: 10, failureType: "timeout" });
    await repo.chargeProviderAttempt({ ...base, inputTokens: 2_000, outputTokens: 500, retrievalTokens: 1_000, contextItems: 10, failureType: "schema_invalid" });
    await expect(repo.chargeProviderAttempt({ ...base, failureType: "evaluator" })).rejects.toMatchObject({ reasonCode: "BUDGET_EXHAUSTED" });
    await expect(repo.chargeProviderAttempt({ ...base, task: "money", monetaryMicros: 1 })).rejects.toMatchObject({ reasonCode: "BUDGET_EXHAUSTED" });
    const ledgers = await repo.db.collection(W0E_COLLECTIONS.budgets).find({ subject: "t", window: "lifetime" }).toArray();
    expect(Object.fromEntries(ledgers.map((x) => [x.dimension, x.used]))).toMatchObject({ task: 2, input_tokens: 4_000, output_tokens: 1_000, retrieval_tokens: 2_000, context_items: 20 });
    expect(await repo.providerAuditCount()).toBe(2);
  });
  it("persists independent four-dimensional state and reconciles nonempty backlog with zero provider audit", async () => {
    await repo.createOperation("op");
    await repo.transition("op", "domainFact", "not_committed", "committed");
    await repo.transition("op", "narrativeArtifact", "not_generated", "failed");
    const op = await repo.db.collection(W0E_COLLECTIONS.operations).findOne({ actionId: "op" });
    expect(op).toMatchObject({ domainFact: "committed", narrativeArtifact: "failed", outboxResponsibility: "not_enqueued", platformDelivery: "not_requested" });
    const before = await repo.providerAuditCount();
    await repo.db.collection(W0E_COLLECTIONS.outbox).insertMany(Array.from({ length: 100 }, (_, i) => ({ projector: "knowledge", sourceEventId: `e${i}`, cursor: i, state: "queued" })));
    let processed = 0; for (let i = 0; i < 5; i++) processed += (await repo.reconcile(20)).processed;
    expect(processed).toBe(100); expect(await repo.providerAuditCount()).toBe(before);
    expect(await repo.db.collection(W0E_COLLECTIONS.checkpoints).findOne({ projector: "knowledge" })).toMatchObject({ cursor: 99 });
  });
  it("serializes two independent repositories over 20 continuous-backlog races without false gaps", async () => {
    const clientB = new MongoClient(rs.getUri());
    await clientB.connect();
    const repoB = new MongoPersistentMutationRepository(clientB, "w0e_isolated_test");
    try {
      for (let trial = 0; trial < 20; trial++) {
        const projector = `dual-repo-${trial}`;
        await repo.db.collection(W0E_COLLECTIONS.outbox).insertMany(Array.from({ length: 20 }, (_, cursor) => ({
          projector, sourceEventId: `${projector}-${cursor}`, cursor, actorIds: [1000 + trial],
          policyRevision: 1, body: { trial, cursor }, state: "queued",
        })));
        const [a, b] = await Promise.all([repo.reconcile(20), repoB.reconcile(20)]);
        expect(a.needsAttention + b.needsAttention).toBe(0);
        expect(await repo.db.collection(W0E_COLLECTIONS.outbox).countDocuments({ projector, state: "needs_attention" })).toBe(0);
        expect(await repo.db.collection(W0E_COLLECTIONS.outbox).countDocuments({ projector, state: "dispatched" })).toBe(20);
        expect(await repo.db.collection(W0E_COLLECTIONS.knowledge).countDocuments({ actorId: 1000 + trial })).toBe(20);
        expect(await repo.db.collection(W0E_COLLECTIONS.checkpoints).findOne({ projector })).toMatchObject({ cursor: 19 });
      }
    } finally {
      await clientB.close();
    }
  }, 120_000);
  it("defers a continuous successor behind a live competing claim instead of declaring a gap", async () => {
    await repo.db.collection(W0E_COLLECTIONS.outbox).insertMany([
      { projector: "live-race", sourceEventId: "live-race-0", cursor: 0, state: "claimed", token: "other-repo", leaseUntil: new Date(Date.now() + 60_000) },
      { projector: "live-race", sourceEventId: "live-race-1", cursor: 1, state: "queued" },
    ]);
    expect(await repo.reconcile(20)).toMatchObject({ processed: 0, needsAttention: 0, deferred: 1 });
    expect(await repo.db.collection(W0E_COLLECTIONS.outbox).findOne({ sourceEventId: "live-race-1" })).toMatchObject({ state: "queued" });
  });
  it("recovers an expired projection claim after repository restart without provider work", async () => {
    await repo.db.collection(W0E_COLLECTIONS.outbox).insertOne({
      projector: "restart", sourceEventId: "restart-0", cursor: 0, actorIds: [5],
      policyRevision: 1, body: { durable: true }, state: "claimed", token: "dead-worker",
      leaseUntil: new Date(1_000),
    });
    const restarted = new MongoPersistentMutationRepository(client, "w0e_isolated_test");
    expect(await restarted.reconcile(20, new Date(2_000))).toMatchObject({ processed: 1, providerAttempts: 0 });
    expect(await restarted.db.collection(W0E_COLLECTIONS.knowledge).countDocuments({ actorId: 5, sourceEventId: "restart-0" })).toBe(1);
    expect(await restarted.db.collection(W0E_COLLECTIONS.checkpoints).findOne({ projector: "restart" })).toMatchObject({ cursor: 0 });
  });
  it("projects Knowledge only to authorized actors and stops at a durable cursor gap", async () => {
    await repo.db.collection(W0E_COLLECTIONS.outbox).insertMany([
      { projector: "privacy", sourceEventId: "private-0", cursor: 0, actorIds: [7], policyRevision: 4, body: { secret: true }, state: "queued" },
      { projector: "privacy", sourceEventId: "private-2", cursor: 2, actorIds: [8], policyRevision: 4, body: { skipped: true }, state: "queued" },
    ]);
    expect(await repo.reconcile(20)).toMatchObject({ processed: 1, needsAttention: 1, providerAttempts: 0 });
    expect(await repo.db.collection(W0E_COLLECTIONS.knowledge).find({ sourceEventId: "private-0" }).toArray()).toEqual([
      expect.objectContaining({ actorId: 7, sourceEventId: "private-0", policyRevision: 4 }),
    ]);
    expect(await repo.db.collection(W0E_COLLECTIONS.knowledge).countDocuments({ actorId: 8 })).toBe(0);
    expect(await repo.db.collection(W0E_COLLECTIONS.checkpoints).findOne({ projector: "privacy" })).toMatchObject({ cursor: 0 });
    expect(await repo.db.collection(W0E_COLLECTIONS.outbox).findOne({ sourceEventId: "private-2" })).toMatchObject({ state: "needs_attention", reason: "cursor_gap", expectedCursor: 1 });
  });
});
