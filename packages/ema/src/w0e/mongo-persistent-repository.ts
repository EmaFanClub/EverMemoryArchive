import { randomUUID } from "node:crypto";
import {
  MongoClient,
  type ClientSession,
  type Collection,
  type Db,
  type Document,
} from "mongodb";
import { MutationError, type OperationStatusDTO } from "./types";

/** Additive, isolated W0E schema. It is deliberately not registered in Server/DBService. */
export const W0E_COLLECTIONS = {
  meta: "w0e_meta_v1",
  receipts: "w0e_receipts_v1",
  events: "w0e_events_v1",
  outbox: "w0e_projection_outbox_v1",
  checkpoints: "w0e_projection_checkpoints_v1",
  knowledge: "w0e_actor_knowledge_v1",
  budgets: "w0e_budget_ledger_v1",
  operations: "w0e_operation_state_v1",
  providerAudit: "w0e_provider_attempt_audit_v1",
} as const;

const INDEXES = [
  [W0E_COLLECTIONS.receipts, { realmId: 1, worldId: 1, idempotencyKey: 1 }, { name: "natural_key_uq", unique: true }],
  [W0E_COLLECTIONS.events, { actionId: 1, ordinal: 1 }, { name: "action_ordinal_uq", unique: true }],
  [W0E_COLLECTIONS.outbox, { projector: 1, sourceEventId: 1 }, { name: "projection_source_uq", unique: true }],
  [W0E_COLLECTIONS.outbox, { state: 1, cursor: 1 }, { name: "projection_claim" }],
  [W0E_COLLECTIONS.checkpoints, { projector: 1 }, { name: "projector_uq", unique: true }],
  [W0E_COLLECTIONS.knowledge, { actorId: 1, sourceEventId: 1, ordinal: 1, revision: 1 }, { name: "knowledge_natural_uq", unique: true }],
  [W0E_COLLECTIONS.budgets, { dimension: 1, subject: 1, window: 1, kind: 1 }, { name: "budget_natural_uq", unique: true }],
] as const;

export interface MigrationManifest {
  dryRun: boolean;
  empty: boolean;
  applicable: boolean;
  collections: string[];
  indexes: Array<{ collection: string; name: string }>;
}
export interface BudgetRequest {
  task: string; actor: number; world: string; global: string; day: string;
  kind: "text" | "embedding"; amount?: number; monetaryMicros?: number;
  inputTokens?: number; outputTokens?: number; retrievalTokens?: number; contextItems?: number;
  failureType?: "timeout" | "schema_invalid" | "rewrite" | "evaluator" | "embedding" | "provider_error";
}
export interface BudgetCaps {
  task: number; actorDay: number; worldDay: number; globalDay: number; monetaryMicros: number;
  inputTokens: number; outputTokens: number; retrievalTokens: number; contextItems: number;
}
const DEFAULT_CAPS: BudgetCaps = {
  task: 2, actorDay: 6, worldDay: 20, globalDay: 20, monetaryMicros: 0,
  inputTokens: 4_000, outputTokens: 1_000, retrievalTokens: 2_000, contextItems: 20,
};
const initialOperation = (): OperationStatusDTO => ({
  domainFact: "not_committed", narrativeArtifact: "not_generated",
  outboxResponsibility: "not_enqueued", platformDelivery: "not_requested",
});

export class MongoPersistentMutationRepository {
  readonly db: Db;
  constructor(readonly client: MongoClient, dbName: string) { this.db = client.db(dbName); }

  /** Inspection is the default. Apply is refused unless every W0E collection is empty. */
  async migrate(options: { apply?: boolean } = {}): Promise<MigrationManifest> {
    const collections = await this.db.listCollections({}, { nameOnly: true }).toArray();
    const existing = new Set(collections.map((x) => x.name));
    let rows = 0;
    for (const name of Object.values(W0E_COLLECTIONS))
      if (name !== W0E_COLLECTIONS.meta && existing.has(name))
        rows += await this.db.collection(name).estimatedDocumentCount();
    const empty = rows === 0;
    const manifest: MigrationManifest = {
      dryRun: !options.apply, empty, applicable: empty,
      collections: Object.values(W0E_COLLECTIONS).filter((x) => !existing.has(x)),
      indexes: INDEXES.map(([collection, , opts]) => ({ collection, name: opts.name })),
    };
    if (!options.apply) return manifest;
    if (!empty) throw new MutationError("MIGRATION_TARGET_NOT_EMPTY", "W0E migration only applies to an empty sandbox");
    for (const name of Object.values(W0E_COLLECTIONS)) await this.db.createCollection(name).catch((e: { code?: number }) => { if (e.code !== 48) throw e; });
    for (const [name, keys, opts] of INDEXES) await this.db.collection(name).createIndex(keys, opts);
    await this.db.collection<Document>(W0E_COLLECTIONS.meta).updateOne(
      { key: "schema" }, { $setOnInsert: { version: 1, isolated: true, createdAt: new Date() } }, { upsert: true },
    );
    return { ...manifest, dryRun: false };
  }

