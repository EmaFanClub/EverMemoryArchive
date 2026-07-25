import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { runActorBackgroundJob, reconcileLifeActivitySchedules } = vi.hoisted(
  () => ({
    runActorBackgroundJob: vi.fn(async () => {}),
    reconcileLifeActivitySchedules: vi.fn(async () => 0),
  }),
);

vi.mock("../../scheduler/jobs/actor.job", () => ({
  runActorBackgroundJob,
  reconcileLifeActivitySchedules,
}));

vi.mock("../../shared/logger", () => ({
  Logger: class Logger {
    static create() {
      return {
        debug() {},
        info() {},
        warn() {},
        error() {},
      };
    }
  },
}));

import { Actor } from "../actor";
import { ActorWorker } from "../actor_worker";

function createActor(
  recurring: Array<{
    task: "wake" | "sleep";
    interval?: string | number;
    lastRunAt?: string | null;
    nextRunAt?: string | null;
  }>,
  hasUnprocessedActivityBeforeDay:
    | boolean
    | ((dayDate: string) => boolean) = false,
) {
  const hasUnprocessedActivityBeforeDayMock = vi.fn(
    async (_actorId: number, dayDate: string) =>
      typeof hasUnprocessedActivityBeforeDay === "function"
        ? hasUnprocessedActivityBeforeDay(dayDate)
        : hasUnprocessedActivityBeforeDay,
  );
  const jobs: any[] = [];
  const schedulerFacade = {
    list: vi.fn().mockResolvedValue({
      overdue: [],
      upcoming: [],
      recurring: recurring.map((item, index) => ({
        id: `job-${index + 1}`,
        type: "every" as const,
        task: item.task,
        interval: item.interval ?? "0 8 * * *",
        lastRunAt: item.lastRunAt ?? null,
        nextRunAt: item.nextRunAt ?? null,
        conversationId: null,
        prompt: "",
        addition: {},
      })),
      focused: [],
    }),
    add: vi.fn(async (items: any[]) => {
      for (const item of items) {
        const key = item.addition?.jobKey;
        if (!jobs.some((job) => job.data.addition?.jobKey === key))
          jobs.push({
            name: "actor_background",
            data: {
              actorId: 1,
              task: item.task,
              prompt: item.prompt,
              addition: item.addition,
            },
          });
      }
      return { added: items };
    }),
  };
  const server = {
    scheduler: {
      listJobs: vi.fn(async (filter: any) =>
        jobs.filter(
          (job) =>
            !filter?.["data.addition.jobKey"] ||
            job.data.addition?.jobKey === filter["data.addition.jobKey"],
        ),
      ),
      reserveStartupProjectionSlots: vi.fn(async () => 1),
      schedule: vi.fn(async (job: any) => {
        const key = job.data.addition?.jobKey;
        if (!jobs.some((item) => item.data.addition?.jobKey === key))
          jobs.push({ name: job.name, data: job.data });
        return `job-${jobs.length}`;
      }),
    },
    controller: {
      chat: {
        publishConversationTyping: vi.fn(async () => null),
      },
      runtime: {
        publishStatus: vi.fn(async () => {}),
      },
    },
    memoryManager: {
      hasUnprocessedActivityBeforeDay: hasUnprocessedActivityBeforeDayMock,
    },
    promptStore: {
      loadTaskPrompt: vi.fn(async (name: string) => `${name} prompt`),
    },
    getActorScheduler: vi.fn().mockReturnValue(schedulerFacade),
  };
  return {
    actor: new (Actor as any)(1, server),
    hasUnprocessedActivityBeforeDay: hasUnprocessedActivityBeforeDayMock,
    jobs,
    schedulerFacade,
    server,
  };
}

