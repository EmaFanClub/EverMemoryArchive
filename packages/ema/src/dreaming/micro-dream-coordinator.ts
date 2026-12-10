import fs from "node:fs";
import type { CompanionCognitiveState } from "../cognition/types.js";
import { estimateActiveContextTokensFromTrace } from "../cognition/llm-client.js";
import { readColdArchiveRecords } from "../compaction/archive-store.js";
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
  /** Idle quiet window before flushing deferred AGENTS.md sync / tail rotation (default: 5 min). */
  idleFlushMs?: number;
  /** Rotate foreground session on idle when active tail tokens reach this budget (default: 48K). */
  tailRefreshThresholdTokens?: number;
  /** Whether to rotate foreground session on idle when tail exceeds budget or after D_1. */
  refreshSessionOnIdle?: boolean;
  /** Optional EMA-native session rotation hook (clears bloated routeSessionId after AGENTS.md sync without calling Penguin /compact). */
  onIdleSessionRotate?: (oldSessionId: string, tailTokens: number) => void | Promise<void>;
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
    usedFork: boolean;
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
  private readonly tailRefreshThresholdTokens: number;
  private readonly refreshSessionOnIdle: boolean;
  private readonly onIdleSessionRotate?: (
    oldSessionId: string,
    tailTokens: number,
  ) => void | Promise<void>;
  private readonly onD0?: (res: MicroDreamD0Result) => void;
  private readonly onD1?: (res: CompressionDreamD1Result) => void;

  private chain: Promise<unknown> = Promise.resolve();
  private running = false;
  private pendingD0SessionId: string | null = null;
  private disposed = false;
  private routeSessionId: string | null = null;
  private activityGeneration = 0;
  private stateRevision = 0;
  private syncedRevision = 0;
  private refreshPendingAfterD1 = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private d0Runs = 0;
  private d1Runs = 0;
  private lastD0: MicroDreamCoordinatorStatus["lastD0"] = null;
  private lastD1: MicroDreamCoordinatorStatus["lastD1"] = null;

  constructor(options: MicroDreamCoordinatorOptions) {
    this.engine = options.engine;
    this.state = options.state;
    this.idleFlushMs = options.idleFlushMs ?? 5 * 60_000;
    this.tailRefreshThresholdTokens = options.tailRefreshThresholdTokens ?? 48_000;
    this.refreshSessionOnIdle = options.refreshSessionOnIdle ?? false;
    this.onIdleSessionRotate = options.onIdleSessionRotate;
    this.onD0 = options.onD0;
    this.onD1 = options.onD1;
  }

  private scheduleIdleFlush(): void {
    if (this.disposed) return;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const scheduledGen = this.activityGeneration;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.flushOnIdle(scheduledGen).catch((err) => {
        console.error(`[EMA MicroDream] Idle flush error:`, err);
      });
    }, this.idleFlushMs);
    this.idleTimer.unref?.();
  }

  /**
   * Non-blocking hook called right after the foreground agent finishes processing a message batch.
   * Coalesces rapid triggers to at most 1 pending D_0 job behind an in-flight run for this companion's
   * single route session (`actor.session`).
   */
  notifyBatchProcessed(routeSessionId: string): void {
    if (this.disposed || !routeSessionId) return;
    this.activityGeneration += 1;
    this.routeSessionId = routeSessionId;
    this.scheduleIdleFlush();

    if (this.running && this.pendingD0SessionId !== null) {
      this.pendingD0SessionId = routeSessionId;
      return;
    }
    this.pendingD0SessionId = routeSessionId;
    void this.triggerD0(routeSessionId);
  }

  triggerD0(
    routeSessionId?: string,
    options?: { forceSyncAgentsMd?: boolean; tracePathOverride?: string },
  ): Promise<MicroDreamD0Result | null> {
    const targetSessionId = routeSessionId || this.routeSessionId;
    if (this.disposed || !targetSessionId) return Promise.resolve(null);
    this.routeSessionId = targetSessionId;

    const job = this.chain
      .catch(() => {})
      .then(async () => {
        const sid = this.pendingD0SessionId || targetSessionId;
        this.pendingD0SessionId = null;
        if (this.disposed) return null;
        this.running = true;
        const prevUpdatedAt = this.state.updatedAt;
        try {
          const res = await this.engine.runMicroDreamD0(this.state, {
            routeSessionId: sid,
            forceSyncAgentsMd: options?.forceSyncAgentsMd,
            tracePathOverride: options?.tracePathOverride,
          });
          if (this.state.updatedAt !== prevUpdatedAt) {
            this.stateRevision += 1;
          }
          if (!res.skipped) {
            this.d0Runs += 1;
            this.lastD0 = {
              at: new Date().toISOString(),
              status: res.status,
              usedFork: res.usedFork,
              archivedTurnsCount: res.archivedTurnsCount,
              indexBytesAfter: res.indexBytesAfter,
              d1Triggered: res.d1Triggered,
            };
            if (res.agentsMdSynced) {
              this.syncedRevision = this.stateRevision;
            } else if (this.stateRevision > this.syncedRevision) {
              this.scheduleIdleFlush();
            }
            if (res.d1Triggered && res.d1Result) {
              this.recordD1Result(res.d1Result);
            }
            this.onD0?.(res);
          }
          return res;
        } catch (err) {
          if (this.state.updatedAt !== prevUpdatedAt) {
            this.stateRevision += 1;
            this.scheduleIdleFlush();
          }
          console.error(`[EMA MicroDream D_0] Background error:`, err);
          return null;
        } finally {
          this.running = false;
        }
      });

    this.chain = job;
    return job;
  }

  triggerD1(options?: { force?: boolean }): Promise<CompressionDreamD1Result | null> {
    if (this.disposed) return Promise.resolve(null);
    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed) return null;
        this.running = true;
        const prevUpdatedAt = this.state.updatedAt;
        try {
          const res = await this.engine.runCompressionDreamD1(this.state, {
            force: options?.force ?? true,
          });
          if (this.state.updatedAt !== prevUpdatedAt) {
            this.stateRevision += 1;
          }
          if (!res.skipped) {
            this.recordD1Result(res);
          }
          return res;
        } catch (err) {
          if (this.state.updatedAt !== prevUpdatedAt) {
            this.stateRevision += 1;
            this.scheduleIdleFlush();
          }
          console.error(`[EMA CompressionDream D_1] Background error:`, err);
          return null;
        } finally {
          this.running = false;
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
    if (res.accepted) {
      this.syncedRevision = this.stateRevision;
      this.refreshPendingAfterD1 = true;
      this.scheduleIdleFlush();
    }
    this.onD1?.(res);
  }

  /**
   * Flushes deferred `AGENTS.md` sync during idle quiet periods (so active bursts keep warm KV cache).
   * Captures `{ sessionId, activityGeneration }` before async work and aborts stale session rotation
   * if new foreground activity arrived in the meantime.
   */
  flushOnIdle(expectedGeneration?: number): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const job = this.chain
      .catch(() => {})
      .then(async () => {
        if (this.disposed) return;
        if (expectedGeneration !== undefined && this.activityGeneration !== expectedGeneration) {
          return;
        }

        if (this.stateRevision > this.syncedRevision && this.engine.config.syncAgentOnDisk) {
          this.engine.syncAgentsMd(this.state);
          this.syncedRevision = this.stateRevision;
        }

        const targetSessionId = this.routeSessionId;
        const capturedGen = this.activityGeneration;
        if (!this.refreshSessionOnIdle || !targetSessionId) return;

        let tailExceeded = false;
        let tailTokens = 0;
        try {
          const meta = await this.engine.client.resolveRouteSession(
            this.engine.config.companionAgentId,
            targetSessionId,
          );
          if (meta.tracePath && fs.existsSync(meta.tracePath)) {
            tailTokens = estimateActiveContextTokensFromTrace(
              fs.readFileSync(meta.tracePath, "utf8"),
            );
            tailExceeded =
              this.tailRefreshThresholdTokens > 0 && tailTokens >= this.tailRefreshThresholdTokens;
          }
        } catch {
          // Ignore trace read error
        }

        // Re-verify quiet generation and session identity after async I/O before rotating context.
        if (
          this.disposed ||
          this.activityGeneration !== capturedGen ||
          this.routeSessionId !== targetSessionId
        ) {
          return;
        }

        if (tailExceeded || this.refreshPendingAfterD1) {
          let refreshed = false;
          if (this.onIdleSessionRotate) {
            try {
              await this.onIdleSessionRotate(targetSessionId, tailTokens);
              refreshed = true;
            } catch {
              refreshed = false;
            }
          } else {
            refreshed = await this.engine.client
              .triggerRouteSessionContextRefresh(
                targetSessionId,
                this.engine.config.companionAgentId,
              )
              .catch(() => false);
          }
          if (refreshed) {
            this.refreshPendingAfterD1 = false;
            this.routeSessionId = null;
          }
        }
      });

    this.chain = job;
    return job;
  }

  getStatus(): MicroDreamCoordinatorStatus {
    const activeL0Count = this.state.memoryIndex.filter((m) => !m.rolledUpIntoEpochId).length;
    const archiveSceneCount = readColdArchiveRecords(this.engine.config.archiveDbPath).length;
    return {
      agentId: this.engine.config.companionAgentId,
      routeSessionId: this.routeSessionId,
      running: this.running,
      pendingD0: this.pendingD0SessionId !== null,
      indexBytes: measureMemoryIndexBytes(this.state.memoryIndex, this.state.l1MemoryIndex),
      maxIndexBytes: this.engine.config.maxIndexBytes,
      targetIndexBytes: this.engine.config.targetIndexBytes,
      activeL0Count,
      l1Count: this.state.l1MemoryIndex.length,
      archiveSceneCount,
      stateRevision: this.stateRevision,
      syncedRevision: this.syncedRevision,
      agentsSyncPending: this.stateRevision > this.syncedRevision,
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
    this.pendingD0SessionId = null;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }
}
