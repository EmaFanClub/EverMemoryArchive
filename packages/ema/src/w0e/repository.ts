import { createHash, randomUUID } from "node:crypto";
import type {
  Aggregate,
  AuthorityControl,
  CanonicalEvent,
  Capability,
  CommittedResult,
  KnowledgeAssertion,
  MutationCommand,
  MutationPlan,
  MutationReceipt,
  ProjectionResponsibility,
  RejectedResult,
} from "./types";
import { MutationError } from "./types";
import type { FactTokenCodec } from "./fact-token";

export interface TransactionObservation {
  fingerprint: string;
  driverVersion: string;
  checkedAt: number;
  expiresAt: number;
  supported: boolean;
  majorityAcknowledged: boolean;
}
export interface TransactionCapabilityProbe {
  observe(now: number): Promise<TransactionObservation>;
}
export class StubTransactionProbe implements TransactionCapabilityProbe {
  constructor(private observation: TransactionObservation) {}
  async observe(): Promise<TransactionObservation> {
    return { ...this.observation };
  }
  set(value: TransactionObservation): void {
    this.observation = value;
  }
}
export class MongoCapabilityProbe implements TransactionCapabilityProbe {
  constructor(private readonly probe: () => Promise<TransactionObservation>) {}
  async observe(now: number): Promise<TransactionObservation> {
    try {
      const value = await this.probe();
      return value;
    } catch {
      return {
        fingerprint: "unproved",
        driverVersion: "unknown",
        checkedAt: now,
        expiresAt: now,
        supported: false,
        majorityAcknowledged: false,
      };
    }
  }
}
interface State {
  receipts: Map<string, MutationReceipt>;
  aggregates: Map<string, Aggregate>;
  events: Map<string, CanonicalEvent>;
  outbox: Map<string, ProjectionResponsibility>;
  cursors: Map<string, bigint>;
  capabilities: Map<string, Capability>;
  authorities: Map<string, AuthorityControl>;
  authorityAudit: Array<{
    factClass: string;
    fromEpoch: number;
    toEpoch: number;
    revision: number;
  }>;
  ledger: Map<string, KnowledgeAssertion>;
  checkpoints: Map<string, bigint>;
}
const clone = <T>(v: T): T => structuredClone(v);
const receiptKey = (realm: string, world: string, key: string) =>
  `${realm}\0${world}\0${key}`;
