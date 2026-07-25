import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createMongo, MongoOutboxDB, type Mongo } from "../..";

const input = (key = "k", payload: unknown = { text: "hello" }) => ({
  actorId: 1,
  conversationId: 10,
  realm: "default" as const,
  connector: "qq",
  idempotencyKey: key,
  correlationId: key,
  kind: "reply" as const,
  payload,
  maxAttempts: 2,
});
describe("MongoOutboxDB", () => {
  let mongo: Mongo;
  let db: MongoOutboxDB;
  beforeEach(async () => {
    mongo = await createMongo("", "outbox_test", "memory");
    await mongo.connect();
    db = new MongoOutboxDB(mongo);
    await db.createIndices();
  });
  afterEach(() => mongo.close());
  test("atomically dedupes across instances and rejects payload conflict", async () => {
    const other = new MongoOutboxDB(mongo);
    const rows = await Promise.all(
      Array.from({ length: 10 }, () => other.enqueue(input())),
    );
    expect(rows.filter((x) => !x.duplicate)).toHaveLength(1);
    await expect(db.enqueue(input("k", { text: "changed" }))).rejects.toThrow(
      "OUTBOX_IDEMPOTENCY_CONFLICT",
    );
  });
  test("claims once across instances and fences stale tokens", async () => {
    await db.enqueue(input(), 0);
    const other = new MongoOutboxDB(mongo);
    const [a, b] = await Promise.all([
      db.claim("a", 100, 50),
      other.claim("b", 100, 50),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const claim = (a ?? b)!;
    expect(
      await db.settle(
        claim.entity.outboxId,
        "stale",
        { status: "delivered" },
        101,
      ),
    ).toBe(false);
    expect(
      await db.settle(
        claim.entity.outboxId,
        claim.token,
        { status: "delivered", bridgeMessageId: "bridge-1" },
        101,
      ),
    ).toBe(true);
  });
  test("ordinary claim cannot take an expired attempt while atomic recovery terminalizes it", async () => {
    const recoveryDb = new MongoOutboxDB(mongo);
    const claimantDb = new MongoOutboxDB(mongo);
    for (let round = 0; round < 10; round += 1) {
      await db.enqueue(input(`expired-race-${round}`), 0);
      expect(await db.claim(`crashed-${round}`, 0, 5)).not.toBeNull();
    }
    const [recovered, claims] = await Promise.all([
      recoveryDb.recoverExpired(20, 10),
      Promise.all(
        Array.from({ length: 10 }, () => claimantDb.claim("second", 10, 5)),
      ),
    ]);
    expect(recovered).toBe(10);
    expect(claims.every((claim) => claim === null)).toBe(true);
    const rows = await db.list({ actorId: 1, limit: 20 });
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.status === "delivery_unknown")).toBe(true);
  });

  test("classifies retry exhaustion, auth, unknown and authorization revoke", async () => {
    await db.enqueue(input("retry"), 0);
    let c = (await db.claim("a", 0))!;
    await db.settle(
      c.entity.outboxId,
      c.token,
      { status: "failed_retryable", retryAt: 1 },
      0,
    );
    c = (await db.claim("a", 1))!;
    await db.settle(
      c.entity.outboxId,
      c.token,
      { status: "failed_retryable", retryAt: 2 },
      1,
    );
    expect(
      (await db.list({ actorId: 1, status: "needs_attention" }))[0]
        ?.lastErrorCode,
    ).toBeUndefined();
    await db.enqueue(input("auth"), 2);
    c = (await db.claim("a", 2))!;
    await db.settle(
      c.entity.outboxId,
      c.token,
      { status: "needs_attention", errorCode: "AUTH_FAILED" },
      2,
    );
    await db.enqueue(input("unknown"), 3);
    c = (await db.claim("a", 3))!;
    await db.settle(
      c.entity.outboxId,
      c.token,
      { status: "delivery_unknown" },
      3,
    );
    await db.enqueue(input("revoke"), 4);
    expect(await db.cancelByConnector(1, "qq", "revoked", 4)).toBe(1);
    expect((await db.list({ actorId: 1 })).map((x) => x.status)).toEqual(
      expect.arrayContaining([
        "needs_attention",
        "delivery_unknown",
        "cancelled",
      ]),
    );
  });
  test("sandbox real connector and proactive outbound fail closed", async () => {
    await expect(db.enqueue({ ...input(), realm: "sandbox" })).rejects.toThrow(
      "SANDBOX_OUTBOUND_BLOCKED",
    );
    await expect(
      db.enqueue({
        ...input(),
        realm: "sandbox",
        connector: "web",
        kind: "proactive",
      }),
    ).rejects.toThrow("SANDBOX_OUTBOUND_BLOCKED");
  });
});
