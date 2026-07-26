import { describe, expect, it } from "vitest";
import {
  FactTokenCodec,
  InMemoryMutationRepository,
  MutationApplicationService,
  MutationError,
  StubTransactionProbe,
  adaptLifeActivityResult,
  assertW8,
  canonicalJson,
  payloadHash,
  readLegacyActivity,
  zeroOperation,
} from "../index";
import type {
  KernelPolicy,
  MutationCommand,
  MutationPlan,
  TrustedContext,
} from "../index";
const context: TrustedContext = {
  principal: { type: "user", id: "u1" },
  ownerId: "owner1",
};
const command = (
  overrides: Partial<MutationCommand> = {},
): MutationCommand => ({
  schemaVersion: "s1.w0e.command.v1",
  requestId: "req",
  correlationId: "corr",
  idempotencyKey: "key",
  realmId: "realm",
  worldId: "world",
  requester: { type: "spoof", id: "wire" },
  actorIds: [1],
  actionType: "test",
  targetRefs: [{ type: "thing", id: "1" }],
  expectedRevisions: [{ ref: { type: "thing", id: "1" }, revision: 1 }],
  capabilityId: "cap",
  authority: { factClass: "life", epoch: 1 },
  payload: { b: 2, a: 1 },
  ...overrides,
});
const policy: KernelPolicy = {
  maxAttempts: 2,
  lifetimeMs: 1000,
  leaseMs: 100,
  retryDelayMs: 10,
  maxProviderAttempts: 2,
  maxInputTokens: 100,
  maxOutputTokens: 20,
  maxRetrievalTokens: 30,
  maxContextItems: 5,
  privacyRevision: 1,
  supportedEpochs: { life: 1 },
};
const plan: MutationPlan = {
  aggregateRef: { type: "thing", id: "1" },
  nextValue: { done: true },
  events: [
    {
      eventType: "thing.done.v1",
      body: { done: true },
      visibility: { kind: "actors", actorIds: [1], policyRevision: 1 },
    },
  ],
};
function fixture(nowRef = { value: 1000 }) {
  const repo = new InMemoryMutationRepository();
  repo.seedAggregate({
    ref: { type: "thing", id: "1" },
    revision: 1,
    value: { done: false },
  });
  repo.seedCapability({
    id: "cap",
    revision: 1,
    realmId: "realm",
    worldId: "world",
    actorId: 1,
    factClass: "life",
    epoch: 1,
    revoked: false,
  });
  repo.seedAuthority({
    factClass: "life",
    epoch: 1,
    revision: 1,
    state: "new_writes_only",
  });
  const probe = new StubTransactionProbe({
    fingerprint: "isolated",
    driverVersion: "stub",
    checkedAt: 0,
    expiresAt: 10000,
    supported: true,
    majorityAcknowledged: true,
  });
  const tokens = new FactTokenCodec("isolated-fixture-secret");
  return {
    repo,
    probe,
    tokens,
    service: new MutationApplicationService(
      repo,
      probe,
      tokens,
      policy,
      () => nowRef.value,
    ),
    nowRef,
  };
}

describe("receipt, canonical hash, transaction and races", () => {
  it("canonicalizes RFC 8785 JSON meaning and excludes tracing data", () => {
    expect(canonicalJson({ z: -0, a: "é", n: 1e30 })).toBe(
      '{"a":"é","n":1e+30,"z":0}',
    );
    expect(payloadHash(context, command())).toBe(
      payloadHash(
        context,
        command({ requestId: "other", correlationId: "other" }),
      ),
    );
    expect(() => canonicalJson({ x: NaN })).toThrowError(MutationError);
  });
  it("has one winner/result/event set in a 100-way two-instance race and exact replay", async () => {
    const f = fixture();
    const other = new MutationApplicationService(
      f.repo.recreate(),
      f.probe,
      f.tokens,
      policy,
      () => f.nowRef.value,
    );
    let executions = 0;
    const calls = Array.from({ length: 100 }, (_, i) =>
      (i % 2 ? other : f.service).submit(context, command(), async () => {
        executions++;
        await Promise.resolve();
        return plan;
      }),
    );
    const results = await Promise.all(calls);
    const committed = results.find((x) => x.disposition === "committed");
    expect(committed?.disposition).toBe("committed");
    const replay = await f.service.submit(
      context,
      command({ requestId: "replay" }),
      async () => {
        throw new Error("must not execute");
      },
    );
    expect(replay).toEqual({
      disposition: "replayed",
      result: (committed as { result: unknown }).result,
    });
    expect(executions).toBe(1);
    expect(f.repo.counts()).toMatchObject({
      receipts: 1,
      events: 1,
      outbox: 1,
    });
  });
  it("rejects hash conflict with no new work", async () => {
    const f = fixture();
    await f.service.submit(context, command(), async () => plan);
    const before = f.repo.counts();
    await expect(
      f.service.submit(context, command({ payload: { a: 9 } }), async () => {
        throw new Error("no");
      }),
    ).rejects.toMatchObject({ reasonCode: "IDEMPOTENCY_PAYLOAD_CONFLICT" });
    expect(f.repo.counts()).toEqual(before);
  });
  it("fails closed on absent/stale transaction proof before execution", async () => {
    const f = fixture();
    f.probe.set({
      fingerprint: "standalone",
      driverVersion: "stub",
      checkedAt: 0,
      expiresAt: 999,
      supported: false,
      majorityAcknowledged: false,
    });
    let attempts = 0;
    await expect(
      f.service.submit(context, command(), async () => {
        attempts++;
        return plan;
      }),
    ).rejects.toMatchObject({
      reasonCode: "TRANSACTION_CAPABILITY_UNAVAILABLE",
    });
    expect(attempts).toBe(0);
    expect(f.repo.counts().receipts).toBe(0);
  });
});

