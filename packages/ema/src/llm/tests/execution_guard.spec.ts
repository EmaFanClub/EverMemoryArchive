import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MongoClient } from "mongodb";
import { createMongo, MongoGlobalConfigDB, type Mongo } from "../../db";
import { ModelExecutionGuard } from "../execution_guard";
import { wrapWithRetry, RetryConfig } from "../retry";

describe("atomic Mongo model execution admission", () => {
  let owner: Mongo;
  let client2: MongoClient;
  let first: MongoGlobalConfigDB;
  let second: MongoGlobalConfigDB;
  beforeEach(async () => {
    owner = await createMongo("", `atomic_gate_${Date.now()}`, "memory");
    await owner.connect();
    client2 = new MongoClient(owner.getUri());
    await client2.connect();
    first = new MongoGlobalConfigDB(owner);
    const mongo2 = {
      getDb: () => client2.db(new URL(owner.getUri()).pathname.slice(1)),
    } as unknown as Mongo;
    second = new MongoGlobalConfigDB(mongo2);
    await first.initializeModelExecution({
      maxConcurrent: 4,
      maxAttemptsPerWindow: 12,
      windowMs: 10_000,
      leaseMs: 100,
      consecutiveFailureThreshold: 100,
    });
  });
  afterEach(async () => {
    await client2.close();
    await owner.close();
  });

  test("two clients enforce strict global concurrency and attempt window", async () => {
    const guards = [new ModelExecutionGuard(), new ModelExecutionGuard()];
    guards[0].configure(first);
    guards[1].configure(second);
    let active = 0,
      maximum = 0;
    const calls = Array.from({ length: 12 }, (_, i) =>
      guards[i % 2].execute(async () => {
        active++;
        maximum = Math.max(maximum, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return i;
      }),
    );
    await expect(Promise.all(calls)).resolves.toHaveLength(12);
    expect(maximum).toBeLessThanOrEqual(4);
    await expect(
      guards[0].execute(async () => "forbidden"),
    ).rejects.toMatchObject({
      code: "MODEL_EXECUTION_BUDGET_EXHAUSTED",
      retryable: false,
    });
    expect((await first.getModelExecution()).state.attempts).toHaveLength(12);
  });

  test("pause is visible to an existing guard at its next admission", async () => {
    const guard = new ModelExecutionGuard();
    guard.configure(second);
    await expect(guard.execute(async () => "before")).resolves.toBe("before");

    const updated = await first.updateModelExecutionPolicy({
      manualPaused: true,
    });
    expect(updated.policy.policyVersion).toBe(2);
    const provider = vi.fn(async () => "after");

    await expect(guard.execute(provider)).rejects.toMatchObject({
      code: "MODEL_EXECUTION_PAUSED",
    });
    expect(provider).not.toHaveBeenCalled();
  });

  test("resume is visible to an existing paused guard without reload", async () => {
    const guard = new ModelExecutionGuard();
    guard.configure(second);
    await first.updateModelExecutionPolicy({ manualPaused: true });
    await expect(guard.execute(async () => "blocked")).rejects.toMatchObject({
      code: "MODEL_EXECUTION_PAUSED",
    });

    const updated = await first.updateModelExecutionPolicy({
      manualPaused: false,
    });
    expect(updated.policy.policyVersion).toBe(3);

    await expect(guard.execute(async () => "resumed")).resolves.toBe("resumed");
  });

  test("expired leases recover and success/failure settle by attempt id", async () => {
    expect(await first.tryAcquireModelExecution("abandoned", 1_000)).toBe(true);
    expect((await first.getModelExecution()).state.leases).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 110));
    // Caller time is ignored; expiry follows Mongo server time.
    const acquired = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        second.tryAcquireModelExecution(`next-${i}`, 1_101),
      ),
    );
    expect(acquired.filter(Boolean)).toHaveLength(4);
    await first.settleModelExecution("next-0", false, 1_102);
    await second.settleModelExecution("next-1", true, 1_103);
    await first.settleModelExecution("next-0", true, 1_104); // duplicate ignored
    const state = (await first.getModelExecution()).state;
    expect(state.attempts.find((a) => a.attemptId === "next-0")?.ok).toBe(
      false,
    );
    expect(state.attempts.find((a) => a.attemptId === "next-1")?.ok).toBe(true);
    expect(state.leases.map((l) => l.attemptId)).not.toContain("next-0");
  });

  test("concurrent outcomes cannot last-write-wins close or shorten circuit", async () => {
    await first.updateModelExecutionPolicy({
      consecutiveFailureThreshold: 1,
      circuitCooldownMs: 1_000,
    });
    expect(await first.tryAcquireModelExecution("failure", 2_000)).toBe(true);
    expect(await second.tryAcquireModelExecution("success", 2_000)).toBe(true);
    await Promise.all([
      first.settleModelExecution("failure", false, 2_010),
      second.settleModelExecution("success", true, 2_011),
    ]);
    const state = (await first.getModelExecution()).state;
    expect(state.circuitOpenUntil).toBeGreaterThan(Date.now());
    expect(state.circuitReason).toBe("consecutive_failures");
  });

  test("opposite one-hour client skews cannot bypass concurrency or window", async () => {
    await first.updateModelExecutionPolicy({
      maxConcurrent: 2,
      maxAttemptsPerWindow: 2,
      windowMs: 10_000,
      leaseMs: 1_000,
    });
    const ahead = Date.now() + 3_600_000;
    const behind = Date.now() - 3_600_000;
    expect(await first.tryAcquireModelExecution("ahead-1", ahead)).toBe(true);
    expect(await second.tryAcquireModelExecution("behind-1", behind)).toBe(
      true,
    );
    expect(await first.tryAcquireModelExecution("ahead-over", ahead)).toBe(
      false,
    );
    await first.releaseModelExecution("ahead-1");
    await second.releaseModelExecution("behind-1");
    expect(await second.tryAcquireModelExecution("behind-window", behind)).toBe(
      false,
    );
  });

  test("opposite one-hour client skews cannot bypass lease or circuit", async () => {
    await first.updateModelExecutionPolicy({
      maxConcurrent: 1,
      maxAttemptsPerWindow: 20,
      consecutiveFailureThreshold: 1,
      circuitCooldownMs: 1_000,
      leaseMs: 1_000,
    });
    const ahead = Date.now() + 3_600_000;
    const behind = Date.now() - 3_600_000;
    expect(await first.tryAcquireModelExecution("leased", behind)).toBe(true);
    expect(await second.tryAcquireModelExecution("lease-skew", ahead)).toBe(
      false,
    );
    expect(await second.renewModelExecution("leased", ahead)).toBe(true);
    await first.settleModelExecution("leased", false, behind);
    expect(await second.tryAcquireModelExecution("circuit-skew", ahead)).toBe(
      false,
    );
    const state = (await first.getModelExecution()).state;
    expect(state.circuitOpenUntil).toBeGreaterThan(Date.now());
  });

  test("Mongo failure is fail closed and guard error bypasses retry", async () => {
    const unavailable = {
      tryAcquireModelExecution: async () => {
        throw new Error("down");
      },
    } as any;
    const guard = new ModelExecutionGuard();
    guard.configure(unavailable);
    const provider = vi.fn(async () => "unsafe");
    const retried = wrapWithRetry(
      () => guard.execute(provider),
      new RetryConfig(true, 5, 0, 0),
    );
    await expect(retried()).rejects.toMatchObject({
      code: "MODEL_EXECUTION_STATE_UNAVAILABLE",
      retryable: false,
    });
    expect(provider).not.toHaveBeenCalled();
  });
  test("heartbeats keep long provider calls within the strict two-client bound", async () => {
    const guards = [new ModelExecutionGuard(), new ModelExecutionGuard()];
    guards[0].configure(first);
    guards[1].configure(second);
    let active = 0;
    let maximum = 0;
    const calls = Array.from({ length: 12 }, (_, index) =>
      guards[index % 2].execute(async () => {
        active++;
        maximum = Math.max(maximum, active);
        await new Promise((resolve) => setTimeout(resolve, 220));
        active--;
        return index;
      }),
    );
    await expect(Promise.all(calls)).resolves.toHaveLength(12);
    expect(maximum).toBeLessThanOrEqual(4);
    expect((await first.getModelExecution()).state.leases).toHaveLength(0);
  });

  test("renewal is attempt-id fenced and cannot revive an expired lease", async () => {
    const acquiredAt = Date.now();
    expect(await first.tryAcquireModelExecution("owned", acquiredAt)).toBe(
      true,
    );
    expect(await second.renewModelExecution("other", acquiredAt + 1)).toBe(
      false,
    );
    await new Promise((resolve) => setTimeout(resolve, 110));
    expect(
      await first.renewModelExecution("owned", acquiredAt - 3_600_000),
    ).toBe(false);
  });

  test("renew failure aborts provider, drains active callback, and releases timers", async () => {
    let renewals = 0;
    const store = {
      tryAcquireModelExecution: vi.fn(async () => true),
      getModelExecution: vi.fn(),
      renewModelExecution: vi.fn(async () => {
        renewals++;
        return false;
      }),
      settleModelExecution: vi.fn(async () => undefined),
      releaseModelExecution: vi.fn(async () => undefined),
    } as any;
    store.tryAcquireModelExecution.mockImplementation(
      async (attemptId: string) => {
        store.getModelExecution.mockResolvedValue({
          policy: { ...(await first.getModelExecution()).policy, leaseMs: 90 },
          state: {
            attempts: [],
            leases: [{ attemptId, expiresAt: Date.now() + 90 }],
            consecutiveFailures: 0,
          },
        });
        return true;
      },
    );
    const guard = new ModelExecutionGuard();
    guard.configure(store);
    let active = 0;
    const provider = vi.fn(async (signal: AbortSignal) => {
      active++;
      try {
        await new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        );
      } finally {
        active--;
      }
    });
    const retried = wrapWithRetry(
      () => guard.execute(provider),
      new RetryConfig(true, 5, 0, 0),
    );
    await expect(retried()).rejects.toMatchObject({
      code: "MODEL_EXECUTION_STATE_UNAVAILABLE",
      retryable: false,
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(active).toBe(0);
    const countAfterCompletion = renewals;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(renewals).toBe(countAfterCompletion);
  });

  test("provider timeout aborts and drains callback without retry", async () => {
    await first.updateModelExecutionPolicy({ leaseMs: 60 });
    const guard = new ModelExecutionGuard();
    guard.configure(first);
    let active = 0;
    const provider = vi.fn(async (signal: AbortSignal) => {
      active++;
      try {
        await new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        );
      } finally {
        active--;
      }
    });
    const retried = wrapWithRetry(
      () => guard.execute(provider),
      new RetryConfig(true, 5, 0, 0),
    );
    await expect(retried()).rejects.toMatchObject({
      name: "AbortError",
      retryable: false,
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(active).toBe(0);
    expect((await first.getModelExecution()).state.leases).toHaveLength(0);
  });
});

