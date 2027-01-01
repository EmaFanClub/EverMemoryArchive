import { countColdArchiveScenes } from "@prism-shadow/ema-memory/archive/store.js";
import { DEFAULT_D1_MAX_INDEX_BYTES, DEFAULT_D1_TARGET_INDEX_BYTES, measureMemoryIndexBytes } from "@prism-shadow/ema-memory/memory-index.js";
import type { CompanionCognitiveState } from "../state.js";
import type { EmaMicroDreamEngine } from "./micro-dream.js";
import type { CompressionDreamD1Result as D1, EmaMicroDreamConfig, MicroDreamD0Result as D0 } from "./micro-dream-types.js";

const compression = (result: D0 | D1) => "status" in result ? result.d1Result : result;
export interface MicroDreamCoordinatorOptions {
  engine: EmaMicroDreamEngine;
  state: CompanionCognitiveState;
  idleFlushMs?: number;
  onD0?: (result: D0) => void;
  onD1?: (result: D1) => void;
}

const counters = () => ({
  routeSessionId: null as string | null, running: false, stateRevision: 0, syncedRevision: 0,
  d0Runs: 0, d1Runs: 0,
  lastD0: null as null | {at: string} & Pick<D0, "status" | "archivedTurnsCount" | "indexBytesAfter" | "d1Triggered">,
  lastD1: null as null | {at: string} & Pick<D1, "bytesBefore" | "bytesAfter" | "attemptsRun" |
    "accepted" | "rejectReason" | "bestForgottenCount" | "bestAvgScore">,
});

// A status read needs neither the coordinator, a token nor a writable archive.
export function inspectMicroDream(
  config: Pick<EmaMicroDreamConfig, "companionAgentId" | "archiveDbPath" | "maxIndexBytes" | "targetIndexBytes">,
  {memoryIndex = [], l1MemoryIndex = []}: Partial<Pick<CompanionCognitiveState, "memoryIndex" | "l1MemoryIndex">> = {},
) {
  return {
    ...counters(), agentId: config.companionAgentId, pendingD0: false, agentsSyncPending: false,
    selectorId: "random-trajectory-selector", teacherId: "blind-reader-fact-teacher",
    maxIndexBytes: config.maxIndexBytes ?? DEFAULT_D1_MAX_INDEX_BYTES,
    targetIndexBytes: config.targetIndexBytes ?? DEFAULT_D1_TARGET_INDEX_BYTES,
    indexBytes: measureMemoryIndexBytes(memoryIndex, l1MemoryIndex),
    activeL0Count: memoryIndex.filter(m => !m?.rolledUpIntoEpochId).length, l1Count: l1MemoryIndex.length,
    archiveSceneCount: countColdArchiveScenes(config.archiveDbPath),
  };
}
export type MicroDreamCoordinatorStatus = ReturnType<typeof inspectMicroDream>;

export class EmaMicroDreamCoordinator {
  private readonly options: MicroDreamCoordinatorOptions;
  private readonly stats = counters();
  private tail: Promise<unknown> = Promise.resolve();
  private pending?: {id: string; batches: number};
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(options: MicroDreamCoordinatorOptions) { this.options = options; }
  isCurrent() { return this.options.engine.isCurrent(); }
  private get dirty() { return this.options.engine.autoSync && this.stats.stateRevision > this.stats.syncedRevision; }

  getStatus(): MicroDreamCoordinatorStatus {
    const {engine, state} = this.options;
    return {
      ...inspectMicroDream(engine.config, state), ...this.stats, pendingD0: !!this.pending, agentsSyncPending: this.dirty,
      selectorId: engine.selector.id, teacherId: engine.teacher.id,
    };
  }

  // Coalesce adjacent notifications, but never spend another opportunity after a failed summary.
  notifyBatchProcessed(id: string) {
    if (!id || this.options.engine.disposed) return;
    this.generation++;
    this.stats.routeSessionId = id;
    if (this.pending?.id === id) { this.pending.batches++; return; }
    const batch = this.pending = {id, batches: 1};
    void this.enqueue(async () => {
      if (this.pending === batch) this.pending = undefined;
      while (batch.batches-- > 0) {
        if ((await this.consolidate({routeSessionId: id})).status !== "committed") break;
      }
    });
  }

  triggerD0(id = this.stats.routeSessionId, options?: {forceSyncAgentsMd?: boolean; tracePathOverride?: string}) {
    if (!id || this.options.engine.disposed) return Promise.resolve(null);
    this.stats.routeSessionId = id;
    return this.enqueue(() => this.consolidate({...options, routeSessionId: id}));
  }

  triggerD1({force = true} = {}) {
    const {engine, state} = this.options;
    return this.enqueue(() => this.track(() => engine.runCompressionDreamD1(state, {force})));
  }

  private consolidate(input: Parameters<EmaMicroDreamEngine["runMicroDreamD0"]>[1]) {
    const {engine, state} = this.options;
    return this.track(() => engine.runMicroDreamD0(state, input));
  }

  private async track<T extends D0 | D1>(run: () => Promise<T>) {
    const {state, engine, onD0, onD1} = this.options, s = this.stats;
    const before = state.updatedAt;
    let result: T;
    try { result = await run(); }
    finally { if (before !== state.updatedAt) s.stateRevision++; }
    if (result.skipped) return result;
    const at = new Date().toISOString();
    const d1 = compression(result);
    if (d1) {
      const {bytesBefore, bytesAfter, attemptsRun, accepted, rejectReason, bestForgottenCount, bestAvgScore} = d1;
      s.lastD1 = {at, bytesBefore, bytesAfter, attemptsRun, accepted, rejectReason, bestForgottenCount, bestAvgScore};
      s.d1Runs++;
      if (accepted && engine.autoSync) s.syncedRevision = s.stateRevision;
      onD1?.(d1);
    }
    if ("status" in result) {
      const {status, archivedTurnsCount, indexBytesAfter, d1Triggered} = result;
      s.lastD0 = {at, status, archivedTurnsCount, indexBytesAfter, d1Triggered};
      s.d0Runs++;
      if (result.agentsMdSynced) s.syncedRevision = s.stateRevision;
      onD0?.(result);
    }
    return result;
  }

  private enqueue<T>(work: () => Promise<T>) {
    const job = this.tail.then(async () => {
      if (this.options.engine.disposed) return null;
      this.stats.running = true;
      try { return await work(); }
      catch (err) { if (this.isCurrent()) console.error("[EMA MicroDream]", err); return null; }
      finally {
        this.stats.running = false;
        if (this.dirty && this.isCurrent()) {
          clearTimeout(this.timer);
          const gen = this.generation;
          this.timer = setTimeout(() => this.flushOnIdle(gen).catch(console.error), this.options.idleFlushMs ?? 300000);
          this.timer.unref?.();
        }
      }
    });
    this.tail = job;
    return job;
  }

  flushOnIdle(generation?: number) {
    const job = this.tail.then(() => {
      if (!this.dirty || generation !== undefined && generation !== this.generation || !this.isCurrent()) return;
      this.options.engine.syncAgentsMd(this.options.state);
      this.stats.syncedRevision = this.stats.stateRevision;
    });
    this.tail = job.catch(() => {});
    return job;
  }

  async dispose() {
    // Invalidate first: an in-flight job must not rearm the idle timer in finally.
    this.options.engine.dispose();
    this.pending = undefined;
    clearTimeout(this.timer);
    await this.tail;
  }
}