  async admit(input: { realmId: string; worldId: string; idempotencyKey: string; payloadHash: string }) {
    const key = { realmId: input.realmId, worldId: input.worldId, idempotencyKey: input.idempotencyKey };
    const actionId = randomUUID();
    try {
      await this.db.collection(W0E_COLLECTIONS.receipts).insertOne({ ...key, payloadHash: input.payloadHash, actionId, state: "accepted", attemptCount: 0, createdAt: new Date() });
      return { winner: true, actionId };
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
      const row = await this.db.collection(W0E_COLLECTIONS.receipts).findOne(key);
      if (!row || row.payloadHash !== input.payloadHash) throw new MutationError("IDEMPOTENCY_PAYLOAD_CONFLICT", "Natural key payload conflict");
      return { winner: false, actionId: String(row.actionId), state: row.state };
    }
  }

  /** Atomic lease takeover fences the previous worker token. retryAt is part of the CAS. */
  async claim(actionId: string, now: Date, leaseMs: number, maxAttempts: number) {
    const token = randomUUID();
    const row = await this.db.collection(W0E_COLLECTIONS.receipts).findOneAndUpdate(
      { actionId, state: { $in: ["accepted", "failed_retryable", "executing"] }, attemptCount: { $lt: maxAttempts },
        $and: [{ $or: [{ retryAt: { $exists: false } }, { retryAt: { $lte: now } }] },
          { $or: [{ state: { $ne: "executing" } }, { leaseUntil: { $lt: now } }] }] },
      { $set: { state: "executing", attemptToken: token, leaseUntil: new Date(now.getTime() + leaseMs), updatedAt: now }, $inc: { attemptCount: 1 } },
      { returnDocument: "after" },
    );
    return row ? { token, attemptCount: row.attemptCount as number } : undefined;
  }
  async heartbeat(actionId: string, token: string, now: Date, leaseMs: number) {
    const r = await this.db.collection(W0E_COLLECTIONS.receipts).updateOne(
      { actionId, state: "executing", attemptToken: token, leaseUntil: { $gte: now } },
      { $set: { leaseUntil: new Date(now.getTime() + leaseMs), updatedAt: now } },
    );
    if (r.modifiedCount !== 1) throw new MutationError("FENCE_LOST", "Old worker fenced");
  }
  async failRetryable(actionId: string, token: string, retryAt: Date) {
    const r = await this.db.collection(W0E_COLLECTIONS.receipts).updateOne(
      { actionId, state: "executing", attemptToken: token },
      { $set: { state: "failed_retryable", retryAt, updatedAt: new Date() }, $unset: { attemptToken: "", leaseUntil: "" } },
    );
    if (r.modifiedCount !== 1) throw new MutationError("FENCE_LOST", "Old worker fenced");
  }

  /** Transactional fixture commit with deterministic natural keys. Unknown acknowledgement is resolved by reread, never by domain re-execution. */
  async commitFixture(actionId: string, eventBodies: unknown[], fault?: "before_commit" | "unknown_after_commit") {
    const session = this.client.startSession();
    try {
      if (fault === "before_commit") throw new MutationError("INJECTED_CRASH", "before commit");
      await session.withTransaction(async () => {
        for (let ordinal = 0; ordinal < eventBodies.length; ordinal++)
          await this.db.collection(W0E_COLLECTIONS.events).updateOne(
            { actionId, ordinal }, { $setOnInsert: { actionId, ordinal, body: eventBodies[ordinal] } }, { upsert: true, session },
          );
        await this.db.collection(W0E_COLLECTIONS.receipts).updateOne(
          { actionId }, { $set: { state: "committed", eventCount: eventBodies.length } }, { session },
        );
      });
      if (fault === "unknown_after_commit") throw new MutationError("UNKNOWN_TRANSACTION_COMMIT_RESULT", "acknowledgement lost");
      return this.resolveFixtureCommit(actionId);
    } finally { await session.endSession(); }
  }
  async resolveFixtureCommit(actionId: string) {
    const receipt = await this.db.collection(W0E_COLLECTIONS.receipts).findOne({ actionId, state: "committed" });
    if (!receipt) return undefined;
    const events = await this.db.collection(W0E_COLLECTIONS.events).find({ actionId }).sort({ ordinal: 1 }).toArray();
    return events.length === receipt.eventCount ? { actionId, eventCount: events.length } : undefined;
  }