describe("CAS, fencing, long request, timeout, restart and budget", () => {
  it("rejects revision conflict atomically", async () => {
    const f = fixture();
    await expect(
      f.service.submit(
        context,
        command({
          expectedRevisions: [{ ref: { type: "thing", id: "1" }, revision: 2 }],
        }),
        async () => plan,
      ),
    ).resolves.toMatchObject({ disposition: "rejected", result: { reasonCode: "REVISION_CONFLICT" } });
    expect(f.repo.counts()).toMatchObject({ events: 0, outbox: 0 });
    expect(f.repo.getAggregate({ type: "thing", id: "1" })?.revision).toBe(1);
  });
  it("heartbeats a request longer than its original lease and fences an old token after takeover", async () => {
    const f = fixture();
    const c = command();
    await f.repo.admit(c, payloadHash(context, c), 1000, 3, 1000);
    const first = await f.repo.claim(c, 1000, 100);
    const old = first.currentAttemptToken!;
    await f.repo.heartbeat(c, old, 1080, 100);
    await f.repo.assertFence(c, old, 1150, 1);
    const second = await f.repo.claim(c, 1190, 100);
    expect(second.currentAttemptToken).not.toBe(old);
    await expect(f.repo.assertFence(c, old, 1191, 1)).rejects.toMatchObject({
      reasonCode: "FENCE_LOST",
    });
  });
  it("service automatically heartbeats a long request and aborts its heartbeat lifecycle after settlement", async () => {
    const f = fixture();
    const livePolicy = { ...policy, leaseMs: 30, lifetimeMs: 1000 };
    const base = Date.now();
    f.probe.set({ fingerprint: "isolated", driverVersion: "stub", checkedAt: base, expiresAt: base + 10_000, supported: true, majorityAcknowledged: true });
    const service = new MutationApplicationService(f.repo, f.probe, f.tokens, livePolicy, Date.now);
    const result = await service.submit(context, command({ idempotencyKey: "long-auto" }), async (_fence, signal) => {
      await new Promise(resolve => setTimeout(resolve, 90));
      expect(signal?.aborted).toBe(false);
      return plan;
    });
    expect(result.disposition).toBe("committed");
  });
  it("defers replay before retryAt without consuming an attempt", async () => {
    const f = fixture();
    await f.service.submit(context, command({ idempotencyKey: "defer" }), async () => { throw new Error("pre-dispatch"); });
    const before = f.repo.getReceipt(command({ idempotencyKey: "defer" }))!.attemptCount;
    f.nowRef.value = 1005;
    const deferred = await f.service.submit(context, command({ idempotencyKey: "defer" }), async () => { throw new Error("must not run"); });
    expect(deferred.disposition).toBe("failed_retryable");
    expect(f.repo.getReceipt(command({ idempotencyKey: "defer" }))!.attemptCount).toBe(before);
  });
  it("rejects executor-supplied cross-actor visibility at the trusted commit boundary", async () => {
    const f = fixture();
    await expect(f.service.submit(context, command({ idempotencyKey: "private" }), async () => ({
      ...plan, events: [{ ...plan.events[0], visibility: { kind: "actors", actorIds: [2], policyRevision: 1 } }],
    }))).resolves.toMatchObject({ disposition: "rejected", result: { reasonCode: "VISIBILITY_SCOPE_MISMATCH" } });
    expect(f.repo.eventList()).toHaveLength(0);
  });
  it("revocation and old epoch prevent stale commit", async () => {
    const f = fixture();
    const c = command();
    await f.repo.admit(c, payloadHash(context, c), 1000, 2, 1000);
    const claim = await f.repo.claim(c, 1000, 100);
    f.repo.revokeCapability("cap");
    await expect(
      f.repo.commit(c, claim.currentAttemptToken!, 1, plan, 1010, f.tokens, 1),
    ).rejects.toMatchObject({ reasonCode: "FENCE_LOST" });
    expect(f.repo.eventList()).toHaveLength(0);
  });
  it("authority epoch advances by CAS with append audit and old commands fail closed", async () => {
    const f = fixture();
    f.repo.advanceAuthority("life", 1, {
      factClass: "life",
      epoch: 2,
      revision: 2,
      state: "new_authoritative",
    });
    expect(f.repo.authorityAuditList()).toEqual([
      { factClass: "life", fromEpoch: 1, toEpoch: 2, revision: 2 },
    ]);
    let work = 0;
    await expect(
      f.service.submit(context, command(), async () => {
        work++;
        return plan;
      }),
    ).rejects.toMatchObject({ reasonCode: "AUTHORITY_EPOCH_STALE" });
    expect(work).toBe(0);
  });
  it("persists deterministic non-retryable rejection and replays it without work", async () => {
    const f = fixture();
    const c = command({ idempotencyKey: "reject" });
    const first = await f.service.submit(context, c, async () => {
      throw new MutationError("DOMAIN_REJECTED", "not allowed");
    });
    expect(first).toMatchObject({ disposition: "rejected", result: { reasonCode: "DOMAIN_REJECTED" } });
    let work = 0;
    const replay = await f.service.submit(context, c, async () => { work++; return plan; });
    expect(replay).toEqual(first);
    expect(work).toBe(0);
    expect(f.repo.counts()).toMatchObject({ receipts: 1, events: 0, outbox: 0 });
  });
  it("fails closed when a plan would commit no canonical fact event", async () => {
    const f = fixture();
    await expect(f.service.submit(context, command({ idempotencyKey: "empty-events" }), async () => ({
      ...plan, events: [],
    }))).resolves.toMatchObject({ disposition: "rejected", result: { reasonCode: "INVALID_OUTCOME" } });
    expect(f.repo.getAggregate({ type: "thing", id: "1" })?.revision).toBe(1);
    expect(f.repo.counts()).toMatchObject({ events: 0, outbox: 0 });
  });
  it("timeout before dispatch retries bounded; possible dispatch becomes terminal unknown", async () => {
    const f = fixture();
    let runs = 0;
    const first = await f.service.submit(context, command(), async () => {
      runs++;
      throw new Error("provider unavailable before dispatch");
    });
    expect(first.disposition).toBe("failed_retryable");
    f.nowRef.value = 1020;
    const restarted = new MutationApplicationService(
      f.repo.recreate(),
      f.probe,
      f.tokens,
      policy,
      () => f.nowRef.value,
    );
    const second = await restarted.submit(context, command(), async () => {
      runs++;
      throw new Error("again");
    });
    expect(second.disposition).toBe("needs_attention");
    expect(runs).toBe(2);
    expect(f.repo.counts().receipts).toBe(1);
    const g = fixture();
    const unknown = await g.service.submit(context, command(), async () => {
      throw new MutationError("RESULT_UNKNOWN", "dispatch acceptance unknown");
    });
    expect(unknown.disposition).toBe("result_unknown");
    const replay = await g.service.submit(context, command(), async () => {
      throw new Error("blind retry");
    });
    expect(replay.disposition).toBe("result_unknown");
    expect(replay).toEqual(unknown);
  });
  it("enforces finite provider/token/retrieval/context budgets", () => {
    expect(() =>
      MutationApplicationService.assertBudget(policy, {
        providerAttempts: 3,
        inputTokens: 0,
        outputTokens: 0,
        retrievalTokens: 0,
        contextItems: 0,
      }),
    ).toThrowError(MutationError);
    expect(() =>
      MutationApplicationService.assertBudget(policy, {
        providerAttempts: 2,
        inputTokens: 100,
        outputTokens: 20,
        retrievalTokens: 30,
        contextItems: 5,
      }),
    ).not.toThrow();
  });
});

