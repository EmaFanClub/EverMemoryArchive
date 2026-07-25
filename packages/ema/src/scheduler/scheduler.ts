import { Agenda, type IAgendaConfig } from "@hokify/agenda";
import { MongoClient as AgendaMongoClient } from "mongodb-agenda";
import type { Mongo } from "../db/mongo";

type AgendaSchedulerConfig = Partial<IAgendaConfig> & {
  db?: { collection?: string };
};
import type {
  Job,
  JobEverySpec,
  JobHandler,
  JobHandlerMap,
  JobId,
  JobName,
  JobSpec,
  Scheduler,
  SchedulerStatus,
} from "./base";

/**
 * Scheduler implementation backed by Agenda.
 */
export class AgendaScheduler implements Scheduler {
  /**
   * Collection name used by Agenda.
   */
  readonly collectionName: string;
  private status: SchedulerStatus = "idle";
  private readonly agenda: Agenda;
  private readonly mongo: Mongo;
  private stopPromise: Promise<void> | null = null;
  private stopped = false;
  private agendaClient: AgendaMongoClient | null = null;

  /**
   * Creates and initializes a new AgendaScheduler instance.
   * @param mongo - MongoDB instance used to resolve the Agenda connection URI.
   * @param config - Agenda configuration overrides.
   * @returns Promise resolving to an initialized scheduler instance.
   */
  static async create(
    mongo: Mongo,
    config?: AgendaSchedulerConfig,
    collectionName = "agenda",
  ): Promise<AgendaScheduler> {
    const scheduler = new AgendaScheduler(mongo, config, collectionName);
    await scheduler.initialize();
    return scheduler;
  }

  /**
   * Creates a new AgendaScheduler instance.
   * @param mongo - MongoDB instance used to resolve the Agenda connection URI.
   * @param config - Agenda configuration overrides.
   */
  private constructor(
    mongo: Mongo,
    config?: AgendaSchedulerConfig,
    collectionName = "agenda",
  ) {
    this.agenda = new Agenda(config as Partial<IAgendaConfig>);
    this.mongo = mongo;
    this.collectionName = collectionName;
  }

  /**
   * Starts the scheduler loop.
   * @param handlers - Mapping of job names to their handlers.
   * @returns Promise resolving when the scheduler is started.
   */
  async start(handlers: JobHandlerMap): Promise<void> {
    if (this.status !== "idle") {
      return;
    }
    if (this.stopped) {
      await this.initialize();
      this.stopped = false;
    }
    this.registerHandlers(handlers);
    this.status = "running";

    try {
      await this.normalizeOverdueJobsBeforeStart();
      await this.agenda.start();
    } catch (error) {
      this.status = "idle";
      throw error;
    }
  }

  /**
   * Stops the scheduler loop.
   * @returns Promise resolving when the scheduler is stopped.
   */
  async stop(): Promise<void> {
    if (this.stopped) return;
    if (this.stopPromise) return await this.stopPromise;

    this.status = "stopping";
    this.stopPromise = (async () => {
      const processor = (this.agenda as any).jobProcessor as
        | {
            isJobQueueFilling?: Map<string, boolean>;
            isLockingOnTheFly?: boolean;
          }
        | undefined;
      try {
        await this.agenda.stop();
        // Agenda.stop() clears its interval but does not await a scan already
        // inside jobQueueFilling. Do not close its owned client underneath it.
        while (
          (processor?.isJobQueueFilling?.size ?? 0) > 0 ||
          processor?.isLockingOnTheFly
        ) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      } finally {
        // @hokify/agenda uses mongodb v4 and cannot safely consume DBService's
        // mongodb v7 Db. This compatibility client is scheduler-owned.
        await this.agendaClient?.close();
        this.agendaClient = null;
      }
      this.stopped = true;
    })();
    try {
      await this.stopPromise;
    } finally {
      this.stopPromise = null;
      this.status = "idle";
    }
  }

  /**
   * Gets a job by id.
   * @param id - The job identifier.
   * @returns Promise resolving to the job if found.
   */
  async getJob(id: JobId): Promise<Job | null> {
    return this.loadJob(id);
  }

  /**
   * Schedules a job for execution.
   * @param job - The job to schedule.
   * @returns Promise resolving to the job id.
   */
  async schedule(job: JobSpec): Promise<JobId> {
    const scheduled = this.agenda.create(job.name, job.data);
    if (job.unique) {
      scheduled.unique(job.unique);
    }
    scheduled.schedule(new Date(job.runAt));
    scheduled.enable();
    const saved = await scheduled.save();
    const id = saved.attrs._id?.toString();
    if (!id) {
      throw new Error("Agenda job id is missing.");
    }
    return id;
  }