  /** Charges every provider attempt before dispatch, irrespective of its eventual failure type. */
  async chargeProviderAttempt(req: BudgetRequest, caps: BudgetCaps = DEFAULT_CAPS): Promise<string> {
    const amount = req.amount ?? 1, money = req.monetaryMicros ?? 0;
    const entries = [
      ["task", req.task, "lifetime", caps.task, amount],
      ["actor", String(req.actor), req.day, caps.actorDay, amount],
      ["world", req.world, req.day, caps.worldDay, amount],
      ["global", req.global, req.day, caps.globalDay, amount],
      ["monetary", req.global, req.day, caps.monetaryMicros, money],
      ["input_tokens", req.task, "lifetime", caps.inputTokens, req.inputTokens ?? 0],
      ["output_tokens", req.task, "lifetime", caps.outputTokens, req.outputTokens ?? 0],
      ["retrieval_tokens", req.task, "lifetime", caps.retrievalTokens, req.retrievalTokens ?? 0],
      ["context_items", req.task, "lifetime", caps.contextItems, req.contextItems ?? 0],
    ] as const;
    const session = this.client.startSession();
    const auditId = randomUUID();
    try {
      await session.withTransaction(async () => {
        for (const [dimension, subject, window, cap, delta] of entries) {
          if (delta > cap) throw new MutationError("BUDGET_EXHAUSTED", `${dimension} budget exhausted`);
          const result = await this.db.collection(W0E_COLLECTIONS.budgets).updateOne(
            { dimension, subject, window, kind: req.kind, used: { $lte: cap - delta } },
            { $inc: { used: delta }, $setOnInsert: { cap } }, { upsert: true, session },
          ).catch((e: { code?: number }) => { if (e.code === 11000) throw new MutationError("BUDGET_EXHAUSTED", `${dimension} budget exhausted`); throw e; });
          if (result.matchedCount + result.upsertedCount !== 1) throw new MutationError("BUDGET_EXHAUSTED", `${dimension} budget exhausted`);
        }
        await this.db.collection<Document>(W0E_COLLECTIONS.providerAudit).insertOne({ auditId, ...req, chargedAt: new Date() }, { session });
      });
      return auditId;
    } finally { await session.endSession(); }
  }

  async createOperation(actionId: string, session?: ClientSession) {
    await this.db.collection(W0E_COLLECTIONS.operations).updateOne({ actionId }, { $setOnInsert: { actionId, ...initialOperation(), revision: 0 } }, { upsert: true, session });
  }
  /** Independent dimensional CAS: narrative/delivery retries cannot replay domain work. */
  async transition(actionId: string, dimension: keyof OperationStatusDTO, from: string, to: string) {
    const r = await this.db.collection(W0E_COLLECTIONS.operations).findOneAndUpdate(
      { actionId, [dimension]: from }, { $set: { [dimension]: to }, $inc: { revision: 1 } }, { returnDocument: "after" },
    );
    if (!r) throw new MutationError("STATE_TRANSITION_CONFLICT", `${dimension} transition fenced`);
    return r;
  }