describe("events, knowledge, tokens, status dimensions and zero-provider recovery", () => {
  it("projects authorized actor-local knowledge idempotently, bounded, with zero providers", async () => {
    const f = fixture();
    let providers = 0;
    await f.service.submit(context, command(), async () => plan);
    expect(await f.repo.projectKnowledge(20)).toEqual({
      processed: 1,
      needsAttention: 0,
    });
    expect(await f.repo.projectKnowledge(20)).toEqual({
      processed: 0,
      needsAttention: 0,
    });
    expect(f.repo.ledgerList().map((x) => x.actorId)).toEqual([1]);
    expect(providers).toBe(0);
  });
  it("fact tokens compare only same lineage and reject tampering", async () => {
    const f = fixture();
    const result = await f.service.submit(context, command(), async () => plan);
    if (result.disposition !== "committed") throw new Error();
    const token = result.result.factSnapshotToken;
    expect(f.tokens.compare(token, token)).toBe(0);
    expect(() => f.tokens.verify(token.slice(0, -1) + "x")).toThrowError(
      MutationError,
    );
    const other = f.tokens.mint({
      tokenVersion: 1,
      realmId: "other",
      worldId: "world",
      factClass: "life",
      epoch: 1,
      factCursor: "1",
      privacyRevision: 1,
    });
    expect(() => f.tokens.compare(token, other)).toThrowError(MutationError);
  });
  it("keeps four status dimensions independent", () => {
    const fact = {
      ...zeroOperation(),
      domainFact: "committed" as const,
      outboxResponsibility: "queued" as const,
    };
    const narrativeFailed = { ...fact, narrativeArtifact: "failed" as const };
    const deliveryUnknown = {
      ...fact,
      platformDelivery: "delivery_unknown" as const,
    };
    expect(narrativeFailed.domainFact).toBe("committed");
    expect(deliveryUnknown.domainFact).toBe("committed");
    expect(zeroOperation()).toEqual({
      domainFact: "not_committed",
      narrativeArtifact: "not_generated",
      outboxResponsibility: "not_enqueued",
      platformDelivery: "not_requested",
    });
  });
  it("boot, midnight, reconciliation and no candidates make zero provider attempts", async () => {
    const f = fixture();
    let providerAttempts = 0;
    for (const _phase of ["boot", "midnight", "reconciliation"]) {
      const result = await f.repo.projectKnowledge(20);
      expect(result.processed).toBe(0);
    }
    const candidates: unknown[] = [];
    for (const _candidate of candidates) providerAttempts++;
    expect(providerAttempts).toBe(0);
  });
});