  /**
   * Reschedules an existing queued job with new runAt/data.
   * @param id - The job identifier.
   * @param job - The new job data.
   * @returns Promise resolving to true if rescheduled, false otherwise.
   */
  async reschedule(id: JobId, job: JobSpec): Promise<boolean> {
    const agendaJob = await this.loadJob(id);
    if (!agendaJob) {
      return false;
    }

    const running = await this.isRunning(agendaJob);
    if (running) {
      return false;
    }

    agendaJob.attrs.name = job.name;
    agendaJob.attrs.data = job.data;
    agendaJob.schedule(new Date(job.runAt));
    await agendaJob.save();
    return true;
  }

  /**
   * Cancels a pending job by id.
   * @param id - The job identifier.
   * @returns Promise resolving to true if canceled, false otherwise.
   */
  async cancel(id: JobId): Promise<boolean> {
    const agendaJob = await this.loadJob(id);
    if (!agendaJob) {
      return false;
    }

    const running = await this.isRunning(agendaJob);
    if (running) {
      return false;
    }

    const removed = await agendaJob.remove();
    return removed > 0;
  }

  /**
   * Schedules a recurring job.
   * @param job - The recurring job data.
   * @returns Promise resolving to the job id.
   */
  async scheduleEvery(job: JobEverySpec): Promise<JobId> {
    const agendaJob = this.agenda.create(job.name, job.data);
    if (job.unique) {
      agendaJob.unique(job.unique);
    }
    this.applyRecurringSchedule(agendaJob, job);
    const saved = await agendaJob.save();
    const id = saved.attrs._id?.toString();
    if (!id) {
      throw new Error("Agenda job id is missing.");
    }
    return id;
  }

  /**
   * Reschedules an existing recurring job.
   * @param id - The job identifier.
   * @param job - The new recurring job data.
   * @returns Promise resolving to true if rescheduled, false otherwise.
   */
  async rescheduleEvery(id: JobId, job: JobEverySpec): Promise<boolean> {
    const agendaJob = await this.loadJob(id);
    if (!agendaJob) {
      return false;
    }

    const running = await this.isRunning(agendaJob);
    if (running) {
      return false;
    }

    agendaJob.attrs.name = job.name;
    agendaJob.attrs.data = job.data;
    if (job.unique) {
      agendaJob.unique(job.unique);
    }
    this.applyRecurringSchedule(agendaJob, job);
    await agendaJob.save();
    return true;
  }

  /**
   * Lists jobs using a MongoDB filter.
   * @param filter - MongoDB filter for jobs.
   * @returns Promise resolving to matching jobs.
   */
  async listJobs(filter?: Record<string, unknown>): Promise<Job[]> {
    const jobs = await this.agenda.jobs(filter ?? {});
    return jobs as Job[];
  }

  /** Persists one boot candidate under its natural job key. */
  async queueStartupProjection(
    job: JobSpec<"actor_background">,
  ): Promise<void> {
    const addition = job.data.addition as Record<string, unknown> | undefined;
    const jobKey = addition?.jobKey;
    if (typeof jobKey !== "string") {
      throw new Error("Startup projection requires a durable jobKey.");
    }
    await this.mongo
      .getDb()
      .collection("scheduler_projection_candidates")
      .updateOne(
        { jobKey },
        {
          $setOnInsert: {
            jobKey,
            actorId: job.data.actorId,
            job,
            createdAt: Date.now(),
          },
          $set: { updatedAt: Date.now() },
        },
        { upsert: true },
      );
  }

