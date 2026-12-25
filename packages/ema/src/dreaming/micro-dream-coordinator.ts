import type { CompanionCognitiveState } from "../cognition/types.js";
import { countColdArchiveScenes } from "../compaction/archive-store.js";
import {
  measureMemoryIndexBytes,
  type CompressionDreamD1Result,
  type MicroDreamD0Result,
} from "./micro-dream-types.js";
import type { EmaMicroDreamEngine } from "./micro-dream.js";

// ---------------------------------------------------------------------------
// Per-Persona Non-Blocking Micro-Dream Coordinator
// ---------------------------------------------------------------------------

export interface MicroDreamCoordinatorOptions {
  engine: EmaMicroDreamEngine;
  state: CompanionCognitiveState;
  /** Idle quiet window before flushing deferred AGENTS.md sync (default: 5 min). */
  idleFlushMs?: number;
  onD0?: (res: MicroDreamD0Result) => void;
  onD1?: (res: CompressionDreamD1Result) => void;
}

export interface MicroDreamCoordinatorStatus {
  agentId: string;
  routeSessionId: string | null;
  running: boolean;
  pendingD0: boolean;
  indexBytes: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  activeL0Count: number;
  l1Count: number;
  archiveSceneCount: number;
  stateRevision: number;
  syncedRevision: number;
  agentsSyncPending: boolean;
  d0Runs: number;
  d1Runs: number;
  selectorId: string;
  teacherId: string;
  lastD0: {
    at: string;
    status: MicroDreamD0Result["status"];
    archivedTurnsCount: number;
    indexBytesAfter: number;
    d1Triggered: boolean;
  } | null;
  lastD1: {
    at: string;
    bytesBefore: number;
    bytesAfter: number;
    attemptsRun: number;
    accepted: boolean;
    rejectReason?: string;
    bestForgottenCount: number;
    bestAvgScore: number;
  } | null;
}

export class EmaMicroDreamCoordinator {
  private readonly engine: EmaMicroDreamEngine;
  private readonly state: CompanionCognitiveState;
  private readonly idleFlushMs: number;
  private readonly onD0?: (res: MicroDreamD0Result) => void;
  private readonly onD1?: (res: CompressionDreamD1Result) => void;

  private chain: Promise<unknown> = Promise.resolve();
  private running = false;
  private pendingD0?: { sessionId: string; batches: number };
  private disposed = false;
  private routeSessionId: string | null = null;
  private activityGeneration = 0;
  private stateRevision = 0;
  private syncedRevision = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private d0Runs = 0;
  private d1Runs = 0;
  private lastD0: MicroDreamCoordinatorStatus["lastD0"] = null;
  private lastD1: MicroDreamCoordinatorStatus["lastD1"] = null;

  constructor(options: MicroDreamCoordinatorOptions) {
    this.engine = options.engine;
    this.state = options.state;
    this.idleFlushMs = options.idleFlushMs ?? 5 * 60_000;
    this.onD0 = options.onD0;
    this.onD1 = options.onD1;
  }

  private get agentsSyncPending() {
    return this.engine.autoSync && this.stateRevision > this.syncedRevision;
  }

