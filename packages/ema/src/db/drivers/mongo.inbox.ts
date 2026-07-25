import { createHash, randomUUID } from "node:crypto";
import type { Filter } from "mongodb";
import type { Mongo } from "../mongo";
import type {
  InboxClaim,
  InboxDB,
  InboxEntity,
  InboxIngress,
  InboxListRequest,
  InboxOutcome,
} from "../base";
import { omitMongoId } from "../mongo/utils";

const COLLECTION = "message_inbox";
const DEFAULT_MAX_ATTEMPTS = 5;

export function hashInboxPayload(payload: unknown): string {
  return createHash("sha256").update(stableJson(payload)).digest("hex");
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  if (value === undefined) return "undefined";
  if (typeof value === "number" && !Number.isFinite(value)) {
    return JSON.stringify(String(value));
  }
  return JSON.stringify(value);
}

export class MongoInboxDB implements InboxDB {
  readonly collections = [COLLECTION];
  constructor(private readonly mongo: Mongo) {}

  async createIndices(): Promise<void> {
    const collection = this.mongo.getDb().collection(COLLECTION);
    await Promise.all([
      collection.createIndex(
        { actorId: 1, ingressKey: 1 },
        { unique: true, name: "actor_ingress_unique" },
      ),
      collection.createIndex(
        { actorId: 1, status: 1, availableAt: 1, createdAt: 1 },
        { name: "actor_claimable" },
      ),
      collection.createIndex(
        { status: 1, leaseUntil: 1 },
        { name: "expired_leases" },
      ),
    ]);
  }

