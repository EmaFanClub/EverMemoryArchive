import { describe, expect, test, vi } from "vitest";
import { OutboxService } from "../outbox_service";
import { OutboxWorker } from "../outbox_worker";
import { createMongo, MongoOutboxDB, type Mongo } from "../../db";

const enqueue = (db: MongoOutboxDB, key: string, maxAttempts = 3, now = 0) =>
  db.enqueue(
    {
      actorId: 1,
      conversationId: 1,
      realm: "default",
      connector: "qq",
      idempotencyKey: key,
      correlationId: key,
      kind: "reply",
      payload: { key },
      maxAttempts,
    },
    now,
  );

describe("Outbox production lifecycle", () => {
  test("rebuild drains pending, honors next retry and exhausts bounded attempts", async () => {
    const mongo: Mongo = await createMongo(
      "",
      "outbox_worker_rebuild",
      "memory",
    );
    await mongo.connect();
    try {
      const db = new MongoOutboxDB(mongo);
      await db.createIndices();
      await enqueue(db, "crash", 2, 0);
      let now = 0;
      const service = new OutboxService(new MongoOutboxDB(mongo), "rebuilt");
      const send = vi.fn().mockResolvedValue({ disposition: "retryable" });
      expect(
        await service.processOne(send, { clock: () => now, retryDelayMs: 10 }),
      ).not.toBeNull();
      expect(
        await service.processOne(send, { clock: () => now, retryDelayMs: 10 }),
      ).toBeNull();
      now = 10;
      expect(
        await service.processOne(send, { clock: () => now, retryDelayMs: 10 }),
      ).not.toBeNull();
      expect((await db.list({ actorId: 1 }))[0]?.status).toBe(
        "needs_attention",
      );
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      await mongo.close();
    }
  });

  test("expired attempting recovery becomes delivery_unknown and is never resent", async () => {
    const mongo: Mongo = await createMongo(
      "",
      "outbox_unknown_recovery",
      "memory",
    );
    await mongo.connect();
    try {
      const db = new MongoOutboxDB(mongo);
      await db.createIndices();
      await enqueue(db, "unknown", 3, 0);
      await db.claim("crashed", 0, 5);
      const send = vi.fn();
      const worker = new OutboxWorker(
        new OutboxService(new MongoOutboxDB(mongo), "new"),
        send,
        { batchSize: 20, pollIntervalMs: 10000 },
      );
      vi.spyOn(Date, "now").mockReturnValue(10);
      await worker.start();
      await worker.stop();
      expect(send).not.toHaveBeenCalled();
      expect((await db.list({ actorId: 1 }))[0]?.status).toBe(
        "delivery_unknown",
      );
      vi.restoreAllMocks();
    } finally {
      await mongo.close();
    }
  });

  test("startup recovery races a second instance claim without resending expired attempts", async () => {
    const mongo: Mongo = await createMongo(
      "",
      "outbox_startup_recover_claim_race",
      "memory",
    );
    await mongo.connect();
    const now = vi.spyOn(Date, "now").mockReturnValue(10);
    try {
      const recoveryDb = new MongoOutboxDB(mongo);
      const claimantDb = new MongoOutboxDB(mongo);
      await recoveryDb.createIndices();
      const send = vi.fn();
      for (let round = 0; round < 10; round += 1) {
        await enqueue(recoveryDb, `startup-race-${round}`, 3, 0);
        const expired = await recoveryDb.claim(`crashed-${round}`, 0, 5);
        expect(expired).not.toBeNull();
        const worker = new OutboxWorker(
          new OutboxService(recoveryDb, `recovery-${round}`),
          send,
          { batchSize: 20, pollIntervalMs: 10_000 },
        );
        const claimant = new OutboxService(claimantDb, `claimant-${round}`);
        const [, claimed] = await Promise.all([
          worker.start(),
          claimant.processOne(send, { clock: () => 10 }),
        ]);
        await worker.stop();
        expect(claimed).toBeNull();
        expect(
          await claimantDb.settle(
            expired!.entity.outboxId,
            expired!.token,
            { status: "delivered" },
            10,
          ),
        ).toBe(false);
      }
      expect(send).not.toHaveBeenCalled();
      const rows = await recoveryDb.list({ actorId: 1, limit: 20 });
      expect(rows).toHaveLength(10);
      expect(rows.every((row) => row.status === "delivery_unknown")).toBe(true);
    } finally {
      now.mockRestore();
      await mongo.close();
    }
  });

  test("running poll recovery races a second instance claim without bridge sends", async () => {
    const mongo: Mongo = await createMongo(
      "",
      "outbox_runtime_recover_claim_race",
      "memory",
    );
    await mongo.connect();
    let wallClock = 1;
    const now = vi.spyOn(Date, "now").mockImplementation(() => wallClock);
    try {
      const recoveryDb = new MongoOutboxDB(mongo);
      const claimantDb = new MongoOutboxDB(mongo);
      await recoveryDb.createIndices();
      const send = vi.fn();
      const worker = new OutboxWorker(
        new OutboxService(recoveryDb, "running-recovery"),
        send,
        { batchSize: 20, pollIntervalMs: 10_000 },
      );
      await worker.start();
      await worker.tick();

      for (let round = 0; round < 10; round += 1) {
        await enqueue(recoveryDb, `runtime-race-${round}`, 3, 0);
        expect(await recoveryDb.claim(`crashed-${round}`, 1, 5)).not.toBeNull();
      }
      wallClock = 10;
      const claimant = new OutboxService(claimantDb, "running-claimant");
      const [recovered, claimed] = await Promise.all([
        worker.tick(),
        claimant.processOne(send, { clock: () => wallClock }),
      ]);
      await worker.stop();

      expect(recovered).toBe(10);
      expect(claimed).toBeNull();
      expect(send).not.toHaveBeenCalled();
      const rows = await recoveryDb.list({ actorId: 1, limit: 20 });
      expect(rows).toHaveLength(10);
      expect(rows.every((row) => row.status === "delivery_unknown")).toBe(true);
    } finally {
      now.mockRestore();
      await mongo.close();
    }
  });

  test("two instances with send longer than lease heartbeat once and stale worker cannot settle", async () => {
    const mongo: Mongo = await createMongo(
      "",
      "outbox_slow_two_instances",
      "memory",
    );
    await mongo.connect();
    try {
      const db = new MongoOutboxDB(mongo);
      await db.createIndices();
      await enqueue(db, "slow", 3, Date.now());
      let sends = 0;
      const slow = async (_e: unknown, signal: AbortSignal) => {
        sends++;
        await new Promise((r) => setTimeout(r, 90));
        expect(signal.aborted).toBe(false);
        return { disposition: "delivered" as const };
      };
      const a = new OutboxService(new MongoOutboxDB(mongo), "a");
      const b = new OutboxService(new MongoOutboxDB(mongo), "b");
      const first = a.processOne(slow, { leaseMs: 45, heartbeatMs: 10 });
      await new Promise((r) => setTimeout(r, 60));
      const second = await b.processOne(slow, { leaseMs: 45, heartbeatMs: 10 });
      expect(second).toBeNull();
      await first;
      expect(sends).toBe(1);
      expect((await db.list({ actorId: 1 }))[0]?.status).toBe("delivered");
    } finally {
      await mongo.close();
    }
  });

  test("authorization revoke cancels pending and prevents bridge send", async () => {
    const mongo: Mongo = await createMongo(
      "",
      "outbox_revoke_worker",
      "memory",
    );
    await mongo.connect();
    try {
      const db = new MongoOutboxDB(mongo);
      await db.createIndices();
      await enqueue(db, "revoke", 3, 0);
      const service = new OutboxService(db, "worker");
      expect(await service.cancelRevoked(1, "qq", 1)).toBe(1);
      const send = vi.fn();
      expect(await service.processOne(send, { clock: () => 2 })).toBeNull();
      expect(send).not.toHaveBeenCalled();
    } finally {
      await mongo.close();
    }
  });
});