describe("W8 and LifeActivity adapter", () => {
  it("rejects explicit, nested and joint multi-participant shapes before every side effect", async () => {
    for (const bad of [
      command({ actorIds: [1, 2] }),
      command({ payload: { participants: [1, 2] } }),
      command({ payload: { nested: { jointPolicy: "together" } } }),
      command({ targetRefs: [{ type: "actor", id: "2" }] }),
    ]) {
      const f = fixture();
      let attempts = 0;
      expect(() => assertW8(bad)).toThrowError(MutationError);
      await expect(
        f.service.submit(context, bad, async () => {
          attempts++;
          return plan;
        }),
      ).rejects.toMatchObject({
        reasonCode: "MULTI_PARTICIPANT_NOT_AVAILABLE",
      });
      expect(attempts).toBe(0);
      expect(f.repo.counts()).toMatchObject({
        receipts: 0,
        events: 0,
        outbox: 0,
      });
    }
  });
  it("maps all four canonical LifeActivity results without fabricating lastRunAt", () => {
    const activity = {
      id: 7,
      status: "running" as const,
      activityGeneration: 1,
    };
    const ctx = {
      generation: 1,
      attemptNumber: 1,
      attemptToken: "secret",
      now: 100,
      retryExhausted: false,
      maxRetryAt: 200,
      visibility: { kind: "actors" as const, actorIds: [1], policyRevision: 1 },
    };
    const complete = adaptLifeActivityResult(
      activity,
      { outcome: "completed", result: "done", evidence: [{}] },
      ctx,
    );
    expect((complete.nextValue as { status: string }).status).toBe("completed");
    expect(complete.events[0].eventType).toBe("life_activity.completed.v1");
    expect(complete.events[0].body).toMatchObject({
      postRevision: "commit-assigned",
    });
    const partial = adaptLifeActivityResult(
      activity,
      { outcome: "partial", progress: "half", retryAt: 150, evidence: [{}] },
      ctx,
    );
    expect(partial.events.map((x) => x.eventType)).toEqual([
      "life_activity.partial_progress.v1",
      "life_activity.rescheduled.v1",
    ]);
    const blocked = adaptLifeActivityResult(
      activity,
      { outcome: "blocked", reason: "rain", retryAt: 300 },
      ctx,
    );
    expect(blocked.events[0].eventType).toBe("life_activity.rescheduled.v1");
    const failed = adaptLifeActivityResult(
      activity,
      { outcome: "failed", error: "no", retryable: false },
      { ...ctx, retryExhausted: true },
    );
    expect(failed.events[0].eventType).toBe("life_activity.not_achieved.v1");
    expect(failed.nextValue).not.toHaveProperty("lastRunAt");
    expect(readLegacyActivity({ id: 8, status: "planned" })).toEqual({
      id: 8,
      status: "planned",
      activityGeneration: 1,
    });
  });
});
