import { createHash, randomUUID } from "node:crypto";
import type { Filter } from "mongodb";
import type { Mongo } from "../mongo";
import type {
  OutboxClaim,
  OutboxDB,
  OutboxEnqueue,
  OutboxEntity,
} from "../base";
import { omitMongoId } from "../mongo/utils";

const COLLECTION = "message_outbox";
const hash = (value: unknown) =>
  createHash("sha256").update(stable(value)).digest("hex");
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}
export class MongoOutboxDB implements OutboxDB {
  readonly collections = [COLLECTION];
  constructor(private readonly mongo: Mongo) {}
  async createIndices(): Promise<void> {
    const c = this.mongo.getDb().collection(COLLECTION);
    // Partial uniqueness keeps malformed legacy rows readable and prevents startup failures from them.
    await Promise.all([
      c.createIndex(
        { actorId: 1, idempotencyKey: 1 },
        {
          unique: true,
          partialFilterExpression: {
            schemaVersion: 1,
            idempotencyKey: { $type: "string" },
          },
          name: "outbox_actor_key_v1",
        },
      ),
      c.createIndex(
        { status: 1, availableAt: 1, createdAt: 1 },
        { name: "outbox_claimable" },
      ),
      c.createIndex({ status: 1, leaseUntil: 1 }, { name: "outbox_expired" }),
    ]);
  }
  async enqueue(input: OutboxEnqueue, now = Date.now()) {
    if (!input.idempotencyKey.trim())
      throw new Error("OUTBOX_STABLE_ID_REQUIRED");
    if (
      input.realm === "sandbox" &&
      (input.connector !== "web" || input.kind === "proactive")
    )
      throw new Error("SANDBOX_OUTBOUND_BLOCKED");
    const maxAttempts = input.maxAttempts ?? 5;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20)
      throw new Error("OUTBOX_INVALID_ATTEMPT_BUDGET");
    const payloadHash = hash(input.payload);
    const entity: OutboxEntity = {
      schemaVersion: 1,
      outboxId: randomUUID(),
      ...input,
      payloadHash,
      status: "pending",
      attemptCount: 0,
      maxAttempts,
      availableAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const result = await this.mongo
      .getDb()
      .collection<OutboxEntity>(COLLECTION)
      .findOneAndUpdate(
        { actorId: input.actorId, idempotencyKey: input.idempotencyKey },
        { $setOnInsert: entity },
        { upsert: true, returnDocument: "after", includeResultMetadata: true },
      );
    if (!result.value) throw new Error("Outbox upsert returned no document.");
    if (result.value.payloadHash !== payloadHash)
      throw new Error("OUTBOX_IDEMPOTENCY_CONFLICT");
    return {
      entity: omitMongoId(result.value),
      duplicate: !result.lastErrorObject?.upserted,
    };
  }
  async claim(
    owner: string,
    now = Date.now(),
    leaseMs = 60_000,
    outboxId?: string,
  ): Promise<OutboxClaim | null> {
    if (!owner.trim()) throw new Error("OUTBOX_CLAIM_OWNER_REQUIRED");
    const token = randomUUID();
    const filter: Filter<OutboxEntity> = {
      ...(outboxId ? { outboxId } : {}),
      // Ordinary delivery claims and expired-attempt recovery are disjoint.
      // An expired attempt may already have reached the bridge and must only be
      // terminalized by recoverExpired; it is never eligible for resend here.
      status: { $in: ["pending", "failed_retryable"] },
      availableAt: { $lte: now },
      $expr: { $lt: ["$attemptCount", "$maxAttempts"] },
    };
    const row = await this.mongo
      .getDb()
      .collection<OutboxEntity>(COLLECTION)
      .findOneAndUpdate(
        filter,
        {
          $set: {
            status: "attempting",
            claimToken: token,
            claimOwner: owner,
            leaseUntil: now + leaseMs,
            updatedAt: now,
          },
          $inc: { attemptCount: 1 },
        },
        { sort: { availableAt: 1, createdAt: 1 }, returnDocument: "after" },
      );
    return row ? { entity: omitMongoId(row), token } : null;
  }
  async renew(
    outboxId: string,
    token: string,
    now = Date.now(),
    leaseMs = 60_000,
  ) {
    const r = await this.mongo
      .getDb()
      .collection<OutboxEntity>(COLLECTION)
      .updateOne(
        {
          outboxId,
          status: "attempting",
          claimToken: token,
          leaseUntil: { $gt: now },
        },
        { $set: { leaseUntil: now + leaseMs, updatedAt: now } },
      );
    return r.modifiedCount === 1;
  }
  async settle(
    outboxId: string,
    token: string,
    result: Parameters<OutboxDB["settle"]>[2],
    now = Date.now(),
  ) {
    const c = this.mongo.getDb().collection<OutboxEntity>(COLLECTION);
    const current = await c.findOne({
      outboxId,
      status: "attempting",
      claimToken: token,
      leaseUntil: { $gt: now },
    });
    if (!current) return false;
    let status = result.status;
    if (
      status === "failed_retryable" &&
      current.attemptCount >= current.maxAttempts
    )
      status = "needs_attention";
    const terminal =
      status === "delivered" ||
      status === "delivery_unknown" ||
      status === "needs_attention";
    const r = await c.updateOne(
      {
        outboxId,
        status: "attempting",
        claimToken: token,
        leaseUntil: { $gt: now },
      },
      {
        $set: {
          status,
          updatedAt: now,
          availableAt: result.retryAt ?? current.availableAt,
          ...(result.bridgeMessageId
            ? { bridgeMessageId: result.bridgeMessageId }
            : {}),
          ...(result.errorCode ? { lastErrorCode: result.errorCode } : {}),
          ...(result.error ? { lastError: result.error } : {}),
          ...(terminal ? { completedAt: now } : {}),
          ...(status === "needs_attention" ? { needsAttentionAt: now } : {}),
        },
        $unset: { claimToken: "", claimOwner: "", leaseUntil: "" },
      },
    );
    return r.modifiedCount === 1;
  }
  async cancelByConnector(
    actorId: number,
    connector: string,
    reason: string,
    now = Date.now(),
  ) {
    const r = await this.mongo
      .getDb()
      .collection<OutboxEntity>(COLLECTION)
      .updateMany(
        {
          actorId,
          connector,
          status: { $in: ["pending", "failed_retryable"] },
        },
        {
          $set: {
            status: "cancelled",
            lastErrorCode: "AUTH_REVOKED",
            lastError: reason,
            completedAt: now,
            updatedAt: now,
          },
        },
      );
    return r.modifiedCount;
  }
  async recoverExpired(limit: number, now = Date.now()) {
    const budget = Math.max(0, Math.min(limit, 100));
    const collection = this.mongo
      .getDb()
      .collection<OutboxEntity>(COLLECTION);
    let recovered = 0;
    for (; recovered < budget; recovered += 1) {
      // Selection and terminal transition are one atomic operation. Its state
      // predicate is deliberately mutually exclusive with claim(), so a
      // concurrent worker can neither steal nor resend an unknown delivery.
      const row = await collection.findOneAndUpdate(
        { status: "attempting", leaseUntil: { $lte: now } },
        {
          $set: {
            status: "delivery_unknown",
            completedAt: now,
            updatedAt: now,
            lastErrorCode: "LEASE_EXPIRED_DELIVERY_UNKNOWN",
            lastError:
              "The sender lease expired while delivery outcome was unknown.",
          },
          $unset: { claimToken: "", claimOwner: "", leaseUntil: "" },
        },
        { sort: { leaseUntil: 1, createdAt: 1 }, returnDocument: "after" },
      );
      if (!row) break;
    }
    return recovered;
  }
  async list(request: Parameters<OutboxDB["list"]>[0]) {
    const filter: Record<string, unknown> = { actorId: request.actorId };
    if (request.conversationId !== undefined)
      filter.conversationId = request.conversationId;
    if (request.status) filter.status = request.status;
    return (
      await this.mongo
        .getDb()
        .collection<OutboxEntity>(COLLECTION)
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(Math.max(1, Math.min(request.limit ?? 50, 200)))
        .toArray()
    ).map(omitMongoId);
  }
}