  private scheduleIdleFlush(): void {
    if (this.disposed || !this.agentsSyncPending) return;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const scheduledGen = this.activityGeneration;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.flushOnIdle(scheduledGen).catch((err) => {
        console.error(`[EMA MicroDream] Idle flush error:`, err);
      });
    }, this.idleFlushMs);
    this.idleTimer.unref?.();
  }

  /** Batch adjacent messages at the source, not by session ID: the same
   * Actor may have heard from several audiences while D0 was busy. */
  notifyBatchProcessed(sessionId: string): void {
    if (this.disposed || !sessionId) return;
    this.activityGeneration++;
    this.routeSessionId = sessionId;
    this.scheduleIdleFlush();
    if (this.pendingD0?.sessionId === sessionId) {
      this.pendingD0.batches++;
      return;
    }
    const pending = { sessionId, batches: 1 };
    this.pendingD0 = pending;
    void this.enqueue("D0", async () => {
      if (this.pendingD0 !== pending) return; // reset before this job started
      this.pendingD0 = undefined;
      // One opportunity per real notification at most. Stop on empty input
      // or rejection, never retry a failed summary to exhaust a counter.
      for (let i = 0; i < pending.batches && !this.disposed; i++) {
        const result = await this.consolidate({ routeSessionId: sessionId });
        if (result.status !== "committed") break;
      }
    });
  }

  triggerD0(
    routeSessionId?: string,
    options?: { forceSyncAgentsMd?: boolean; tracePathOverride?: string },
  ): Promise<MicroDreamD0Result | null> {
    const id = routeSessionId || this.routeSessionId;
    if (!id || this.disposed) return Promise.resolve(null);
    this.routeSessionId = id;
    return this.enqueue("D0", () => this.consolidate({ ...options, routeSessionId: id }));
  }

  // A write may succeed before a later operation fails (e.g. compression).
  private async trackWrite<T>(run: () => Promise<T>): Promise<T> {
    const before = this.state.updatedAt;
    try { return await run(); }
    finally { if (before !== this.state.updatedAt) this.stateRevision++; }
  }

  private async consolidate(options: Parameters<EmaMicroDreamEngine["runMicroDreamD0"]>[1]) {
    const res = await this.trackWrite(() => this.engine.runMicroDreamD0(this.state, options));
    if (!res.skipped) {
      this.d0Runs++;
      const { status, archivedTurnsCount, indexBytesAfter, d1Triggered } = res;
      this.lastD0 = { at: new Date().toISOString(), status, archivedTurnsCount, indexBytesAfter, d1Triggered };
      if (res.agentsMdSynced) this.syncedRevision = this.stateRevision;
      if (res.d1Result) this.recordD1Result(res.d1Result);
      this.onD0?.(res);
    }
    return res;
  }

  triggerD1(options?: { force?: boolean }): Promise<CompressionDreamD1Result | null> {
    return this.enqueue("D1", async () => {
      const res = await this.trackWrite(() =>
        this.engine.runCompressionDreamD1(this.state, { force: options?.force ?? true }));
      if (!res.skipped) this.recordD1Result(res);
      return res;
    });
  }

  private enqueue<T>(stage: "D0" | "D1", run: () => Promise<T>): Promise<T | null> {
    if (this.disposed) return Promise.resolve(null);
    const job = this.chain.catch(() => {}).then(async () => {
      if (this.disposed) return null;
      this.running = true;
      try {
        return await run();
      } catch (err) {
        console.error(`[EMA MicroDream ${stage}] Background error:`, err);
        return null;
      } finally {
        this.running = false;
        this.scheduleIdleFlush();
      }
    });
    this.chain = job;
    return job;
  }

  private recordD1Result(res: CompressionDreamD1Result): void {
    this.d1Runs += 1;
    this.lastD1 = {
      at: new Date().toISOString(),
      bytesBefore: res.bytesBefore,
      bytesAfter: res.bytesAfter,
      attemptsRun: res.attemptsRun,
      accepted: res.accepted,
      ...(res.rejectReason ? { rejectReason: res.rejectReason } : {}),
      bestForgottenCount: res.bestForgottenCount,
      bestAvgScore: res.bestAvgScore,
    };
    if (res.accepted && this.engine.autoSync) {
      this.syncedRevision = this.stateRevision;
    }
    this.onD1?.(res);
  }

  /**
   * Flushes deferred `AGENTS.md` sync during idle quiet periods (so active bursts keep warm KV cache).
   * An intervening foreground batch invalidates a queued timer flush.
   */
  flushOnIdle(expectedGeneration?: number): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const job = this.chain
      .catch(() => {})
      .then(() => {
        if (this.disposed) return;
        if (expectedGeneration !== undefined && this.activityGeneration !== expectedGeneration) {
          return;
        }

        if (this.agentsSyncPending) {
          this.engine.syncAgentsMd(this.state);
          this.syncedRevision = this.stateRevision;
        }
      });

    this.chain = job;
    return job;
  }

  getStatus(): MicroDreamCoordinatorStatus {
    const activeL0Count = this.state.memoryIndex.filter((m) => !m.rolledUpIntoEpochId).length;
    const archiveSceneCount = countColdArchiveScenes(this.engine.config.archiveDbPath);
    return {
      agentId: this.engine.config.companionAgentId,
      routeSessionId: this.routeSessionId,
      running: this.running,
      pendingD0: !!this.pendingD0,
      indexBytes: measureMemoryIndexBytes(this.state.memoryIndex, this.state.l1MemoryIndex),
      maxIndexBytes: this.engine.config.maxIndexBytes,
      targetIndexBytes: this.engine.config.targetIndexBytes,
      activeL0Count,
      l1Count: this.state.l1MemoryIndex.length,
      archiveSceneCount,
      stateRevision: this.stateRevision,
      syncedRevision: this.syncedRevision,
      agentsSyncPending: this.agentsSyncPending,
      d0Runs: this.d0Runs,
      d1Runs: this.d1Runs,
      selectorId: this.engine.selector.id,
      teacherId: this.engine.teacher.id,
      lastD0: this.lastD0,
      lastD1: this.lastD1,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.pendingD0 = undefined;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