describe("registry lifetime admission on the shared Mongo writer", () => {
  const reservation = (overrides: Record<string, unknown> = {}) => ({
    exitId: "ema.actor.chat.text",
    naturalKey: "conversation:1:turn:2",
    kind: "text",
    maximumAttempts: 2,
    maximumInputTokens: 10,
    maximumOutputTokens: 6,
    reservedInputTokens: 5,
    reservedOutputTokens: 3,
    ...overrides,
  });
  let mongo: Mongo;
  let store: MongoGlobalConfigDB;
  beforeEach(async () => {
    mongo = await createMongo("", `registry_gate_${Date.now()}`, "memory");
    await mongo.connect();
    store = new MongoGlobalConfigDB(mongo);
    await store.initializeModelExecution({
      maxConcurrent: 10,
      maxAttemptsPerWindow: 100,
      windowMs: 10,
      leaseMs: 1_000,
      consecutiveFailureThreshold: 100,
    });
  });
  afterEach(async () => mongo.close());

  test("two clients atomically compete on one natural-key lifetime cap", async () => {
    const second = new MongoGlobalConfigDB(mongo);
    const won = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        (i % 2 ? store : second).tryAcquireModelExecution(
          `race-${i}`,
          Date.now(),
          reservation(),
        ),
      ),
    );
    expect(won.filter(Boolean)).toHaveLength(2);
  });

  test("new guard after restart observes settled usage and unknown keeps reservation", async () => {
    expect(
      await store.tryAcquireModelExecution("known", 0, reservation()),
    ).toBe(true);
    await store.settleModelExecution("known", true, 0, {
      inputTokens: 2,
      outputTokens: 1,
    });
    expect(
      await store.tryAcquireModelExecution("unknown", 0, reservation()),
    ).toBe(true);
    await store.settleModelExecution("unknown", false, 0);
    const restarted = new ModelExecutionGuard();
    restarted.configure(new MongoGlobalConfigDB(mongo));
    const provider = vi.fn(async () => "no");
    await expect(
      restarted.execute(provider, undefined, reservation()),
    ).rejects.toMatchObject({ code: "MODEL_EXECUTION_BUDGET_EXHAUSTED" });
    expect(provider).not.toHaveBeenCalled();
    const attempts = (await store.getModelExecution()).state.attempts;
    expect(attempts.find((x) => x.attemptId === "known")?.usage).toEqual({
      inputTokens: 2,
      outputTokens: 1,
    });
    expect(
      attempts.find((x) => x.attemptId === "unknown")?.usage,
    ).toBeUndefined();
  });

  test("a retry is a fresh reservation and cannot exceed the natural-key attempt cap", async () => {
    const guard = new ModelExecutionGuard();
    guard.configure(store);
    const provider = vi.fn(async () => {
      throw new Error("retryable provider failure");
    });
    const retried = wrapWithRetry(
      () =>
        guard.execute(provider, undefined, reservation({ maximumAttempts: 1 })),
      new RetryConfig(true, 3, 0, 0),
    );
    await expect(retried()).rejects.toMatchObject({
      code: "MODEL_EXECUTION_BUDGET_EXHAUSTED",
      retryable: false,
    });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  test("attempt id is idempotent and same exit/natural-key cannot confuse kind", async () => {
    expect(await store.tryAcquireModelExecution("same", 0, reservation())).toBe(
      true,
    );
    expect(await store.tryAcquireModelExecution("same", 0, reservation())).toBe(
      false,
    );
    expect(
      await store.tryAcquireModelExecution(
        "confused",
        0,
        reservation({ kind: "embedding" }),
      ),
    ).toBe(false);
  });
});
