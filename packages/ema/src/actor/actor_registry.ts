import type { Server } from "../server";
import { Actor, BOOT_PROJECTION_BUDGET } from "./actor";

/**
 * Manages runtime actor instances for one server.
 */
export class ActorRegistry {
  private readonly actors = new Map<number, Actor>();
  private readonly actorInFlight = new Map<number, Promise<Actor>>();

  constructor(private readonly server: Server) {}

  /**
   * Gets one loaded actor runtime from the in-memory cache.
   * @param actorId - The actor identifier.
   * @returns Loaded runtime actor, or null when not loaded yet.
   */
  get(actorId: number): Actor | null {
    return this.actors.get(actorId) ?? null;
  }

  /**
   * Returns whether one actor runtime is loaded in memory.
   * @param actorId - The actor identifier.
   */
  has(actorId: number): boolean {
    return this.actors.has(actorId);
  }

  /**
   * Ensures one actor runtime exists and returns it.
   * @param actorId - The actor identifier.
   * @returns Loaded runtime actor instance.
   */
  async ensure(actorId: number): Promise<Actor> {
    let actor = this.actors.get(actorId);
    if (!actor) {
      let inFlight = this.actorInFlight.get(actorId);
      if (!inFlight) {
        inFlight = (async () => {
          const actorEntity =
            await this.server.dbService.actorDB.getActor(actorId);
          if (!actorEntity) {
            throw new Error(`Actor ${actorId} not found.`);
          }
          if (!actorEntity.enabled) {
            throw new Error(`Actor ${actorId} is disabled.`);
          }
          const created = await Actor.create(actorId, this.server);
          this.actors.set(actorId, created);
          try {
            await this.server.gateway.channelRegistry.ensureStarted(actorId);
          } catch (error) {
            if (this.actors.get(actorId) === created) {
              this.actors.delete(actorId);
            }
            throw error;
          }
          return created;
        })();
        this.actorInFlight.set(actorId, inFlight);
      }
      try {
        actor = await inFlight;
      } finally {
        this.actorInFlight.delete(actorId);
      }
    }
    return actor;
  }

  /**
   * Restores all persisted actors into runtime memory.
   */
  async restoreAll(): Promise<void> {
    const actors = await this.server.dbService.actorDB.listActors();
    await Promise.all(
      actors
        .filter((actor) => actor.enabled)
        .map((actor) => actor.id)
        .filter((id): id is number => typeof id === "number")
        .map((actorId) => this.ensure(actorId)),
    );
  }

  /** Disposes every actor runtime, including actors still being restored. */
  async disposeAll(): Promise<void> {
    await Promise.allSettled(this.actorInFlight.values());
    const actors = [...this.actors.values()];
    this.actorInFlight.clear();
    this.actors.clear();
    const results = await Promise.allSettled(
      actors.map((actor) => actor.dispose()),
    );
    const failures = results
      .filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      )
      .map((result) => result.reason);
    if (failures.length > 0) {
      throw new AggregateError(failures, "Failed to dispose all actors.");
    }
  }

  /**
   * Unloads one actor runtime from memory.
   * @param actorId - The actor identifier.
   */
  async unload(actorId: number): Promise<void> {
    const inFlight = this.actorInFlight.get(actorId);
    if (inFlight) {
      await inFlight.catch(() => undefined);
    }
    const actor = this.actors.get(actorId);
    if (!actor) {
      return;
    }
    this.actors.delete(actorId);
    await actor.dispose();
  }

  /**
   * Starts boot initialization for all loaded actors.
   */
  startBootInitAll(): void {
    for (const actor of this.actors.values()) {
      actor.startBootInit();
    }
  }

  /** Completes actor boot reconciliation before scheduled work is dispatched. */
  async awaitBootInitAll(): Promise<void> {
    await Promise.all(
      [...this.actors.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, actor]) => actor.startBootInit()),
    );
    await this.server.scheduler?.drainStartupProjectionCandidates?.(
      `boot:${new Date().toISOString().slice(0, 10)}`,
      BOOT_PROJECTION_BUDGET,
    );
  }
}
