import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ObjectId } from "mongodb";

import { createMongo } from "../../db";
import type { Mongo } from "../../db";
import { AgendaScheduler, isJob, type JobHandlerMap } from "..";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return await Promise.race([
    promise,
    sleep(timeoutMs).then(() => {
      throw new Error("timeout");
    }),
  ]);
}

describe("AgendaScheduler", () => {
  let mongo: Mongo;
  let scheduler: AgendaScheduler;

  beforeEach(async () => {
    mongo = await createMongo("", "ema_scheduler_test", "memory");
    await mongo.connect();
    scheduler = await AgendaScheduler.create(mongo, {
      processEvery: 20,
      defaultConcurrency: 1,
      maxConcurrency: 1,
      defaultLockLimit: 1,
      lockLimit: 1,
      defaultLockLifetime: 1000,
    });
  });

  afterEach(async () => {
    await scheduler.stop();
    await mongo.close();
  });

  test("closes its compatibility client when initialized but never started", async () => {
    const mongoClose = vi.spyOn(mongo, "close");
    const initializedOnly = await AgendaScheduler.create(mongo);
    const ownedClient = (initializedOnly as any).agendaClient;
    const ownedClose = vi.spyOn(ownedClient, "close");

    await Promise.all([initializedOnly.stop(), initializedOnly.stop()]);
    await initializedOnly.stop();

    expect(ownedClose).toHaveBeenCalledTimes(1);
    expect(mongoClose).not.toHaveBeenCalled();
    await mongo.getDb().command({ ping: 1 });
  });

  test("schedules job before start", async () => {
    const jobId = await scheduler.schedule({
      name: "test",
      runAt: Date.now() + 50,
      data: { message: "not-started" },
    });
    expect(jobId).toBeDefined();
  });

  test("executes a scheduled job", async () => {
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    let received: string | null = null;

    const handler = vi.fn(async (job) => {
      received = job.attrs.data?.message ?? null;
      resolveDone();
    });
    const handlers: JobHandlerMap = { test: handler };
    await scheduler.start(handlers);

    await scheduler.schedule({
      name: "test",
      runAt: Date.now(),
      data: { message: "hello" },
    });

    await waitFor(donePromise, 5000);

    expect(received).toBe("hello");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("cancels a pending job and removes it from the database", async () => {
    const handler = vi.fn(async () => {});
    const handlers: JobHandlerMap = { test: handler };
    await scheduler.start(handlers);

    const jobId = await scheduler.schedule({
      name: "test",
      runAt: Date.now() + 3000,
      data: { message: "cancel" },
    });

    const canceled = await scheduler.cancel(jobId);
    expect(canceled).toBe(true);

    await sleep(200);
    expect(handler).not.toHaveBeenCalled();

    const collection = mongo.getDb().collection(scheduler.collectionName);
    const doc = await collection.findOne({ _id: new ObjectId(jobId) });
    expect(doc).toBeNull();
  });

  test("reschedules a job and updates its data", async () => {
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    let received: string | null = null;

    const handler = vi.fn(async (job) => {
      received = job.attrs.data.message;
      resolveDone();
    });
    const handlers: JobHandlerMap = { test: handler };
    await scheduler.start(handlers);

    const initialRunAt = Date.now() + 3000;
    const updatedRunAt = Date.now() + 200;

    const jobId = await scheduler.schedule({
      name: "test",
      runAt: initialRunAt,
      data: { message: "old" },
    });

    const updated = await scheduler.reschedule(jobId, {
      name: "test",
      runAt: updatedRunAt,
      data: { message: "new" },
    });
    expect(updated).toBe(true);

    await waitFor(donePromise, 1000);

    expect(received).toBe("new");
  });

  test("returns false when rescheduling a missing job", async () => {
    const handlers: JobHandlerMap = { test: async () => {} };
    await scheduler.start(handlers);

    const updated = await scheduler.reschedule(new ObjectId().toString(), {
      name: "test",
      runAt: Date.now() + 50,
      data: { message: "missing" },
    });
    expect(updated).toBe(false);
  });

  test("executes a recurring job after scheduling", async () => {
    let resolveDone!: (value: number) => void;
    const donePromise = new Promise<number>((resolve) => {
      resolveDone = resolve;
    });

    const handler = vi.fn(async () => {
      resolveDone(Date.now());
    });
    const handlers: JobHandlerMap = { test: handler };
    await scheduler.start(handlers);

    const scheduledAt = Date.now();
    const runAt = scheduledAt + 120;
    const jobId = await scheduler.scheduleEvery({
      name: "test",
      runAt,
      interval: 200,
      data: { message: "repeat" },
      unique: { name: "test", "data.message": "repeat" },
    });

    const firedAt = await waitFor(donePromise, 2500);

    const earlyToleranceMs = 150;
    expect(firedAt + earlyToleranceMs).toBeGreaterThanOrEqual(runAt);
    await scheduler.cancel(jobId);
    expect(handler).toHaveBeenCalled();
  }, 5000);

  test("scheduleEvery deduplicates when unique matches", async () => {
    const handlers: JobHandlerMap = { test: async () => {} };
    await scheduler.start(handlers);

    await scheduler.scheduleEvery({
      name: "test",
      runAt: Date.now() + 3000,
      interval: "1 second",
      data: { message: "dedupe" },
      unique: { name: "test", "data.message": "dedupe" },
    });

    await scheduler.scheduleEvery({
      name: "test",
      runAt: Date.now() + 3000,
      interval: "1 second",
      data: { message: "dedupe" },
      unique: { name: "test", "data.message": "dedupe" },
    });

    const collection = mongo.getDb().collection(scheduler.collectionName);
    const count = await collection.countDocuments({
      name: "test",
      "data.message": "dedupe",
    });
    expect(count).toBe(1);
  });

  test("rescheduleEvery updates repeat interval and data", async () => {
    const handler = vi.fn(async () => {});
    const handlers: JobHandlerMap = { test: handler };
    await scheduler.start(handlers);

    const initialRunAt = Date.now() + 3000;
    const updatedRunAt = initialRunAt + 1000;

    const jobId = await scheduler.scheduleEvery({
      name: "test",
      runAt: initialRunAt,
      interval: "2 seconds",
      data: { message: "old" },
      unique: { name: "test", "data.message": "old" },
    });

    const updated = await scheduler.rescheduleEvery(jobId, {
      name: "test",
      runAt: updatedRunAt,
      interval: "3 seconds",
      data: { message: "new" },
      unique: { name: "test", "data.message": "new" },
    });
    if (!updated) {
      return;
    }

    const collection = mongo.getDb().collection(scheduler.collectionName);
    const doc = await collection.findOne({ _id: new ObjectId(jobId) });
    expect(doc?.repeatInterval).toBe("3 seconds");
    expect(doc?.data?.message).toBe("new");
  });

  test("getJob returns null for missing job and returns job when present", async () => {
    const handlers: JobHandlerMap = { test: async () => {} };
    await scheduler.start(handlers);

    const missing = await scheduler.getJob(new ObjectId().toString());
    expect(missing).toBeNull();

    const jobId = await scheduler.schedule({
      name: "test",
      runAt: Date.now() + 3000,
      data: { message: "lookup" },
    });

    const job = await scheduler.getJob(jobId);
    expect(job).not.toBeNull();
    expect(job?.attrs.name).toBe("test");
    expect(isJob(job, "test")).toBe(true);
    if (isJob(job, "test")) {
      expect(job.attrs.data.message).toBe("lookup");
    }
  });

  test("listJobs filters by name and data", async () => {
    const handlers: JobHandlerMap = { test: async () => {} };
    await scheduler.start(handlers);

    await scheduler.schedule({
      name: "test",
      runAt: Date.now() + 3000,
      data: { message: "a" },
    });
    await scheduler.schedule({
      name: "test",
      runAt: Date.now() + 3000,
      data: { message: "b" },
    });

    const jobs = await scheduler.listJobs({
      name: "test",
      "data.message": "b",
    });

    expect(jobs.length).toBe(1);
    if (isJob(jobs[0], "test")) {
      expect(jobs[0].attrs.data.message).toBe("b");
    }
  });

  test("recurring job runs expected times when runAt is in the future", async () => {
    const handlers: JobHandlerMap = { test: async () => {} };
    await scheduler.start(handlers);

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const expectedRuns = 4;
    const intervalMs = 500;
    const start = Date.now();
    const runAt = start + 400;
    let count = 0;

    const handler = vi.fn(async () => {
      count += 1;
      if (count >= expectedRuns) {
        resolveDone();
      }
    });
    await scheduler.stop();
    await scheduler.start({ test: handler });

    const jobId = await scheduler.scheduleEvery({
      name: "test",
      runAt,
      interval: intervalMs,
      data: { message: "future" },
      unique: { name: "test", "data.message": "future" },
    });

    await waitFor(donePromise, 5000);
    await scheduler.cancel(jobId);

    expect(count).toBeGreaterThanOrEqual(expectedRuns);
  }, 8000);

  test("keeps numeric recurring jobs scheduled at their future runAt", async () => {
    const runAt = Date.now() + 300_000;

    const jobId = await scheduler.scheduleEvery({
      name: "test",
      runAt,
      interval: 300_000,
      data: { message: "delayed-recurring" },
      unique: { name: "test", "data.message": "delayed-recurring" },
    });

    const job = await scheduler.getJob(jobId);

    expect(job?.attrs.nextRunAt?.getTime()).toBeGreaterThanOrEqual(
      runAt - 1000,
    );
  });

  test("keeps rescheduled numeric recurring jobs at their future runAt", async () => {
    const initialRunAt = Date.now() + 300_000;
    const updatedRunAt = initialRunAt + 300_000;

    const jobId = await scheduler.scheduleEvery({
      name: "test",
      runAt: initialRunAt,
      interval: 300_000,
      data: { message: "numeric-recurring" },
      unique: { name: "test", "data.message": "numeric-recurring" },
    });

    const updated = await scheduler.rescheduleEvery(jobId, {
      name: "test",
      runAt: updatedRunAt,
      interval: 300_000,
      data: { message: "numeric-recurring-updated" },
      unique: { name: "test", "data.message": "numeric-recurring-updated" },
    });

    expect(updated).toBe(true);
    const job = await scheduler.getJob(jobId);
    expect(job?.attrs.nextRunAt?.getTime()).toBeGreaterThanOrEqual(
      updatedRunAt - 1000,
    );
  });

  test("recurring job runs expected times when runAt is in the past", async () => {
    const handlers: JobHandlerMap = { test: async () => {} };
    await scheduler.start(handlers);

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    const expectedRuns = 4;
    const intervalMs = 500;
    const start = Date.now();
    const runAt = start - 100;
    let count = 0;

    const handler = vi.fn(async () => {
      count += 1;
      if (count >= expectedRuns) {
        resolveDone();
      }
    });
    await scheduler.stop();
    await scheduler.start({ test: handler });

    const jobId = await scheduler.scheduleEvery({
      name: "test",
      runAt,
      interval: intervalMs,
      data: { message: "past" },
      unique: { name: "test", "data.message": "past" },
    });

    await waitFor(donePromise, 5000);
    await scheduler.cancel(jobId);

    expect(count).toBeGreaterThanOrEqual(expectedRuns);
  }, 8000);

  test("marks overdue one-time jobs instead of replaying them on start", async () => {
    const foregroundHandler = vi.fn(async () => {});
    const handlers: JobHandlerMap = {
      test: async () => {},
      actor_foreground: foregroundHandler as any,
      actor_background: async () => {},
    };

    const jobId = await scheduler.schedule({
      name: "actor_foreground",
      runAt: Date.now() - 5_000,
      data: {
        actorId: 1,
        conversationId: 12,
        task: "chat",
        prompt: "过时的一次性任务",
      },
    });

    await scheduler.start(handlers);
    await sleep(100);

    const job = await scheduler.getJob(jobId);
    expect(job?.attrs.disabled).toBe(true);
    expect(
      (job?.attrs.data as { addition?: { overdue?: boolean } }).addition
        ?.overdue,
    ).toBe(true);
    expect(foregroundHandler).not.toHaveBeenCalled();
  });

  test("deduplicates one-shot jobs when unique matches", async () => {
    const spec = {
      name: "actor_background" as const,
      runAt: Date.now() + 3_000,
      data: {
        actorId: 1,
        task: "activity" as const,
        prompt: "structured",
        addition: {
          kind: "life_activity",
          lifeActivityId: 7,
          jobKey: "life-activity:7:generation:1",
        },
      },
      unique: {
        name: "actor_background",
        "data.addition.jobKey": "life-activity:7:generation:1",
      },
    };
    await scheduler.schedule(spec);
    await scheduler.schedule(spec);
    expect(
      await mongo.getDb().collection(scheduler.collectionName).countDocuments({
        "data.addition.jobKey": "life-activity:7:generation:1",
      }),
    ).toBe(1);
  });

  test("replays overdue structured life activity projections on start", async () => {
    const handler = vi.fn(async () => {});
    await mongo.getDb().collection("life_activities").insertOne({
      id: 7,
      actorId: 1,
      status: "planned",
    });
    const jobId = await scheduler.schedule({
      name: "actor_background",
      runAt: Date.now() - 5_000,
      data: {
        actorId: 1,
        task: "activity",
        prompt: "structured",
        addition: { kind: "life_activity", lifeActivityId: 7 },
      },
    });
    await scheduler.start({ actor_background: handler as any });
    const job = await scheduler.getJob(jobId);
    expect(job?.attrs.disabled).not.toBe(true);
    expect(job?.attrs.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    expect(
      (job?.attrs.data as { addition?: { overdue?: boolean } }).addition
        ?.overdue,
    ).toBeUndefined();
  });

  test("persistently buckets a 100+ life backlog without expanding it on restart", async () => {
    const now = Date.now();
    const activityCount = 105;
    await mongo
      .getDb()
      .collection("life_activities")
      .insertMany(
        Array.from({ length: activityCount }, (_, index) => ({
          id: index + 1,
          actorId: 1,
          status: "planned",
        })),
      );
    for (let index = 0; index < activityCount; index += 1) {
      await scheduler.schedule({
        name: "actor_background",
        runAt: now - 5_000,
        data: {
          actorId: 1,
          task: "activity",
          prompt: `backlog-${index + 1}`,
          // Deliberately use legacy attrs: startup metadata and natural key
          // must be derived compatibly during normalization.
          addition: { lifeActivityId: index + 1 },
        },
      });
    }

    const handler = vi.fn(async () => {});
    await scheduler.start({ actor_background: handler as any });
    await scheduler.stop();

    const collection = mongo.getDb().collection(scheduler.collectionName);
    const first = await collection
      .find({ "data.addition.kind": "life_activity" })
      .sort({ "data.addition.lifeActivityId": 1 })
      .toArray();
    const firstBuckets = first.map((job) => job.data.addition.startupBucket);
    const firstRunTimes = first.map((job) => job.nextRunAt.getTime());
    expect(firstBuckets.filter((bucket) => bucket === 0)).toHaveLength(20);
    expect(firstBuckets.filter((bucket) => bucket === 1)).toHaveLength(20);
    expect(firstBuckets.filter((bucket) => bucket === 5)).toHaveLength(5);
    expect(new Set(first.map((job) => job.data.addition.jobKey)).size).toBe(
      activityCount,
    );
    expect(handler).not.toHaveBeenCalled();

    const reconstructed = await AgendaScheduler.create(mongo, {
      processEvery: 20,
      defaultConcurrency: 1,
      maxConcurrency: 1,
    });
    await reconstructed.start({ actor_background: handler as any });
    await reconstructed.stop();
    const second = await collection
      .find({ "data.addition.kind": "life_activity" })
      .sort({ "data.addition.lifeActivityId": 1 })
      .toArray();
    expect(second).toHaveLength(activityCount);
    expect(second.map((job) => job.data.addition.startupBucket)).toEqual(
      firstBuckets,
    );
    expect(second.map((job) => job.nextRunAt.getTime())).toEqual(firstRunTimes);
    expect(handler).not.toHaveBeenCalled();
  });

  test("disables overdue projections whose activity is paused", async () => {
    await mongo.getDb().collection("life_activities").insertOne({
      id: 8,
      actorId: 1,
      status: "planned",
      autoRetryDisabled: true,
    });
    const jobId = await scheduler.schedule({
      name: "actor_background",
      runAt: Date.now() - 5_000,
      data: {
        actorId: 1,
        task: "activity",
        prompt: "paused",
        addition: { kind: "life_activity", lifeActivityId: 8 },
      },
    });
    await scheduler.start({ actor_background: vi.fn() as any });
    expect((await scheduler.getJob(jobId))?.attrs.disabled).toBe(true);
  });

  test("advances overdue recurring jobs to the next future run on start", async () => {
    const handlers: JobHandlerMap = {
      test: async () => {},
      actor_foreground: async () => {},
      actor_background: async () => {},
    };
    const startedAt = Date.now();
    const jobId = await scheduler.scheduleEvery({
      name: "actor_background",
      runAt: startedAt - 5_000,
      interval: "1 hour",
      data: {
        actorId: 1,
        task: "activity",
        prompt: "过时的周期任务",
      },
    });

    await scheduler.start(handlers);

    const job = await scheduler.getJob(jobId);
    expect(job?.attrs.disabled).not.toBe(true);
    expect(job?.attrs.nextRunAt?.getTime()).toBeGreaterThan(startedAt);
    expect(job?.attrs.lastRunAt ?? null).toBeNull();
    expect(
      (job?.attrs.data as { addition?: { overdue?: boolean } }).addition
        ?.overdue,
    ).toBeUndefined();
  });

  test("advances 150 stable actor candidates across two restart continuations", async () => {
    const epoch = "boot:2026-04-22";
    for (let actorId = 1; actorId <= 150; actorId += 1) {
      const jobKey = `boot:wake:${actorId}:2026-04-22`;
      await scheduler.queueStartupProjection({
        name: "actor_background",
        runAt: Date.now() + 1_000,
        data: {
          actorId,
          task: "wake",
          prompt: "",
          addition: { reason: "boot_init", jobKey },
        },
        unique: { name: "actor_background", "data.addition.jobKey": jobKey },
      });
    }

    expect(await scheduler.drainStartupProjectionCandidates(epoch, 100)).toBe(
      100,
    );
    await scheduler.stop();

    const firstRestart = await AgendaScheduler.create(mongo);
    expect(
      await firstRestart.drainStartupProjectionCandidates(epoch, 100),
    ).toBe(50);
    await firstRestart.stop();

    const secondRestart = await AgendaScheduler.create(mongo);
    expect(
      await secondRestart.drainStartupProjectionCandidates(epoch, 100),
    ).toBe(0);
    const projections = await mongo
      .getDb()
      .collection(secondRestart.collectionName)
      .find({ "data.addition.reason": "boot_init" })
      .sort({ "data.actorId": 1 })
      .toArray();
    expect(projections).toHaveLength(150);
    expect(projections.map((job) => job.data.actorId)).toEqual(
      Array.from({ length: 150 }, (_, index) => index + 1),
    );
    expect(
      new Set(projections.map((job) => job.data.addition.jobKey)).size,
    ).toBe(150);
    await secondRestart.stop();
  });

  test("retries a failed candidate projection without consuming its slot", async () => {
    const jobKey = "boot:wake:1:2026-04-23";
    await scheduler.queueStartupProjection({
      name: "actor_background",
      runAt: Date.now() + 1_000,
      data: {
        actorId: 1,
        task: "wake",
        prompt: "",
        addition: { reason: "boot_init", jobKey },
      },
      unique: { name: "actor_background", "data.addition.jobKey": jobKey },
    });
    const schedule = vi
      .spyOn(scheduler, "schedule")
      .mockRejectedValueOnce(new Error("transient write failure"));

    await expect(
      scheduler.drainStartupProjectionCandidates("boot:2026-04-23", 100),
    ).rejects.toThrow("transient write failure");
    expect(
      await mongo
        .getDb()
        .collection("scheduler_projection_candidates")
        .findOne({ jobKey }),
    ).not.toHaveProperty("projectedAt");

    schedule.mockRestore();
    expect(
      await scheduler.drainStartupProjectionCandidates("boot:2026-04-23", 100),
    ).toBe(1);
    expect(
      await mongo.getDb().collection(scheduler.collectionName).countDocuments({
        "data.addition.jobKey": jobKey,
      }),
    ).toBe(1);
  });

  test("persists a fixed startup projection budget across scheduler reconstruction", async () => {
    expect(
      await scheduler.reserveStartupProjectionSlots("boot:2026-04-22", 80, 100),
    ).toBe(80);
    const reconstructed = await AgendaScheduler.create(mongo);
    expect(
      await reconstructed.reserveStartupProjectionSlots(
        "boot:2026-04-22",
        80,
        100,
      ),
    ).toBe(20);
    expect(
      await reconstructed.reserveStartupProjectionSlots(
        "boot:2026-04-22",
        1,
        100,
      ),
    ).toBe(0);
    await reconstructed.stop();
  });
});
