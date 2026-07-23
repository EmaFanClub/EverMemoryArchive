import type { Filter, UpdateFilter } from "mongodb";

import type {
  ActorInterestEntity,
  ActorLifeStateEntity,
  LifeActivityEntity,
  LifeActivityStatus,
  LifeActivityTransitionRequest,
  LifeWorldDB,
  ListActorInterestsRequest,
  ListLifeActivitiesRequest,
  ListShareCandidatesRequest,
  ListWebDiscoveriesRequest,
  ShareCandidateEntity,
  ShareCandidateStatus,
  WebDiscoveryEntity,
} from "../base";
import type { Mongo } from "../mongo";
import { getNextId, omitMongoId, upsertEntity } from "../mongo/utils";

const ACTOR_LIFE_STATES = "actor_life_states";
const LIFE_ACTIVITIES = "life_activities";
const ACTOR_INTERESTS = "actor_interests";
const WEB_DISCOVERIES = "web_discoveries";
const SHARE_CANDIDATES = "share_candidates";

/** MongoDB persistence for life state, activities, interests and discoveries. */
export class MongoLifeWorldDB implements LifeWorldDB {
  readonly collections = [
    ACTOR_LIFE_STATES,
    LIFE_ACTIVITIES,
    ACTOR_INTERESTS,
    WEB_DISCOVERIES,
    SHARE_CANDIDATES,
  ];

  constructor(private readonly mongo: Mongo) {}