  /**
   * Advances one bounded boot-projection continuation.
   *
   * A candidate is acknowledged only after its Agenda projection exists, so a
   * failed write remains pending for the next continuation or restart.
   */
  async drainStartupProjectionCandidates(
    epoch: string,
    limit: number,
  ): Promise<number> {
    if (limit <= 0) return 0;
    const db = this.mongo.getDb();
    const candidates = db.collection<{
      jobKey: string;
      actorId: number;
      job: JobSpec<"actor_background">;
    }>("scheduler_projection_candidates");
    const state = db.collection<{
      epoch: string;
      cursorActorId?: number;
      cursorJobKey?: string;
    }>("scheduler_projection_epochs");
    const cursor = await state.findOne({ epoch });
    const after =
      cursor?.cursorActorId === undefined
        ? {}
        : {
            $or: [
              { actorId: { $gt: cursor.cursorActorId } },
              {
                actorId: cursor.cursorActorId,
                jobKey: { $gt: cursor.cursorJobKey ?? "" },
              },
            ],
          };
    let pending = await candidates
      .find({ projectedAt: { $exists: false }, ...after })
      .sort({ actorId: 1, jobKey: 1 })
      .limit(limit)
      .toArray();
    // Wrap only after reaching the end, so actors skipped by the previous
    // cursor are served before low ids can be selected again.
    if (pending.length === 0 && cursor?.cursorActorId !== undefined) {
      pending = await candidates
        .find({ projectedAt: { $exists: false } })
        .sort({ actorId: 1, jobKey: 1 })
        .limit(limit)
        .toArray();
    }
    let projected = 0;
    for (const candidate of pending) {
      const existing = await this.listJobs({
        name: "actor_background",
        "data.addition.jobKey": candidate.jobKey,
      });
      if (existing.length === 0) {
        await this.schedule({
          ...candidate.job,
          runAt: Math.max(candidate.job.runAt, Date.now() + 1_000),
        });
      }
      await candidates.updateOne(
        { jobKey: candidate.jobKey },
        { $set: { projectedAt: Date.now(), projectionEpoch: epoch } },
      );
      await state.updateOne(
        { epoch },
        {
          $set: {
            epoch,
            cursorActorId: candidate.actorId,
            cursorJobKey: candidate.jobKey,
            updatedAt: Date.now(),
          },
          $setOnInsert: { createdAt: Date.now() },
        },
        { upsert: true },
      );
      projected += 1;
    }
    return projected;
  }

  async reserveStartupProjectionSlots(
    epoch: string,
    requested: number,
    limit: number,
  ): Promise<number> {
    if (requested <= 0 || limit <= 0) return 0;
    const collection = this.mongo
      .getDb()
      .collection("scheduler_projection_epochs");
    await collection.updateOne(
      { epoch },
      { $setOnInsert: { epoch, count: 0, createdAt: Date.now() } },
      { upsert: true },
    );
    for (;;) {
      const current = await collection.findOne<{ count?: number }>({ epoch });
      const count = current?.count ?? 0;
      const granted = Math.min(requested, Math.max(0, limit - count));
      if (granted === 0) return 0;
      const result = await collection.updateOne(
        { epoch, count },
        { $inc: { count: granted }, $set: { updatedAt: Date.now() } },
      );
      if (result.modifiedCount === 1) return granted;
    }
  }

  private async initialize(): Promise<void> {
    // Agenda currently depends on mongodb v4 while DBService uses mongodb v7.
    // Keep the compatibility connection explicitly owned and closed here.
    const client = new AgendaMongoClient(this.mongo.getUri());
    try {
      await client.connect();
      this.agendaClient = client;
      await this.agenda.mongo(client.db(), this.collectionName);
      await this.agenda.ready;
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    }
    await this.mongo
      .getDb()
      .collection("scheduler_projection_candidates")
      .createIndex({ jobKey: 1 }, { unique: true });
  }

  private applyRecurringSchedule(job: Job, spec: JobEverySpec): void {
    if (typeof spec.interval === "number") {
      job.repeatEvery(spec.interval);
      job.schedule(new Date(spec.runAt));
      return;
    }

    job.schedule(new Date(spec.runAt));
    job.repeatEvery(spec.interval);
  }