const refKey = (ref: { type: string; id: string }) => `${ref.type}:${ref.id}`;
export class InMemoryMutationRepository {
  private queue: Promise<void> = Promise.resolve();
  constructor(private state: State = InMemoryMutationRepository.emptyState()) {}
  static emptyState(): State {
    return {
      receipts: new Map(),
      aggregates: new Map(),
      events: new Map(),
      outbox: new Map(),
      cursors: new Map(),
      capabilities: new Map(),
      authorities: new Map(),
      authorityAudit: [],
      ledger: new Map(),
      checkpoints: new Map(),
    };
  }
  /** Recreates an isolated repository instance over the same durable-like fixture state. */
  recreate(): InMemoryMutationRepository {
    return new InMemoryMutationRepository(this.state);
  }
  private async exclusive<T>(fn: () => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const turn = new Promise<void>((r) => (release = r));
    const previous = this.queue;
    this.queue = previous.then(() => turn);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
  seedAggregate(value: Aggregate): void {
    this.state.aggregates.set(refKey(value.ref), clone(value));
  }
  seedCapability(value: Capability): void {
    this.state.capabilities.set(value.id, clone(value));
  }
  seedAuthority(value: AuthorityControl): void {
    this.state.authorities.set(value.factClass, clone(value));
  }
  getCapability(id: string): Capability | undefined {
    return clone(this.state.capabilities.get(id));
  }
  getAuthority(factClass: string): AuthorityControl | undefined {
    return clone(this.state.authorities.get(factClass));
  }
  revokeCapability(id: string): void {
    const c = this.state.capabilities.get(id);
    if (c) {
      c.revoked = true;
      c.revision++;
    }
  }
  advanceAuthority(
    factClass: string,
    expectedRevision: number,
    next: AuthorityControl,
  ): void {
    const current = this.state.authorities.get(factClass);
    if (!current || current.revision !== expectedRevision)
      throw new MutationError("AUTHORITY_EPOCH_STALE", "Authority CAS failed");
    if (next.epoch < current.epoch || next.revision !== current.revision + 1)
      throw new MutationError(
        "AUTHORITY_EPOCH_STALE",
        "Invalid authority transition",
      );
    this.state.authorities.set(factClass, clone(next));
    this.state.authorityAudit.push({
      factClass,
      fromEpoch: current.epoch,
      toEpoch: next.epoch,
      revision: next.revision,
    });
  }
  authorityAuditList() {
    return clone(this.state.authorityAudit);
  }
  async admit(
    command: MutationCommand,
    hash: string,
    now: number,
    maxAttempts: number,
    lifetimeMs: number,
  ): Promise<{ receipt: MutationReceipt; created: boolean }> {
    return this.exclusive(() => {
      const key = receiptKey(
        command.realmId,
        command.worldId,
        command.idempotencyKey,
      );
      const old = this.state.receipts.get(key);
      if (old) {
        if (old.payloadHash !== hash)
          throw new MutationError(
            "IDEMPOTENCY_PAYLOAD_CONFLICT",
            "Idempotency key already has another meaning",
            false,
            command.requestId,
            old.actionId,
          );
        return { receipt: clone(old), created: false };
      }
      const receipt: MutationReceipt = {
        contractVersion: "s1.w0e-mutation-kernel.v1",
        realmId: command.realmId,
        worldId: command.worldId,
        idempotencyKey: command.idempotencyKey,
        payloadHash: hash,
        actionId: randomUUID(),
        state: "accepted",
        authorityFactClass: command.authority.factClass,
        authorityEpoch: command.authority.epoch,
        generation: 1,
        attemptCount: 0,
        maxAttempts,
        lifetimeExpiresAt: now + lifetimeMs,
        createdAt: now,
        updatedAt: now,
        attemptAudit: [],
      };
      this.state.receipts.set(key, receipt);
      return { receipt: clone(receipt), created: true };
    });
  }
  async claim(
    command: MutationCommand,
    now: number,
    leaseMs: number,
  ): Promise<MutationReceipt> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      if (
        r.state === "committed" ||
        r.state === "rejected" ||
        r.state === "result_unknown" ||
        r.state === "needs_attention"
      )
        return clone(r);
      // A scheduler/replay before the durable retry time is observational only:
      // it must not mint a token or consume lifetime attempt budget.
      if (
        r.state === "failed_retryable" &&
        r.retryAt !== undefined &&
        now < r.retryAt
      )
        return clone(r);
      if (now >= r.lifetimeExpiresAt || r.attemptCount >= r.maxAttempts) {
        r.state = "needs_attention";
        r.needsAttentionAt = now;
        r.updatedAt = now;
        return clone(r);
      }
      if (
        r.state === "executing" &&
        r.leaseUntil !== undefined &&
        r.leaseUntil >= now
      )
        return clone(r);
      r.state = "executing";
      r.attemptCount++;
      r.currentAttemptToken = randomUUID();
      r.leaseUntil = now + leaseMs;
      r.updatedAt = now;
      r.attemptAudit.push({
        attempt: r.attemptCount,
        tokenHash: createHash("sha256")
          .update(r.currentAttemptToken)
          .digest("hex"),
        startedAt: now,
      });
      return clone(r);
    });
  }
  async heartbeat(
    command: MutationCommand,
    token: string,
    now: number,
    leaseMs: number,
  ): Promise<void> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      this.assertFenceRecord(r, token, now);
      r.leaseUntil = Math.min(now + leaseMs, r.lifetimeExpiresAt);
      r.updatedAt = now;
    });
  }
  async assertFence(
    command: MutationCommand,
    token: string,
    now: number,
    capabilityRevision: number,
  ): Promise<void> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      this.assertFenceRecord(r, token, now);
      const cap = this.state.capabilities.get(command.capabilityId),
        auth = this.state.authorities.get(command.authority.factClass);
      if (!cap || cap.revoked)
        throw new MutationError(
          "CAPABILITY_REVOKED",
          "Capability is unavailable",
        );
      if (cap.revision !== capabilityRevision)
        throw new MutationError("FENCE_LOST", "Capability revision changed");
      if (!auth || auth.epoch !== command.authority.epoch)
        throw new MutationError(
          "AUTHORITY_EPOCH_STALE",
          "Authority epoch changed",
        );
    });
  }
  async settleUnknown(
    command: MutationCommand,
    token: string,
    now: number,
  ): Promise<void> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      this.assertFenceRecord(r, token, now);
      r.state = "result_unknown";
      r.canonicalResult = {
        reasonCode: "RESULT_UNKNOWN",
        actionId: r.actionId,
      };
      r.currentAttemptToken = undefined;
      r.leaseUntil = undefined;
      r.updatedAt = now;
      this.settleAudit(r, now, "result_unknown");
    });
  }
  async reject(
    command: MutationCommand,
    token: string,
    now: number,
    reasonCode: string,
  ): Promise<RejectedResult> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      this.assertFenceRecord(r, token, now);
      const result: RejectedResult = { reasonCode, actionId: r.actionId };
      r.state = "rejected";
      r.canonicalResult = result;
      r.currentAttemptToken = undefined;
      r.leaseUntil = undefined;
      r.updatedAt = now;
      this.settleAudit(r, now, "rejected");
      return clone(result);
    });
  }
  async failRetryable(
    command: MutationCommand,
    token: string,
    now: number,
    retryAt: number,
  ): Promise<void> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      this.assertFenceRecord(r, token, now);
      if (r.attemptCount >= r.maxAttempts || retryAt >= r.lifetimeExpiresAt) {
        r.state = "needs_attention";
        r.needsAttentionAt = now;
        this.settleAudit(r, now, "needs_attention");
      } else {
        r.state = "failed_retryable";
        r.retryAt = retryAt;
        this.settleAudit(r, now, "failed_retryable");
      }
      r.currentAttemptToken = undefined;
      r.leaseUntil = undefined;
      r.updatedAt = now;
    });
  }
  async commit(
    command: MutationCommand,
    token: string,
    capabilityRevision: number,
    plan: MutationPlan,
    now: number,
    codec: FactTokenCodec,
    privacyRevision: number,
  ): Promise<CommittedResult> {
    return this.exclusive(() => {
      const r = this.mustReceipt(command);
      if (r.state === "committed")
        return clone(r.canonicalResult as CommittedResult);
      this.assertFenceRecord(r, token, now);
      const cap = this.state.capabilities.get(command.capabilityId),
        auth = this.state.authorities.get(command.authority.factClass);
      if (!cap || cap.revoked || cap.revision !== capabilityRevision)
        throw new MutationError("FENCE_LOST", "Capability fence lost");
      if (!auth || auth.epoch !== command.authority.epoch)
        throw new MutationError("AUTHORITY_EPOCH_STALE", "Epoch fence lost");
      if (plan.events.length === 0)
        throw new MutationError(
          "INVALID_OUTCOME",
          "A committed mutation must emit a canonical event",
        );
      const aggregate = this.state.aggregates.get(refKey(plan.aggregateRef));
      const expected = command.expectedRevisions.find(
        (x) => refKey(x.ref) === refKey(plan.aggregateRef),
      );
      if (!aggregate || !expected || aggregate.revision !== expected.revision)
        throw new MutationError(
          "REVISION_CONFLICT",
          "Aggregate revision changed",
        );
      const nextRevision = aggregate.revision + 1;
      const worldKey = `${command.realmId}\0${command.worldId}`;
      let cursor = this.state.cursors.get(worldKey) ?? 0n;
      const events: CanonicalEvent[] = [];
      for (let i = 0; i < plan.events.length; i++) {
        cursor++;
        const eventId = `evt_${createHash("sha256").update(`${r.actionId}:${i}`).digest("hex").slice(0, 24)}`;
        events.push({
          eventId,
          eventType: plan.events[i].eventType,
          eventVersion: 1,
          realmId: command.realmId,
          worldId: command.worldId,
          actionId: r.actionId,
          eventOrdinal: i,
          aggregateRef: plan.aggregateRef,
          aggregateRevision: nextRevision,
          actorIds: [command.actorIds[0]],
          occurredAt: now,
          capturedAt: now,
          // Visibility is authority data, not executor data. S1 policy is actor-local.
          // Rejecting (rather than intersecting) makes buggy/malicious plans visible.
          visibility: (() => {
            const supplied = plan.events[i].visibility;
            if (
              supplied.kind !== "actors" ||
              supplied.actorIds.length !== 1 ||
              supplied.actorIds[0] !== command.actorIds[0] ||
              supplied.policyRevision !== privacyRevision
            )
              throw new MutationError(
                "VISIBILITY_SCOPE_MISMATCH",
                "Event visibility exceeds the authorized actor policy",
              );
            return {
              kind: "actors" as const,
              actorIds: [command.actorIds[0]],
              policyRevision: privacyRevision,
            };
          })(),
          body: this.materializeEventBody(plan.events[i].body, nextRevision),
          factCursor: cursor.toString().padStart(20, "0"),
          authorityFactClass: command.authority.factClass,
          authorityEpoch: command.authority.epoch,
          correlationId: command.correlationId,
        });
      }
      aggregate.revision = nextRevision;
      aggregate.value = clone(plan.nextValue);
      this.state.cursors.set(worldKey, cursor);
      for (const e of events) {
        this.state.events.set(e.eventId, e);
        const key = `knowledge:v1:${e.eventId}`;
        this.state.outbox.set(key, {
          key,
          projectorName: "knowledge",
          projectorVersion: 1,
          sourceEventId: e.eventId,
          factCursor: e.factCursor,
          state: "queued",
          attempts: 0,
        });
      }
      const tokenValue = codec.mint({
        tokenVersion: 1,
        realmId: command.realmId,
        worldId: command.worldId,
        factClass: command.authority.factClass,
        epoch: command.authority.epoch,
        factCursor: cursor.toString().padStart(20, "0"),
        privacyRevision,
      });
      const result = {
        actionId: r.actionId,
        eventIds: events.map((e) => e.eventId),
        aggregateRevision: nextRevision,
        factSnapshotToken: tokenValue,
      };
      r.state = "committed";
      r.canonicalResult = result;
      r.currentAttemptToken = undefined;
      r.leaseUntil = undefined;
      r.updatedAt = now;
      this.settleAudit(r, now, "committed");
      return clone(result);
    });
  }

  private materializeEventBody(body: unknown, revision: number): unknown {
    if (body && typeof body === "object" && !Array.isArray(body)) {
      const value = clone(body as Record<string, unknown>);
      if (value.postRevision === "commit-assigned")
        value.postRevision = revision;
      return value;
    }
    return clone(body);
  }
  resolveCommit(command: MutationCommand): CommittedResult | undefined {
    const receipt = this.getReceipt(command);
    if (receipt?.state !== "committed") return undefined;
    const result = receipt.canonicalResult as CommittedResult;
    return result.eventIds.every((id) => this.state.events.has(id))
      ? clone(result)
      : undefined;
  }
  private mustReceipt(c: MutationCommand): MutationReceipt {
    const r = this.state.receipts.get(
      receiptKey(c.realmId, c.worldId, c.idempotencyKey),
    );
    if (!r) throw new MutationError("INTERNAL_FAILURE", "Receipt missing");
    return r;
  }
  private assertFenceRecord(
    r: MutationReceipt,
    token: string,
    now: number,
  ): void {
    if (r.state !== "executing" || r.currentAttemptToken !== token)
      throw new MutationError("FENCE_LOST", "Attempt token is stale");
    if (!r.leaseUntil || r.leaseUntil < now)
      throw new MutationError("LEASE_EXPIRED", "Attempt lease expired");
    if (now >= r.lifetimeExpiresAt)
      throw new MutationError("RETRY_EXHAUSTED", "Action lifetime expired");
  }
  private settleAudit(r: MutationReceipt, now: number, outcome: string): void {
    const a = r.attemptAudit.at(-1);
    if (a) {
      a.settledAt = now;
      a.outcome = outcome;
    }
  }
  getReceipt(c: MutationCommand): MutationReceipt | undefined {
    return clone(
      this.state.receipts.get(
        receiptKey(c.realmId, c.worldId, c.idempotencyKey),
      ),
    );
  }
  getAggregate(ref: { type: string; id: string }): Aggregate | undefined {
    return clone(this.state.aggregates.get(refKey(ref)));
  }
  eventList(): CanonicalEvent[] {
    return [...this.state.events.values()].map(clone);
  }
  outboxList(): ProjectionResponsibility[] {
    return [...this.state.outbox.values()].map(clone);
  }
  ledgerList(): KnowledgeAssertion[] {
    return [...this.state.ledger.values()].map(clone);
  }
  async projectKnowledge(
    limit = 20,
    now = Date.now(),
  ): Promise<{ processed: number; needsAttention: number }> {
    return this.exclusive(() => {
      let processed = 0,
        needsAttention = 0;
      const queued = [...this.state.outbox.values()]
        .filter((x) => x.state === "queued")
        .sort((a, b) => a.factCursor.localeCompare(b.factCursor))
        .slice(0, Math.min(20, limit));
      for (const item of queued) {
        const event = this.state.events.get(item.sourceEventId);
        if (!event) {
          item.state = "needs_attention";
          needsAttention++;
          continue;
        }
        const checkpointKey = `${event.realmId}:${event.worldId}:knowledge`;
        const current = this.state.checkpoints.get(checkpointKey) ?? 0n;
        const cursor = BigInt(event.factCursor);
        if (cursor !== current + 1n) {
          item.state = "needs_attention";
          needsAttention++;
          continue;
        }
        for (const actorId of event.visibility.actorIds) {
          const key = `${event.realmId}:${event.worldId}:${actorId}:${event.eventId}:0:1`;
          if (!this.state.ledger.has(key))
            this.state.ledger.set(key, {
              key,
              realmId: event.realmId,
              worldId: event.worldId,
              actorId,
              sourceEventId: event.eventId,
              sourceCursor: event.factCursor,
              assertionOrdinal: 0,
              knowledgeRevision: 1,
              epistemicState: "observed",
              policyRevision: event.visibility.policyRevision,
              capturedAt: now,
              body: clone(event.body),
            });
        }
        this.state.checkpoints.set(checkpointKey, cursor);
        item.state = "dispatched";
        processed++;
      }
      return { processed, needsAttention };
    });
  }
  appendCorrection(row: KnowledgeAssertion): void {
    if (this.state.ledger.has(row.key)) return;
    this.state.ledger.set(row.key, clone(row));
  }
  counts() {
    return {
      receipts: this.state.receipts.size,
      aggregates: this.state.aggregates.size,
      events: this.state.events.size,
      outbox: this.state.outbox.size,
      ledger: this.state.ledger.size,
    };
  }
}
