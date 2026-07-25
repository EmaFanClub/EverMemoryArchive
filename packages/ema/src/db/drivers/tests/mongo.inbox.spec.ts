import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createMongo, MongoInboxDB, type Mongo } from "../..";

const ingress = (key: string, maxAttempts = 3) => ({
  actorId: 1,
  conversationId: 2,
  ingressKey: key,
  correlationId: `corr-${key}`,
  payload: { kind: "chat", text: key },
  maxAttempts,
});
describe("MongoInboxDB", () => {
  let mongo: Mongo;
  let db: MongoInboxDB;
  beforeEach(async () => {
    mongo = await createMongo("", `test_inbox_${Date.now()}`, "memory");
    await mongo.connect();
    db = new MongoInboxDB(mongo);
    await db.createIndices();
  });
  afterEach(async () => {
    await mongo.close();
  });
  test("atomically deduplicates equal payload and rejects key conflicts", async () => {
    expect((await db.ingest(ingress("same"), 10)).duplicate).toBe(false);
    expect((await db.ingest(ingress("same"), 20)).duplicate).toBe(true);
    await expect(
      db.ingest({ ...ingress("same"), payload: { changed: true } }, 30),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
    expect((await db.list({ actorId: 1 })).length).toBe(1);
  });
  test("validates bounded attempts and fences completion after lease expiry", async () => {
    await expect(
      db.ingest({ ...ingress("invalid"), maxAttempts: 0 }, 10),
    ).rejects.toThrow("maxAttempts");
    await db.ingest({ ...ingress("undefined"), payload: undefined }, 10);
    const claim = await db.claim(1, "owner", 20, 10);
    expect(claim).not.toBeNull();
    expect(
      await db.complete(claim!.entity.inboxId, claim!.token, "responded", 30),
    ).toBe(false);
  });

  test("allows only one of two instances to claim and fences old token", async () => {
    await db.ingest(ingress("race"), 10);
    const [a, b] = await Promise.all([
      db.claim(1, "a", 20, 10),
      db.claim(1, "b", 20, 10),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const first = (a ?? b)!;
    expect(await db.recoverExpired(1, 20, 31)).toBe(1);
    const second = await db.claim(1, "b", 32, 10);
    expect(second).not.toBeNull();
    expect(
      await db.complete(first.entity.inboxId, first.token, "responded", 33),
    ).toBe(false);
    expect(
      await db.complete(second!.entity.inboxId, second!.token, "responded", 34),
    ).toBe(true);
    expect((await db.list({ actorId: 1 }))[0].status).toBe("responded");
  });
  test("defers sleeping messages and releases bounded wake batches 1/20/21/100", async () => {
    for (const count of [1, 20, 21, 100]) {
      const actorId = count + 10;
      for (let i = 0; i < count; i++)
        await db.ingest(
          { ...ingress(`${count}-${i}`), actorId, deferUntilWake: true },
          i,
        );
      expect(await db.releaseDeferred(actorId, 20, 1000)).toBe(
        Math.min(count, 20),
      );
      const rows = await db.list({ actorId, limit: 200 });
      expect(rows.filter((row) => row.status === "persisted")).toHaveLength(
        Math.min(count, 20),
      );
      expect(
        rows.filter((row) => row.status === "deferred_until_wake"),
      ).toHaveLength(Math.max(0, count - 20));
    }
  });
  test("persists across repository reconstruction and exhausts to needs_attention", async () => {
    await db.ingest(ingress("restart", 2), 10);
    const rebuilt = new MongoInboxDB(mongo);
    let claim = await rebuilt.claim(1, "one", 20, 10);
    expect(claim).not.toBeNull();
    expect(
      await rebuilt.fail(claim!.entity.inboxId, claim!.token, "first", 21, 20),
    ).toBe("failed");
    claim = await db.claim(1, "two", 22, 10);
    expect(claim).not.toBeNull();
    expect(
      await db.fail(claim!.entity.inboxId, claim!.token, "second", 23, 22),
    ).toBe("needs_attention");
    expect(await db.claim(1, "three", 24, 10)).toBeNull();
  });
  test("does not infer or replay legacy conversation messages", async () => {
    await mongo
      .getDb()
      .collection("conversation_messages")
      .insertOne({
        actorId: 1,
        conversationId: 2,
        msgId: 1,
        message: { kind: "user" },
      });
    expect(await db.recoverExpired(1, 20, 100)).toBe(0);
    expect(await db.list({ actorId: 1 })).toEqual([]);
  });
});