  /**
   * Normalizes overdue jobs before the scheduler loop starts.
   *
   * Life activity jobs are assigned a durable natural-key slot in the current
   * startup epoch. Only one bucket (20 jobs) becomes runnable per minute. The
   * assignment survives scheduler reconstruction, so restarting within the
   * same epoch cannot refill or enlarge an already assigned bucket.
   */
  private async normalizeOverdueJobsBeforeStart(): Promise<void> {
    const jobs = (await this.agenda.jobs({})) as Job[];
    const now = Date.now();
    const startupEpoch = `life:${Math.floor(now / 60_000)}`;
    const seenLifeJobKeys = new Set<string>();

    for (const job of jobs) {
      const nextRunAt = job.attrs.nextRunAt;
      if (!(nextRunAt instanceof Date) || Number.isNaN(nextRunAt.getTime())) {
        continue;
      }
      if (nextRunAt.getTime() >= now) {
        continue;
      }

      job.attrs.lockedAt = undefined;
      const isRecurring = Boolean(
        job.attrs.repeatInterval || job.attrs.repeatAt,
      );
      if (!isRecurring) {
        const data = job.attrs.data;
        const addition =
          data && typeof data === "object" && !Array.isArray(data)
            ? (data as unknown as Record<string, unknown>).addition
            : undefined;
        const isLifeActivity =
          addition !== null &&
          typeof addition === "object" &&
          !Array.isArray(addition) &&
          ((addition as Record<string, unknown>).kind === "life_activity" ||
            typeof (addition as Record<string, unknown>).lifeActivityId ===
              "number");
        if (isLifeActivity) {
          const lifeAddition = addition as Record<string, unknown>;
          const lifeActivityId = lifeAddition.lifeActivityId;
          const activity =
            typeof lifeActivityId === "number"
              ? await this.mongo
                  .getDb()
                  .collection("life_activities")
                  .findOne(
                    { id: lifeActivityId },
                    {
                      projection: {
                        status: 1,
                        autoRetryDisabled: 1,
                        attemptCount: 1,
                      },
                    },
                  )
              : null;
          if (
            !activity ||
            activity.status !== "planned" ||
            activity.autoRetryDisabled === true
          ) {
            job.disable();
            await job.save();
            continue;
          }

          const generation =
            typeof lifeAddition.generation === "number"
              ? lifeAddition.generation
              : (activity.attemptCount ?? 0) + 1;
          const jobKey =
            typeof lifeAddition.jobKey === "string"
              ? lifeAddition.jobKey
              : `life-activity:${lifeActivityId}:generation:${generation}`;
          if (seenLifeJobKeys.has(jobKey)) {
            job.disable();
            await job.save();
            continue;
          }
          seenLifeJobKeys.add(jobKey);

          const assignment = await this.assignStartupLifeProjection(
            startupEpoch,
            jobKey,
            now,
          );
          lifeAddition.kind = "life_activity";
          lifeAddition.generation = generation;
          lifeAddition.jobKey = jobKey;
          lifeAddition.startupEpoch = assignment.epoch;
          lifeAddition.startupBucket = assignment.bucket;
          job.enable();
          job.schedule(new Date(assignment.runAt));
          await job.save();
          continue;
        }
        job.disable();
        if (data && typeof data === "object" && !Array.isArray(data)) {
          const nextData = data as unknown as Record<string, unknown>;
          nextData.addition =
            addition && typeof addition === "object" && !Array.isArray(addition)
              ? { ...(addition as Record<string, unknown>), overdue: true }
              : { overdue: true };
        }
        await job.save();
        continue;
      }

      job.enable();
      const originalLastRunAt = job.attrs.lastRunAt;
      while (
        job.attrs.nextRunAt instanceof Date &&
        job.attrs.nextRunAt.getTime() <= now
      ) {
        job.attrs.lastRunAt = new Date(job.attrs.nextRunAt);
        (job as any).computeNextRunAt();
        if (!(job.attrs.nextRunAt instanceof Date)) {
          break;
        }
      }
      // Advancing a missed recurring boundary is not an execution. Preserve
      // lastRunAt so boot reconciliation can distinguish the two.
      job.attrs.lastRunAt = originalLastRunAt;
      await job.save();
    }
  }

  private async assignStartupLifeProjection(
    epoch: string,
    jobKey: string,
    now: number,
  ): Promise<{ epoch: string; bucket: number; runAt: number }> {
    const epochs = this.mongo.getDb().collection<{
      epoch: string;
      lifeJobKeys?: string[];
      createdAt: number;
      updatedAt: number;
    }>("scheduler_projection_epochs");
    const state = await epochs.findOneAndUpdate(
      { epoch },
      [
        {
          $set: {
            epoch,
            lifeJobKeys: {
              $cond: [
                { $in: [jobKey, { $ifNull: ["$lifeJobKeys", []] }] },
                { $ifNull: ["$lifeJobKeys", []] },
                {
                  $concatArrays: [{ $ifNull: ["$lifeJobKeys", []] }, [jobKey]],
                },
              ],
            },
            createdAt: { $ifNull: ["$createdAt", now] },
            updatedAt: now,
          },
        },
      ],
      { upsert: true, returnDocument: "after" },
    );
    const ordinal = state?.lifeJobKeys?.indexOf(jobKey) ?? -1;
    if (ordinal < 0) {
      throw new Error(
        `Startup life projection assignment failed for ${jobKey}.`,
      );
    }
    const bucket = Math.floor(ordinal / 20);
    return {
      epoch,
      bucket,
      runAt: now + 1_000 + bucket * 60_000,
    };
  }

  private registerHandlers(handlers: JobHandlerMap): void {
    for (const name of Object.keys(handlers) as JobName[]) {
      const handler = handlers[name];
      if (!handler) {
        throw new Error(`Job handler "${name}" is missing.`);
      }
      this.agenda.define(name, handler as (job: Job) => Promise<void> | void);
    }
  }

  private async loadJob(id: JobId): Promise<Job | null> {
    try {
      const job = await this.agenda.getForkedJob(id);
      return job as Job;
    } catch {
      return null;
    }
  }

  private async isRunning(job: Job): Promise<boolean> {
    try {
      return await job.isRunning();
    } catch {
      return false;
    }
  }
}