  async ingest(
    input: InboxIngress,
    now = Date.now(),
  ): Promise<{ entity: InboxEntity; duplicate: boolean }> {
    if (!input.ingressKey.trim()) throw new Error("ingressKey is required.");
    const maxAttempts = input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    if (
      !Number.isInteger(maxAttempts) ||
      maxAttempts < 1 ||
      maxAttempts > 100
    ) {
      throw new Error("maxAttempts must be an integer from 1 to 100.");
    }
    const payloadHash = hashInboxPayload(input.payload);
    const entity: InboxEntity = {
      schemaVersion: 1,
      inboxId: randomUUID(),
      actorId: input.actorId,
      conversationId: input.conversationId,
      ingressKey: input.ingressKey,
      correlationId: input.correlationId,
      payloadHash,
      payload: input.payload,
      status: input.deferUntilWake ? "deferred_until_wake" : "persisted",
      attemptCount: 0,
      maxAttempts,
      availableAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const collection = this.mongo.getDb().collection<InboxEntity>(COLLECTION);
    const result = await collection.findOneAndUpdate(
      { actorId: input.actorId, ingressKey: input.ingressKey },
      { $setOnInsert: entity },
      { upsert: true, returnDocument: "after", includeResultMetadata: true },
    );
    const stored = result.value;
    if (!stored) throw new Error("Inbox upsert returned no document.");
    if (stored.payloadHash !== payloadHash) {
      throw new Error(
        "INBOX_IDEMPOTENCY_CONFLICT: ingress key was reused with a different payload.",
      );
    }
    return {
      entity: omitMongoId(stored),
      duplicate: !result.lastErrorObject?.upserted,
    };
  }

  async claim(
    actorId: number,
    owner: string,
    now = Date.now(),
    leaseMs = 60_000,
    inboxId?: string,
  ): Promise<InboxClaim | null> {
    if (!owner.trim()) throw new Error("claim owner is required.");
    if (!Number.isFinite(leaseMs) || leaseMs <= 0) {
      throw new Error("leaseMs must be positive.");
    }
    const token = randomUUID();
    const collection = this.mongo.getDb().collection<InboxEntity>(COLLECTION);
    const claimable: Filter<InboxEntity> = {
      actorId,
      ...(inboxId ? { inboxId } : {}),
      $or: [
        {
          status: { $in: ["persisted", "failed"] },
          availableAt: { $lte: now },
        },
        { status: "processing", leaseUntil: { $lte: now } },
      ],
      $expr: { $lt: ["$attemptCount", "$maxAttempts"] },
    };
    const claimed = await collection.findOneAndUpdate(
      claimable,
      {
        $set: {
          status: "processing",
          claimToken: token,
          claimOwner: owner,
          leaseUntil: now + leaseMs,
          updatedAt: now,
        },
        $inc: { attemptCount: 1 },
        $unset: { lastError: "", needsAttentionAt: "" },
      },
      { sort: { availableAt: 1, createdAt: 1 }, returnDocument: "after" },
    );
    return claimed ? { entity: omitMongoId(claimed), token } : null;
  }

  async renew(
    inboxId: string,
    token: string,
    now = Date.now(),
    leaseMs = 60_000,
  ): Promise<boolean> {
    const result = await this.mongo
      .getDb()
      .collection<InboxEntity>(COLLECTION)
      .updateOne(
        {
          inboxId,
          status: "processing",
          claimToken: token,
          leaseUntil: { $gt: now },
        },
        { $set: { leaseUntil: now + leaseMs, updatedAt: now } },
      );
    return result.modifiedCount === 1;
  }

  async complete(
    inboxId: string,
    token: string,
    outcome: InboxOutcome,
    now = Date.now(),
  ): Promise<boolean> {
    const result = await this.mongo
      .getDb()
      .collection<InboxEntity>(COLLECTION)
      .updateOne(
        {
          inboxId,
          status: "processing",
          claimToken: token,
          leaseUntil: { $gt: now },
        },
        {
          $set: { status: outcome, outcome, completedAt: now, updatedAt: now },
          $unset: {
            claimToken: "",
            claimOwner: "",
            leaseUntil: "",
            lastError: "",
          },
        },
      );
    return result.modifiedCount === 1;
  }

  async fail(
    inboxId: string,
    token: string,
    error: string,
    retryAt: number,
    now = Date.now(),
  ): Promise<"failed" | "needs_attention" | "stale"> {
    const collection = this.mongo.getDb().collection<InboxEntity>(COLLECTION);
    const current = await collection.findOne({
      inboxId,
      status: "processing",
      claimToken: token,
      leaseUntil: { $gt: now },
    });
    if (!current) return "stale";
    const exhausted = current.attemptCount >= current.maxAttempts;
    const status = exhausted ? "needs_attention" : "failed";
    const result = await collection.updateOne(
      {
        inboxId,
        status: "processing",
        claimToken: token,
        leaseUntil: { $gt: now },
      },
      {
        $set: {
          status,
          lastError: error,
          availableAt: retryAt,
          updatedAt: now,
          ...(exhausted ? { needsAttentionAt: now } : {}),
        },
        $unset: { claimToken: "", claimOwner: "", leaseUntil: "" },
      },
    );
    return result.modifiedCount === 1 ? status : "stale";
  }

  async deferUntilWake(
    inboxId: string,
    token: string,
    now = Date.now(),
  ): Promise<boolean> {
    const result = await this.mongo
      .getDb()
      .collection<InboxEntity>(COLLECTION)
      .updateOne(
        {
          inboxId,
          status: "processing",
          claimToken: token,
          leaseUntil: { $gt: now },
        },
        {
          $set: { status: "deferred_until_wake", updatedAt: now },
          $unset: { claimToken: "", claimOwner: "", leaseUntil: "" },
        },
      );
    return result.modifiedCount === 1;
  }

  async releaseDeferred(
    actorId: number,
    limit: number,
    now = Date.now(),
  ): Promise<number> {
    const ids = await this.mongo
      .getDb()
      .collection<InboxEntity>(COLLECTION)
      .find(
        { actorId, status: "deferred_until_wake" },
        { projection: { inboxId: 1 } },
      )
      .sort({ createdAt: 1 })
      .limit(Math.max(0, limit))
      .toArray();
    if (!ids.length) return 0;
    const result = await this.mongo
      .getDb()
      .collection<InboxEntity>(COLLECTION)
      .updateMany(
        {
          inboxId: { $in: ids.map((item) => item.inboxId) },
          status: "deferred_until_wake",
        },
        { $set: { status: "persisted", availableAt: now, updatedAt: now } },
      );
    return result.modifiedCount;
  }

  async recoverExpired(
    actorId: number,
    limit: number,
    now = Date.now(),
  ): Promise<number> {
    const collection = this.mongo.getDb().collection<InboxEntity>(COLLECTION);
    const expired = await collection
      .find(
        { actorId, status: "processing", leaseUntil: { $lte: now } },
        { projection: { inboxId: 1, attemptCount: 1, maxAttempts: 1 } },
      )
      .sort({ leaseUntil: 1 })
      .limit(Math.max(0, limit))
      .toArray();
    let changed = 0;
    for (const item of expired) {
      const exhausted = item.attemptCount >= item.maxAttempts;
      const result = await collection.updateOne(
        {
          inboxId: item.inboxId,
          actorId,
          status: "processing",
          leaseUntil: { $lte: now },
        },
        {
          $set: {
            status: exhausted ? "needs_attention" : "failed",
            availableAt: now,
            updatedAt: now,
            lastError: "claim lease expired",
            ...(exhausted ? { needsAttentionAt: now } : {}),
          },
          $unset: { claimToken: "", claimOwner: "", leaseUntil: "" },
        },
      );
      changed += result.modifiedCount;
    }
    return changed;
  }

  async list(request: InboxListRequest): Promise<InboxEntity[]> {
    const filter: Filter<InboxEntity> = { actorId: request.actorId };
    if (request.status) filter.status = request.status;
    if (request.conversationId !== undefined)
      filter.conversationId = request.conversationId;
    return (
      await this.mongo
        .getDb()
        .collection<InboxEntity>(COLLECTION)
        .find(filter)
        .sort({ createdAt: -1 })
        .limit(Math.min(Math.max(request.limit ?? 50, 1), 200))
        .toArray()
    ).map(omitMongoId);
  }
}