describe("Actor boot init", () => {
  beforeEach(() => {
    runActorBackgroundJob.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("runs wake without rollup when routine schedules are missing and no old activity exists", async () => {
    const { actor, jobs } = createActor([]);

    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(jobs).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ task: "wake", prompt: "" }),
      }),
    ]);
  });

  test("runs rollup before wake when waking into a day with old unprocessed activity", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 22, 10, 0, 0));
    const { actor, hasUnprocessedActivityBeforeDay, jobs } = createActor(
      [],
      true,
    );

    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(hasUnprocessedActivityBeforeDay).toHaveBeenCalledWith(
      1,
      "2026-04-22",
    );
    expect(jobs.map((job) => job.data)).toEqual([
      expect.objectContaining({
        task: "memory_rollup",
        addition: expect.objectContaining({
          reason: "boot_init",
          targetDayDate: "2026-04-22",
        }),
      }),
      expect.objectContaining({ task: "wake" }),
    ]);
  });

  test("uses current clock to wake when outside the configured sleep window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 22, 10, 0, 0));
    const { actor, jobs } = createActor([
      {
        task: "wake",
        interval: "0 7 * * *",
        lastRunAt: "2026-04-21 07:00:00",
        nextRunAt: "2026-04-23 07:00:00",
      },
      {
        task: "sleep",
        interval: "0 23 * * *",
        lastRunAt: "2026-04-21 23:00:00",
        nextRunAt: "2026-04-22 23:00:00",
      },
    ]);

    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(jobs.map((job) => job.data.task)).toEqual(["wake"]);
  });

  test("boot projection does not execute wake before scheduler starts", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 22, 10, 0, 0));
    const { actor, jobs } = createActor([
      { task: "wake", interval: "0 7 * * *" },
      { task: "sleep", interval: "0 23 * * *" },
    ]);
    await actor.runBootInit();
    expect(actor.getStatus()).toBe("sleep");
    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(jobs.map((job) => job.data.task)).toEqual(["wake"]);
  });

  test("uses current clock to stay asleep inside the configured sleep window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 22, 1, 0, 0));
    const { actor } = createActor([
      {
        task: "wake",
        interval: "0 7 * * *",
        lastRunAt: "2026-04-21 07:00:00",
        nextRunAt: "2026-04-22 07:00:00",
      },
      {
        task: "sleep",
        interval: "0 23 * * *",
        lastRunAt: "2026-04-21 23:00:00",
        nextRunAt: "2026-04-22 23:00:00",
      },
    ]);

    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
  });

  test("skips wake and rollup when the latest routine boundary is sleep and no old activity exists", async () => {
    const { actor, jobs } = createActor([
      {
        task: "wake",
        lastRunAt: "2026-04-21 08:00:00",
        nextRunAt: "2026-04-22 08:00:00",
      },
      {
        task: "sleep",
        lastRunAt: "2026-04-21 23:00:00",
        nextRunAt: "2026-04-22 23:00:00",
      },
    ]);

    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
  });

  test("runs rollup while sleeping when old activity exists before the next wake day", async () => {
    const { actor, hasUnprocessedActivityBeforeDay, jobs } = createActor(
      [
        {
          task: "wake",
          lastRunAt: "2026-04-21 08:00:00",
          nextRunAt: "2026-04-22 08:00:00",
        },
        {
          task: "sleep",
          lastRunAt: "2026-04-21 23:00:00",
          nextRunAt: "2026-04-22 23:00:00",
        },
      ],
      true,
    );

    await actor.runBootInit();

    expect(hasUnprocessedActivityBeforeDay).toHaveBeenCalledWith(
      1,
      "2026-04-22",
    );
    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(jobs[0]?.data).toMatchObject({
      task: "memory_rollup",
      addition: { reason: "boot_init", targetDayDate: "2026-04-22" },
    });
  });

  test("runs wake when only wake has lastRunAt", async () => {
    const { actor, jobs } = createActor([
      {
        task: "wake",
        lastRunAt: "2026-04-21 08:00:00",
        nextRunAt: "2026-04-22 08:00:00",
      },
      {
        task: "sleep",
        nextRunAt: "2026-04-21 23:00:00",
      },
    ]);

    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(jobs.map((job) => job.data.task)).toEqual(["wake"]);
  });

  test("reports processing only for the currently held conversation", async () => {
    const { actor } = createActor([]);

    expect(actor.isProcessingConversation(1)).toBe(false);

    (actor as any).currentConversationId = 1;
    (actor as any).currentWorker = {
      session: "web-chat-1",
      events: {
        removeAllListeners: vi.fn(),
      },
    };

    expect(actor.isProcessingConversation(1)).toBe(true);
    expect(actor.isProcessingConversation(2)).toBe(false);

    await actor.dispose();

    expect(actor.isProcessingConversation(1)).toBe(false);
  });

  test("runs sleep timer without persisting a prompt payload", async () => {
    const { actor } = createActor([]);
    (actor as any).status = "awake";

    await (actor as any).handleSleepTimerFired();

    const calls = runActorBackgroundJob.mock.calls as unknown as Array<
      [unknown, { task: string; prompt?: string }]
    >;
    expect(runActorBackgroundJob).toHaveBeenCalledTimes(1);
    expect(calls[0]![1].task).toBe("sleep");
    expect(calls[0]![1]).not.toHaveProperty("prompt");
  });

  test("queues boot candidates without executing model work", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 22, 10, 0, 0));
    const { actor, server, jobs } = createActor([], true);
    const candidates = new Map<string, any>();
    (server.scheduler as any).queueStartupProjection = vi.fn(
      async (job: any) => {
        candidates.set(job.data.addition.jobKey, job);
      },
    );

    await actor.runBootInit();
    await actor.runBootInit();

    expect(runActorBackgroundJob).not.toHaveBeenCalled();
    expect(jobs).toHaveLength(0);
    expect([...candidates.keys()]).toEqual([
      "boot:memory-rollup:1:2026-04-22",
      "boot:wake:1:2026-04-22",
    ]);
  });
});

describe("Actor worker acquisition lifecycle", () => {
  test("disposes a worker created after dispose starts without model or writes", async () => {
    const { actor } = createActor([]);
    const gate = deferred<void>();
    let activeWorkers = 0;
    const work = vi.fn(async () => {});
    const disposeWorker = vi.fn(async () => {
      activeWorkers -= 1;
    });
    const create = vi.spyOn(ActorWorker, "create").mockImplementation(
      async () => {
        await gate.promise;
        activeWorkers += 1;
        return {
          session: "web-private-race",
          events: new EventEmitter(),
          work,
          dispose: disposeWorker,
        } as never;
      },
    );

    actor.sessionManager.enqueue(77, {
      kind: "system",
      conversationId: 77,
      inputs: [{ type: "text", text: "race" }],
      time: Date.now(),
    });
    actor.completeWake();
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));

    const stopping = actor.dispose();
    gate.resolve();
    await stopping;

    expect(activeWorkers).toBe(0);
    expect(disposeWorker).toHaveBeenCalledTimes(1);
    expect(work).not.toHaveBeenCalled();
    expect(actor.isBusy()).toBe(false);
    expect((actor as any).currentWorker).toBeNull();
    expect((actor as any).acquisitionPromise).toBeNull();
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