  async getActorLifeState(
    actorId: number,
  ): Promise<ActorLifeStateEntity | null> {
    const entity = await this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES)
      .findOne({ actorId });
    return entity ? omitMongoId(entity) : null;
  }

  async upsertActorLifeState(entity: ActorLifeStateEntity): Promise<number> {
    const existing = await this.getActorLifeState(entity.actorId);
    entity.id ??= existing?.id;
    entity.recentCompletedActivityIds = (
      entity.recentCompletedActivityIds ?? []
    ).slice(-10);
    entity.updatedAt = Date.now();
    return upsertEntity(this.mongo, ACTOR_LIFE_STATES, entity);
  }

  async getLifeActivity(id: number): Promise<LifeActivityEntity | null> {
    return this.getById<LifeActivityEntity>(LIFE_ACTIVITIES, id);
  }

  async listLifeActivities(
    req: ListLifeActivitiesRequest,
  ): Promise<LifeActivityEntity[]> {
    const filter: Filter<LifeActivityEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.status !== undefined) {
      filter.status = Array.isArray(req.status)
        ? { $in: req.status }
        : req.status;
    }
    if (req.plannedBefore !== undefined || req.plannedAfter !== undefined) {
      filter.plannedStartAt = {
        ...(req.plannedBefore !== undefined ? { $lte: req.plannedBefore } : {}),
        ...(req.plannedAfter !== undefined ? { $gte: req.plannedAfter } : {}),
      };
    }
    let cursor = this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .find(filter)
      .sort({ plannedStartAt: req.sort === "desc" ? -1 : 1, id: 1 });
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray()).map(omitMongoId);
  }

  async upsertLifeActivity(entity: LifeActivityEntity): Promise<number> {
    entity.relatedInterestIds ??= [];
    entity.relatedMemoryIds ??= [];
    entity.updatedAt = Date.now();
    if (entity.id === undefined && entity.idempotencyKey) {
      return this.insertOnceByNaturalKey(
        LIFE_ACTIVITIES,
        { actorId: entity.actorId, idempotencyKey: entity.idempotencyKey },
        entity,
      );
    }
    return upsertEntity(this.mongo, LIFE_ACTIVITIES, entity);
  }

  /**
   * Changes status only when the persisted status equals `from`. A retry that
   * observes `to` returns the entity unchanged, making scheduler retries safe.
   */
  async transitionLifeActivity(
    req: LifeActivityTransitionRequest,
  ): Promise<LifeActivityEntity | null> {
    assertActivityTransition(req.from, req.to);
    const collection = this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES);
    const at = req.transitionedAt ?? Date.now();
    const timestamp =
      req.to === "running"
        ? { startedAt: at }
        : req.to === "completed"
          ? { completedAt: at }
          : req.to === "cancelled"
            ? { cancelledAt: at }
            : {};
    const updated = await collection.findOneAndUpdate(
      { id: req.id, status: req.from },
      { $set: { ...req.patch, ...timestamp, status: req.to, updatedAt: at } },
      { returnDocument: "after" },
    );
    if (updated) {
      const entity = omitMongoId(updated);
      await this.reflectActivityTransition(entity, req.to, at);
      return entity;
    }
    const existing = await collection.findOne({ id: req.id });
    if (existing?.status !== req.to) return null;
    const entity = omitMongoId(existing);
    await this.reflectActivityTransition(
      entity,
      req.to,
      entity.updatedAt ?? at,
    );
    return entity;
  }

  async claimLifeActivity(
    req: Omit<LifeActivityTransitionRequest, "from" | "to">,
  ): Promise<LifeActivityEntity | null> {
    const collection = this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES);
    const at = req.transitionedAt ?? Date.now();
    const updated = await collection.findOneAndUpdate(
      { id: req.id, status: "planned" },
      {
        $set: {
          ...req.patch,
          status: "running",
          startedAt: at,
          updatedAt: at,
        },
      },
      { returnDocument: "after" },
    );
    if (!updated) return null;
    const entity = omitMongoId(updated);
    await this.reflectActivityTransition(entity, "running", at);
    return entity;
  }

  async deleteActorLifeWorldData(actorId: number): Promise<number> {
    const db = this.mongo.getDb();
    const results = await Promise.all(
      this.collections.map((name) =>
        db.collection(name).deleteMany({ actorId }),
      ),
    );
    return results.reduce((sum, result) => sum + result.deletedCount, 0);
  }

  async getActorInterest(id: number): Promise<ActorInterestEntity | null> {
    return this.getById<ActorInterestEntity>(ACTOR_INTERESTS, id);
  }

  async listActorInterests(
    req: ListActorInterestsRequest,
  ): Promise<ActorInterestEntity[]> {
    const filter: Filter<ActorInterestEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.status !== undefined) {
      filter.status = Array.isArray(req.status)
        ? { $in: req.status }
        : req.status;
    }
    return (
      await this.mongo
        .getDb()
        .collection<ActorInterestEntity>(ACTOR_INTERESTS)
        .find(filter)
        .sort({ affinity: -1, id: 1 })
        .toArray()
    ).map(omitMongoId);
  }

  async upsertActorInterest(entity: ActorInterestEntity): Promise<number> {
    entity.discoveries ??= [];
    entity.relatedMemoryIds ??= [];
    entity.updatedAt = Date.now();
    if (entity.id === undefined) {
      const collection = this.mongo
        .getDb()
        .collection<ActorInterestEntity>(ACTOR_INTERESTS);
      const id = await getNextId(this.mongo, ACTOR_INTERESTS);
      const { id: ignoredId, createdAt, ...fields } = entity;
      void ignoredId;
      const persisted = await collection.findOneAndUpdate(
        { actorId: entity.actorId, topic: entity.topic },
        {
          $set: fields,
          $setOnInsert: { id, createdAt: createdAt ?? Date.now() },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (persisted?.id === undefined) {
        throw new Error("Failed to upsert actor interest");
      }
      return persisted.id;
    }
    return upsertEntity(this.mongo, ACTOR_INTERESTS, entity);
  }

  async getWebDiscovery(id: number): Promise<WebDiscoveryEntity | null> {
    return this.getById<WebDiscoveryEntity>(WEB_DISCOVERIES, id);
  }

  async listWebDiscoveries(
    req: ListWebDiscoveriesRequest,
  ): Promise<WebDiscoveryEntity[]> {
    const filter: Filter<WebDiscoveryEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.relatedInterestId !== undefined) {
      filter.relatedInterestIds = req.relatedInterestId;
    }
    if (req.fetchedAfter !== undefined)
      filter.fetchedAt = { $gte: req.fetchedAfter };
    let cursor = this.mongo
      .getDb()
      .collection<WebDiscoveryEntity>(WEB_DISCOVERIES)
      .find(filter)
      .sort({ fetchedAt: -1, id: -1 });
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray()).map(omitMongoId);
  }

  async upsertWebDiscovery(entity: WebDiscoveryEntity): Promise<number> {
    entity.relatedInterestIds ??= [];
    entity.updatedAt = Date.now();
    return upsertEntity(this.mongo, WEB_DISCOVERIES, entity);
  }

  async getShareCandidate(id: number): Promise<ShareCandidateEntity | null> {
    return this.getById<ShareCandidateEntity>(SHARE_CANDIDATES, id);
  }

  async listShareCandidates(
    req: ListShareCandidatesRequest,
  ): Promise<ShareCandidateEntity[]> {
    const filter: Filter<ShareCandidateEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.status !== undefined) {
      filter.status = Array.isArray(req.status)
        ? { $in: req.status }
        : req.status;
    }
    if (req.unexpiredAt !== undefined)
      filter.expiresAt = { $gt: req.unexpiredAt };
    let cursor = this.mongo
      .getDb()
      .collection<ShareCandidateEntity>(SHARE_CANDIDATES)
      .find(filter)
      .sort({ urgency: -1, salience: -1, createdAt: 1 });
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray()).map(omitMongoId);
  }

  async upsertShareCandidate(entity: ShareCandidateEntity): Promise<number> {
    entity.updatedAt = Date.now();
    if (entity.id === undefined) {
      return this.insertOnceByNaturalKey(
        SHARE_CANDIDATES,
        { actorId: entity.actorId, experienceId: entity.experienceId },
        entity,
      );
    }
    return upsertEntity(this.mongo, SHARE_CANDIDATES, entity);
  }

  async transitionShareCandidate(
    id: number,
    from: ShareCandidateStatus,
    to: ShareCandidateStatus,
    transitionedAt: number = Date.now(),
  ): Promise<ShareCandidateEntity | null> {
    const collection = this.mongo
      .getDb()
      .collection<ShareCandidateEntity>(SHARE_CANDIDATES);
    const statusTime =
      to === "shared"
        ? { sharedAt: transitionedAt }
        : to === "dismissed"
          ? { dismissedAt: transitionedAt }
          : {};
    const updated = await collection.findOneAndUpdate(
      { id, status: from },
      { $set: { status: to, ...statusTime, updatedAt: transitionedAt } },
      { returnDocument: "after" },
    );
    if (updated) return omitMongoId(updated);
    const existing = await collection.findOne({ id });
    return existing?.status === to ? omitMongoId(existing) : null;
  }

  async createIndices(): Promise<void> {
    const db = this.mongo.getDb();
    await Promise.all([
      db.collection(ACTOR_LIFE_STATES).createIndex({ id: 1 }, { unique: true }),
      db
        .collection(ACTOR_LIFE_STATES)
        .createIndex({ actorId: 1 }, { unique: true }),
      db.collection(LIFE_ACTIVITIES).createIndex({ id: 1 }, { unique: true }),
      db.collection(LIFE_ACTIVITIES).createIndex(
        { actorId: 1, idempotencyKey: 1 },
        {
          unique: true,
          partialFilterExpression: { idempotencyKey: { $type: "string" } },
        },
      ),
      db
        .collection(LIFE_ACTIVITIES)
        .createIndex({ actorId: 1, status: 1, plannedStartAt: 1 }),
      db.collection(ACTOR_INTERESTS).createIndex({ id: 1 }, { unique: true }),
      db
        .collection(ACTOR_INTERESTS)
        .createIndex({ actorId: 1, topic: 1 }, { unique: true }),
      db.collection(WEB_DISCOVERIES).createIndex({ id: 1 }, { unique: true }),
      db.collection(WEB_DISCOVERIES).createIndex({ actorId: 1, fetchedAt: -1 }),
      db.collection(SHARE_CANDIDATES).createIndex({ id: 1 }, { unique: true }),
      db
        .collection(SHARE_CANDIDATES)
        .createIndex({ actorId: 1, experienceId: 1 }, { unique: true }),
      db
        .collection(SHARE_CANDIDATES)
        .createIndex({ actorId: 1, status: 1, expiresAt: 1, urgency: -1 }),
    ]);
  }

  private async insertOnceByNaturalKey<
    T extends { id?: number; createdAt?: number },
  >(collectionName: string, filter: Filter<T>, entity: T): Promise<number> {
    const id = await getNextId(this.mongo, collectionName);
    const persisted = await this.mongo
      .getDb()
      .collection<T>(collectionName)
      .findOneAndUpdate(
        filter,
        {
          $setOnInsert: {
            ...entity,
            id,
            createdAt: entity.createdAt ?? Date.now(),
          },
        } as UpdateFilter<T>,
        { upsert: true, returnDocument: "after" },
      );
    if (persisted?.id === undefined) {
      throw new Error(`Failed to insert ${collectionName}`);
    }
    return persisted.id;
  }

  private async getById<T extends { id?: number }>(
    collectionName: string,
    id: number,
  ): Promise<T | null> {
    const entity = await this.mongo
      .getDb()
      .collection<T>(collectionName)
      .findOne({ id } as Filter<T>);
    return entity ? (omitMongoId(entity) as unknown as T) : null;
  }

  private async reflectActivityTransition(
    activity: LifeActivityEntity,
    to: LifeActivityStatus,
    at: number,
  ): Promise<void> {
    if (activity.id === undefined) return;
    const collection = this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES);
    let update: UpdateFilter<ActorLifeStateEntity>;
    if (to === "running") {
      update = {
        $set: { currentActivityId: activity.id, updatedAt: at },
      };
    } else if (to === "completed") {
      await collection.updateOne(
        { actorId: activity.actorId } as Filter<ActorLifeStateEntity>,
        [
          {
            $set: {
              currentActivityId: "$$REMOVE",
              recentCompletedActivityIds: {
                $slice: [
                  {
                    $concatArrays: [
                      {
                        $filter: {
                          input: {
                            $ifNull: ["$recentCompletedActivityIds", []],
                          },
                          as: "completedId",
                          cond: { $ne: ["$$completedId", activity.id] },
                        },
                      },
                      [activity.id],
                    ],
                  },
                  -10,
                ],
              },
              updatedAt: at,
            },
          },
        ],
      );
      return;
    } else if (to === "cancelled") {
      update = {
        $unset: { currentActivityId: "" },
        $set: { updatedAt: at },
      };
    } else {
      return;
    }
    await collection.updateOne(
      { actorId: activity.actorId } as Filter<ActorLifeStateEntity>,
      update,
    );
  }
}

function assertActivityTransition(
  from: LifeActivityStatus,
  to: LifeActivityStatus,
): void {
  if (from === to) return;
  const allowed: Record<LifeActivityStatus, LifeActivityStatus[]> = {
    planned: ["running", "cancelled"],
    running: ["completed", "cancelled"],
    completed: [],
    cancelled: [],
  };
  if (!allowed[from].includes(to)) {
    throw new Error(`Invalid life activity transition: ${from} -> ${to}`);
  }
}