  /** Bounded projection. Claim, Knowledge writes, and checkpoint CAS serialize in one transaction. */
  async reconcile(limit = 20, now = new Date()): Promise<{ processed: number; providerAttempts: number; needsAttention: number; duplicates: number; deferred: number }> {
    // A restarted worker may safely release only expired claims; live workers retain their fence.
    await this.db.collection(W0E_COLLECTIONS.outbox).updateMany(
      { state: "claimed", leaseUntil: { $lt: now } },
      { $set: { state: "queued" }, $unset: { token: "", leaseUntil: "" } },
    );
    let processed = 0, needsAttention = 0, duplicates = 0, deferred = 0;
    const boundedLimit = Math.min(20, limit);
    const deferredProjectors: unknown[] = [];
    for (let i = 0; i < boundedLimit; i++) {
      const session = this.client.startSession();
      const result = { outcome: "no_work" as "processed" | "needs_attention" | "duplicate" | "deferred" | "no_work", deferredProjector: undefined as unknown };
      try {
        await session.withTransaction(async () => {
          result.outcome = "no_work";
          const row = await this.db.collection(W0E_COLLECTIONS.outbox)
            .findOne({ state: "queued", ...(deferredProjectors.length ? { projector: { $nin: deferredProjectors } } : {}) },
              { sort: { projector: 1, cursor: 1 }, session });
          if (!row) return;
          const checkpoint = await this.db.collection(W0E_COLLECTIONS.checkpoints)
            .findOne({ projector: row.projector }, { session });
          const expected = Number(checkpoint?.cursor ?? -1) + 1;

          if (Number(row.cursor) < expected) {
            const duplicate = await this.db.collection(W0E_COLLECTIONS.outbox).updateOne(
              { _id: row._id, state: "queued" },
              { $set: { state: "dispatched", reason: "duplicate_checkpoint" } }, { session },
            );
            if (duplicate.modifiedCount === 1) result.outcome = "duplicate";
            return;
          }
          if (Number(row.cursor) > expected) {
            // A live claimant for the exact next cursor is legitimate cross-instance competition.
            // Defer rather than converting its continuous successor into a permanent false gap.
            const predecessor = await this.db.collection(W0E_COLLECTIONS.outbox)
              .findOne({ projector: row.projector, cursor: expected }, { session });
            if (predecessor) {
              result.outcome = "deferred";
              result.deferredProjector = row.projector;
              return;
            }
            const attention = await this.db.collection(W0E_COLLECTIONS.outbox).updateOne(
              { _id: row._id, state: "queued" },
              { $set: { state: "needs_attention", reason: "cursor_gap", expectedCursor: expected } },
              { session },
            );
            if (attention.modifiedCount === 1) result.outcome = "needs_attention";
            return;
          }

          const token = randomUUID();
          const claimed = await this.db.collection(W0E_COLLECTIONS.outbox).findOneAndUpdate(
            { _id: row._id, state: "queued", cursor: expected },
            { $set: { state: "claimed", token, leaseUntil: new Date(now.getTime() + 30_000) } },
            { returnDocument: "after", session },
          );
          if (!claimed) return;
          for (const actorId of Array.isArray(row.actorIds) ? row.actorIds : []) {
            await this.db.collection(W0E_COLLECTIONS.knowledge).updateOne(
              { actorId, sourceEventId: row.sourceEventId, ordinal: 0, revision: 1 },
              { $setOnInsert: {
                actorId, sourceEventId: row.sourceEventId, ordinal: 0, revision: 1,
                policyRevision: row.policyRevision, epistemicState: "observed", body: row.body,
              } }, { upsert: true, session },
            );
          }
          const checkpointFilter = checkpoint
            ? { projector: row.projector, cursor: expected - 1 }
            : { projector: row.projector, cursor: { $exists: false } };
          const advanced = await this.db.collection(W0E_COLLECTIONS.checkpoints).updateOne(
            checkpointFilter, { $set: { cursor: row.cursor, sourceEventId: row.sourceEventId } },
            { upsert: !checkpoint, session },
          );
          if (advanced.matchedCount + advanced.upsertedCount !== 1)
            throw new MutationError("CHECKPOINT_CONFLICT", "Projection checkpoint CAS lost");
          const dispatched = await this.db.collection(W0E_COLLECTIONS.outbox).updateOne(
            { _id: row._id, state: "claimed", token },
            { $set: { state: "dispatched" }, $unset: { token: "", leaseUntil: "" } }, { session },
          );
          if (dispatched.modifiedCount !== 1)
            throw new MutationError("FENCE_LOST", "Projection claim lost");
          result.outcome = "processed";
        });
      } finally { await session.endSession(); }
      if (result.outcome === "processed") processed++;
      else if (result.outcome === "needs_attention") needsAttention++;
      else if (result.outcome === "duplicate") duplicates++;
      else if (result.outcome === "deferred") {
        deferred++;
        deferredProjectors.push(result.deferredProjector);
      } else break;
    }
    return { processed, providerAttempts: 0, needsAttention, duplicates, deferred };
  }
  async providerAuditCount() { return this.db.collection(W0E_COLLECTIONS.providerAudit).countDocuments(); }
}
