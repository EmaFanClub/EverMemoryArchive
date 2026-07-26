import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MongoClient } from "mongodb";
import { afterEach, describe, expect, it } from "vitest";
import { MongoGlobalConfigDB } from "../db/drivers/mongo.global_config.js";
import { MongoG2LifetimeBudget, type G2HardCaps } from "./g2-sandbox.js";
import { startPersistentG2Mongo } from "./g2-mongo-lifecycle.js";

const roots: string[] = [];
const caps: G2HardCaps = {
  policyVersion: "restart-test-v1",
  textProviderAttempts: 2,
  embeddingProviderAttempts: 0,
  inputTokens: 100,
  outputTokens: 100,
  totalTokens: 200,
  retrievalTokens: 0,
  contextItems: 10,
  perTaskTextAttempts: 1,
  perAttemptInputTokens: 50,
  perAttemptOutputTokens: 50,
  concurrency: 1,
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe.sequential("G2 stage-scoped Mongo lifecycle", () => {
  it("retains settled budget and guard attempts after stop and C2 reopen", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "g2-mongo-restart-"));
    roots.push(root);
    const runId = "prepare-P0-C1-stop-C2";

    const c1Mongo = await startPersistentG2Mongo(root, runId);
    const first = new MongoClient(c1Mongo.uri);
    await first.connect();
    const dbName = "g2_restart_contract";
    const guard1 = new MongoGlobalConfigDB({ getDb: () => first.db(dbName) } as never);
    await guard1.initializeModelExecution({ maxConcurrent: 1, maxAttemptsPerWindow: 2, windowMs: 86_400_000 });
    expect(await guard1.tryAcquireModelExecution("C1-attempt", Date.now())).toBe(true);
    await guard1.settleModelExecution("C1-attempt", true, Date.now());
    const budget1 = new MongoG2LifetimeBudget(first.db(dbName), runId, caps);
    await budget1.initialize();
    const reservation = await budget1.reserveText({ taskNaturalKey: "C1-cell", inputTokens: 20, outputTokens: 10, contextItems: 1 });
    expect(reservation).toBeDefined();
    expect(await budget1.settleText(reservation!.reservationId, { inputTokens: 7, outputTokens: 4 }, "ok")).toBe("settled");
    const firstPort = c1Mongo.port;
    await first.close();
    await c1Mongo.stop();

    const c2Mongo = await startPersistentG2Mongo(root, runId);
    expect(c2Mongo.port).toBe(firstPort);
    const second = new MongoClient(c2Mongo.uri);
    await second.connect();
    const guard2 = new MongoGlobalConfigDB({ getDb: () => second.db(dbName) } as never);
    await guard2.initializeModelExecution({ maxConcurrent: 1, maxAttemptsPerWindow: 2, windowMs: 86_400_000 });
    expect((await guard2.getModelExecution()).state.attempts.map((item) => item.attemptId)).toContain("C1-attempt");
    const budget2 = new MongoG2LifetimeBudget(second.db(dbName), runId, caps);
    await budget2.initialize();
    expect(await budget2.reserveText({ taskNaturalKey: "C1-cell", inputTokens: 20, outputTokens: 10, contextItems: 1 })).toBeUndefined();
    expect(await budget2.snapshot()).toMatchObject({
      used: { textProviderAttempts: 1, inputTokens: 7, outputTokens: 4, totalTokens: 11 },
      reservations: [{ state: "settled", actualUsage: { inputTokens: 7, outputTokens: 4 } }],
    });
    await second.close();
    await c2Mongo.stop();
  }, 60_000);

  it("fails closed when another process/stage owns the same dbPath", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "g2-mongo-owner-"));
    roots.push(root);
    const mongo = await startPersistentG2Mongo(root, "owner-test");
    await expect(startPersistentG2Mongo(root, "owner-test")).rejects.toThrow("owns the isolated Mongo");
    await mongo.stop();
  }, 60_000);
});
