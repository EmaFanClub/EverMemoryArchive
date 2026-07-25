import { randomUUID } from "node:crypto";
import type { Filter, UpdateFilter } from "mongodb";

import type {
  ActorInterestEntity,
  ActorLifeStateEntity,
  HomeObjectEntity,
  ListHomeObjectsRequest,
  MarkLifeActivityProjectionRequest,
  MoveActorHomeLocationRequest,
  ObserveHomeObjectRequest,
  ClaimLifeActivityRequest,
  CompleteLifeActivityRequest,
  LifeActivityEffect,
  LifeActivityEntity,
  LifeActivityStatus,
  LifeActivityTransitionRequest,
  LifeWorldDB,
  ListActorInterestsRequest,
  ListLifeActivitiesRequest,
  ListPlaceDiscoveriesRequest,
  ListShareCandidatesRequest,
  ListWebDiscoveriesRequest,
  ListWorldPlaceConnectionsRequest,
  ListWorldPlacesRequest,
  PlaceDiscoveryEntity,
  RequeueLifeActivityRequest,
  ShareCandidateEntity,
  ShareCandidateStatus,
  WebDiscoveryEntity,
  WorldPlaceConnectionEntity,
  WorldPlaceConnectionStatus,
  WorldPlaceConnectionTransitionRequest,
  WorldPlaceEntity,
  WorldPlaceStatus,
  WorldPlaceTransitionRequest,
} from "../base";
import type { Mongo } from "../mongo";
import {
  normalizeWorldPlaceDetails,
  resolveWorldPlaceDetailLevel,
} from "../../world/dynamic_places";
import { getNextId, omitMongoId, upsertEntity } from "../mongo/utils";

const ACTOR_LIFE_STATES = "actor_life_states";
const LIFE_ACTIVITIES = "life_activities";
const HOME_OBJECTS = "home_objects";
const ACTOR_INTERESTS = "actor_interests";
const WEB_DISCOVERIES = "web_discoveries";
const SHARE_CANDIDATES = "share_candidates";
const WORLD_PLACES = "world_places";
const WORLD_PLACE_CONNECTIONS = "world_place_connections";
const PLACE_DISCOVERIES = "place_discoveries";

/** MongoDB persistence for life state, activities, interests and discoveries. */
export class MongoLifeWorldDB implements LifeWorldDB {
  readonly collections = [
    ACTOR_LIFE_STATES,
    LIFE_ACTIVITIES,
    HOME_OBJECTS,
    ACTOR_INTERESTS,
    WEB_DISCOVERIES,
    SHARE_CANDIDATES,
    WORLD_PLACES,
    WORLD_PLACE_CONNECTIONS,
    PLACE_DISCOVERIES,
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

  async moveActorHomeLocation(
    req: MoveActorHomeLocationRequest,
  ): Promise<ActorLifeStateEntity | null> {
    const order = `move:${req.locationId}`;
    const now = Date.now();
    const updated = await this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES)
      .findOneAndUpdate(
        {
          actorId: req.actorId,
          worldId: req.worldId,
          $and: [
            {
              $or: [
                { homeInspectionToken: { $exists: false } },
                { homeInspectionUntil: { $lte: now } },
              ],
            },
            {
              $or: [
                { locationFenceAt: { $exists: false } },
                { locationFenceAt: { $lt: req.movedAt } },
                {
                  locationFenceAt: req.movedAt,
                  locationFenceOrder: { $lte: order },
                },
              ],
            },
          ],
        },
        {
          $set: {
            currentLocationId: req.locationId,
            homeNavigationAt: req.movedAt,
            locationFenceAt: req.movedAt,
            locationFenceOrder: order,
            updatedAt: req.movedAt,
          },
        },
        { returnDocument: "after" },
      );
    if (updated) return omitMongoId(updated);
    const existing = await this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES)
      .findOne({ actorId: req.actorId, worldId: req.worldId });
    return existing?.currentLocationId === req.locationId &&
      existing.locationFenceAt === req.movedAt &&
      existing.locationFenceOrder === order
      ? omitMongoId(existing)
      : null;
  }

  async listHomeObjects(
    req: ListHomeObjectsRequest,
  ): Promise<HomeObjectEntity[]> {
    const filter: Filter<HomeObjectEntity> = { actorId: req.actorId };
    if (req.worldId !== undefined) filter.worldId = req.worldId;
    if (req.locationId !== undefined) filter.locationId = req.locationId;
    return (
      await this.mongo
        .getDb()
        .collection<HomeObjectEntity>(HOME_OBJECTS)
        .find(filter)
        .sort({ locationId: 1, objectKey: 1 })
        .toArray()
    ).map(omitMongoId);
  }

  async upsertHomeObject(entity: HomeObjectEntity): Promise<number> {
    // Default furniture is seed data, not an authoritative replacement for
    // actor-owned interaction state. Reconciliation may therefore only insert.
    entity.interaction ??= entity.container
      ? { position: "closed", contentsKnowledge: "unknown" }
      : { position: "not-applicable", contentsKnowledge: "not-applicable" };
    const filter: Filter<HomeObjectEntity> = {
      actorId: entity.actorId,
      worldId: entity.worldId,
      objectKey: entity.objectKey,
    };
    const existing = await this.mongo
      .getDb()
      .collection<HomeObjectEntity>(HOME_OBJECTS)
      .findOne(filter, { projection: { id: 1 } });
    if (existing?.id !== undefined) return existing.id;
    return this.insertOnceByNaturalKey(HOME_OBJECTS, filter, entity);
  }

  async observeHomeObject(
    req: ObserveHomeObjectRequest,
  ): Promise<HomeObjectEntity | null> {
    const token = `inspect:${req.actorId}:${randomUUID()}`;
    const now = Date.now();
    const lockUntil = now + 30_000;
    const expectedFenceAt = req.expectedLocationFenceAt;
    const expectedFenceOrder = req.expectedLocationFenceOrder;
    const stateCollection = this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES);
    // Acquire a bounded actor-state lock with the exact location and fence seen
    // by the controller. Moves and activity projection honor the same lock.
    const lockFilter = {
      actorId: req.actorId,
      worldId: req.worldId,
      currentLocationId: req.locationId,
      ...(expectedFenceAt === undefined
        ? { locationFenceAt: { $exists: false } }
        : { locationFenceAt: expectedFenceAt }),
      ...(expectedFenceOrder === undefined
        ? { locationFenceOrder: { $exists: false } }
        : { locationFenceOrder: expectedFenceOrder }),
      $or: [
        { homeInspectionToken: { $exists: false } },
        { homeInspectionUntil: { $lte: now } },
      ],
    } satisfies Filter<ActorLifeStateEntity>;
    let locked: ActorLifeStateEntity | null = null;
    // Concurrent identical inspections serialize behind the short actor lock;
    // retrying is bounded and never relaxes the location/fence predicates.
    for (let attempt = 0; attempt < 4 && !locked; attempt += 1) {
      locked = await stateCollection.findOneAndUpdate(
        lockFilter,
        {
          $set: { homeInspectionToken: token, homeInspectionUntil: lockUntil },
        },
        { returnDocument: "after" },
      );
      if (!locked && attempt < 3)
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!locked) return null;
    try {
      const set: Record<string, unknown> = {
        "interaction.observedAt": req.observedAt,
        updatedAt: req.observedAt,
      };
      if (req.open !== undefined)
        set["interaction.position"] = req.open ? "open" : "closed";
      const collection = this.mongo
        .getDb()
        .collection<HomeObjectEntity>(HOME_OBJECTS);
      const updated = await collection.findOneAndUpdate(
        {
          actorId: req.actorId,
          worldId: req.worldId,
          locationId: req.locationId,
          objectKey: req.objectKey,
          ...(req.open !== undefined ? { container: true } : {}),
          $or: [
            { "interaction.observedAt": { $exists: false } },
            { "interaction.observedAt": { $lt: req.observedAt } },
          ],
        },
        { $set: set },
        { returnDocument: "after" },
      );
      if (updated) return omitMongoId(updated);
      const existing = await collection.findOne({
        actorId: req.actorId,
        worldId: req.worldId,
        locationId: req.locationId,
        objectKey: req.objectKey,
      });
      if (!existing || (req.open && existing.interaction.position !== "open"))
        return null;
      return omitMongoId(existing);
    } finally {
      await stateCollection.updateOne(
        { actorId: req.actorId, homeInspectionToken: token },
        { $unset: { homeInspectionToken: "", homeInspectionUntil: "" } },
      );
    }
  }

  async getLifeActivity(id: number): Promise<LifeActivityEntity | null> {
    return this.getById<LifeActivityEntity>(LIFE_ACTIVITIES, id);
  }

  async getCurrentLifeActivity(
    actorId: number,
  ): Promise<LifeActivityEntity | null> {
    const entity = await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .findOne(
        { actorId, status: "running" },
        { sort: { startedAt: -1, id: -1 } },
      );
    return entity ? omitMongoId(entity) : null;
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
    if (req.effectsApplied !== undefined) {
      filter.effectsAppliedAt = req.effectsApplied
        ? { $exists: true }
        : { $exists: false };
    }
    if (req.completedAfter) {
      const { completedAt, id } = req.completedAfter;
      filter.$or = [
        { completedAt: { $gt: completedAt } },
        { completedAt, id: { $gt: id } },
      ];
    }
    const completionOrder = Array.isArray(req.status)
      ? req.status.length === 1 && req.status[0] === "completed"
      : req.status === "completed";
    let cursor = this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .find(filter)
      .sort(
        completionOrder
          ? {
              completedAt: req.sort === "desc" ? -1 : 1,
              id: req.sort === "desc" ? -1 : 1,
            }
          : { plannedStartAt: req.sort === "desc" ? -1 : 1, id: 1 },
      );
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray()).map(omitMongoId);
  }

  async listLifeActivitiesNeedingEffects(
    actorId: number,
    limit: number,
  ): Promise<LifeActivityEntity[]> {
    return this.listLifeActivities({
      actorId,
      status: "completed",
      effectsApplied: false,
      sort: "asc",
      limit,
    });
  }

  async upsertLifeActivity(entity: LifeActivityEntity): Promise<number> {
    entity.relatedInterestIds ??= [];
    entity.relatedMemoryIds ??= [];
    entity.activityGeneration ??= 1;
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
    req: ClaimLifeActivityRequest,
  ): Promise<LifeActivityEntity | null> {
    const collection = this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES);
    const at = req.transitionedAt ?? Date.now();
    const executionKey = req.executionKey ?? `life-activity:${req.id}`;
    const leaseExpiresAt = at + (req.leaseDurationMs ?? 5 * 60_000);
    const updated = await collection.findOneAndUpdate(
      {
        id: req.id,
        status: "planned",
        ...(req.expectedGeneration !== undefined
          ? {
              $or: [
                { activityGeneration: req.expectedGeneration },
                ...(req.expectedGeneration === 1
                  ? [{ activityGeneration: { $exists: false } }]
                  : []),
              ],
            }
          : {}),
        autoRetryDisabled: { $ne: true },
        $and: [
          {
            $or: [
              { nextAttemptAt: { $exists: false } },
              { nextAttemptAt: { $lte: at } },
            ],
          },
          {
            $or: [
              { leaseExpiresAt: { $exists: false } },
              { leaseExpiresAt: { $lte: at } },
            ],
          },
        ],
      },
      {
        $set: {
          ...req.patch,
          status: "running",
          executionKey,
          currentAttemptToken: executionKey,
          activityGeneration: req.expectedGeneration ?? 1,
          leaseExpiresAt,
          startedAt: at,
          lastAttemptAt: at,
          updatedAt: at,
        },
        $inc: { attemptCount: 1 },
        $push: {
          attempts: {
            token: executionKey,
            generation: req.expectedGeneration ?? 1,
            attemptNumber: 0,
            startedAt: at,
            leaseExpiresAt,
            outcome: "running",
          },
        },
        $unset: { nextAttemptAt: "", lastBlockReason: "", lastError: "" },
      },
      { returnDocument: "after" },
    );
    if (!updated) return null;
    await collection.updateOne(
      { id: req.id },
      {
        $set: {
          "attempts.$[attempt].attemptNumber": updated.attemptCount ?? 1,
        },
      },
      { arrayFilters: [{ "attempt.token": executionKey }] },
    );
    const entity = omitMongoId(updated);
    const attempt = entity.attempts?.find(
      (item) => item.token === executionKey,
    );
    if (attempt) attempt.attemptNumber = entity.attemptCount ?? 1;
    await this.reflectActivityTransition(entity, "running", at);
    return entity;
  }

  async markLifeActivityProjection(
    req: MarkLifeActivityProjectionRequest,
  ): Promise<LifeActivityEntity | null> {
    const at = req.observedAt ?? Date.now();
    const naturalKey = `life-activity:${req.id}:generation:${req.generation}`;
    const updated = await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .findOneAndUpdate(
        {
          id: req.id,
          $or: [
            { activityGeneration: req.generation },
            ...(req.generation === 1
              ? [{ activityGeneration: { $exists: false } }]
              : []),
          ],
          ...(req.status === "scheduled" || req.status === "running"
            ? { status: { $in: ["planned", "running"] } }
            : {}),
        },
        {
          $set: {
            projection: {
              generation: req.generation,
              naturalKey,
              status: req.status,
              observedAt: at,
              ...(req.scheduledAt !== undefined
                ? { scheduledAt: req.scheduledAt }
                : {}),
              ...(req.error !== undefined ? { error: req.error } : {}),
            },
            updatedAt: at,
          },
        },
        { returnDocument: "after" },
      );
    return updated ? omitMongoId(updated) : null;
  }

  async requeueLifeActivity(
    req: RequeueLifeActivityRequest,
  ): Promise<LifeActivityEntity | null> {
    const at = req.transitionedAt ?? Date.now();
    const updated = await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .findOneAndUpdate(
        {
          id: req.id,
          status: "running",
          ...(req.executionKey !== undefined
            ? { executionKey: req.executionKey }
            : { executionKey: { $exists: false } }),
        },
        {
          $set: {
            status: "planned",
            nextAttemptAt: req.retryAt,
            ...(req.progress !== undefined ? { progress: req.progress } : {}),
            ...(req.blockReason !== undefined
              ? { lastBlockReason: req.blockReason }
              : {}),
            ...(req.error !== undefined ? { lastError: req.error } : {}),
            ...(req.autoRetryDisabled !== undefined
              ? { autoRetryDisabled: req.autoRetryDisabled }
              : {}),
            ...(req.needsAttentionAt !== undefined
              ? { needsAttentionAt: req.needsAttentionAt }
              : {}),
            updatedAt: at,
          },
          $unset: {
            executionKey: "",
            currentAttemptToken: "",
            leaseExpiresAt: "",
          },
        },
        { returnDocument: "after" },
      );
    if (!updated) return null;
    if (req.executionKey !== undefined) {
      await this.updateAttemptAudit(req.id, req.executionKey, {
        endedAt: at,
        outcome: req.autoRetryDisabled
          ? "needs_attention"
          : req.blockReason === "partial_progress"
            ? "retry_scheduled"
            : "blocked",
        ...(req.progress !== undefined ? { progress: req.progress } : {}),
        ...(req.blockReason !== undefined
          ? { blockReason: req.blockReason }
          : {}),
        ...(req.error !== undefined ? { error: req.error } : {}),
      });
    }
    const entity = omitMongoId(updated);
    await this.reflectActivityTransition(entity, "planned", at);
    return entity;
  }

  async completeLifeActivity(
    req: CompleteLifeActivityRequest,
  ): Promise<LifeActivityEntity | null> {
    const collection = this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES);
    const at = req.transitionedAt ?? Date.now();
    const updated = await collection.findOneAndUpdate(
      {
        id: req.id,
        status: "running",
        executionKey: req.executionKey,
        leaseExpiresAt: { $gt: at },
      },
      {
        $set: {
          ...req.patch,
          status: "completed",
          completedAt: at,
          updatedAt: at,
        },
        $unset: {
          leaseExpiresAt: "",
          nextAttemptAt: "",
          currentAttemptToken: "",
        },
      },
      { returnDocument: "after" },
    );
    if (updated) {
      await this.updateAttemptAudit(req.id, req.executionKey, {
        endedAt: at,
        outcome: "completed",
      });
      const entity = omitMongoId(updated);
      await this.reflectActivityTransition(entity, "completed", at);
      return entity;
    }
    const existing = await collection.findOne({ id: req.id });
    return existing?.status === "completed" &&
      existing.executionKey === req.executionKey
      ? omitMongoId(existing)
      : null;
  }

  async claimLifeActivityEffect(
    id: number,
    effect: LifeActivityEffect,
    appliedAt = Date.now(),
  ): Promise<boolean> {
    const path = `effects.${effect}`;
    const updated = await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .findOneAndUpdate(
        { id, status: "completed", [path]: { $exists: false } },
        { $set: { [path]: appliedAt, updatedAt: appliedAt } },
        { returnDocument: "after" },
      );
    return updated !== null;
  }

  async markLifeActivityEffectsApplied(
    id: number,
    appliedAt = Date.now(),
  ): Promise<boolean> {
    const result = await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .updateOne(
        { id, status: "completed" },
        { $set: { effectsAppliedAt: appliedAt, updatedAt: appliedAt } },
      );
    return result.matchedCount === 1;
  }

  async applyLifeActivityToInterest(
    interestId: number,
    activityId: number,
    appliedAt = Date.now(),
  ): Promise<boolean> {
    const result = await this.mongo
      .getDb()
      .collection<ActorInterestEntity>(ACTOR_INTERESTS)
      .updateOne(
        { id: interestId, appliedActivityIds: { $ne: activityId } },
        {
          $inc: {
            totalEngagements: 1,
            competence: 0.025,
            curiosity: -0.03,
            novelty: -0.04,
            fatigue: 0.12,
            affinity: 0.005,
          },
          $addToSet: { appliedActivityIds: activityId },
          $set: { lastEngagedAt: appliedAt, updatedAt: appliedAt },
        },
      );
    return result.modifiedCount === 1;
  }

  async applyExplorationVisit(
    placeId: number,
    activityId: number,
    status: WorldPlaceStatus,
    appliedAt = Date.now(),
  ): Promise<WorldPlaceEntity | null> {
    // Never trust a caller-supplied activity snapshot for a world mutation.
    // The terminal activity row is the completion fence and single source of truth.
    const activity = await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .findOne({
        id: activityId,
        status: "completed",
        type: "explore",
        locationId: `world-place-${placeId}`,
      });
    if (!activity) return null;
    const collection = this.mongo
      .getDb()
      .collection<WorldPlaceEntity>(WORLD_PLACES);
    const updated = await collection.findOneAndUpdate(
      {
        id: placeId,
        actorId: activity.actorId,
        visitedActivityIds: { $ne: activityId },
      },
      {
        $inc: { visitCount: 1 },
        $addToSet: { visitedActivityIds: activityId },
        $set: { status, lastVisitedAt: appliedAt, updatedAt: appliedAt },
      },
      { returnDocument: "after" },
    );
    if (updated) {
      const entity = normalizeWorldPlaceDetails(omitMongoId(updated));
      await collection.updateOne(
        { id: placeId, visitCount: entity.visitCount },
        { $set: { detailLevel: entity.detailLevel } },
      );
      return entity;
    }
    const existing = await this.mongo
      .getDb()
      .collection<WorldPlaceEntity>(WORLD_PLACES)
      .findOne({ id: placeId });
    return existing?.actorId === activity.actorId &&
      existing.visitedActivityIds?.includes(activityId)
      ? normalizeWorldPlaceDetails(omitMongoId(existing))
      : null;
  }

  async applyLifeActivityState(
    activity: LifeActivityEntity,
    appliedAt = Date.now(),
  ): Promise<boolean> {
    if (activity.id === undefined || activity.status !== "completed")
      return false;
    const completedAt = activity.completedAt ?? 0;
    const version = activity.effectsVersion ?? 1;
    const locationOrder = `activity:${String(activity.id).padStart(16, "0")}:version:${String(version).padStart(8, "0")}`;
    const now = Date.now();
    const locationIsNewer = {
      $or: [
        { $lt: [{ $ifNull: ["$locationFenceAt", -1] }, completedAt] },
        {
          $and: [
            { $eq: [{ $ifNull: ["$locationFenceAt", -1] }, completedAt] },
            { $lt: [{ $ifNull: ["$locationFenceOrder", ""] }, locationOrder] },
          ],
        },
      ],
    };
    const result = await this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES)
      .updateOne(
        {
          actorId: activity.actorId,
          $and: [
            {
              $or: [
                { homeInspectionToken: { $exists: false } },
                { homeInspectionUntil: { $lte: now } },
              ],
            },
            {
              $or: [
                { stateProjectionCompletedAt: { $exists: false } },
                { stateProjectionCompletedAt: { $lt: completedAt } },
                {
                  stateProjectionCompletedAt: completedAt,
                  stateProjectionActivityId: { $lt: activity.id },
                },
                {
                  stateProjectionCompletedAt: completedAt,
                  stateProjectionActivityId: activity.id,
                  $or: [
                    { stateProjectionVersion: { $exists: false } },
                    { stateProjectionVersion: { $lt: version } },
                  ],
                },
              ],
            },
          ],
        },
        [
          {
            $set: {
              currentLocationId: {
                $cond: [
                  locationIsNewer,
                  activity.locationId,
                  "$currentLocationId",
                ],
              },
              locationFenceAt: {
                $cond: [locationIsNewer, completedAt, "$locationFenceAt"],
              },
              locationFenceOrder: {
                $cond: [locationIsNewer, locationOrder, "$locationFenceOrder"],
              },
              ...(activity.moodAfter !== undefined
                ? { mood: { $literal: activity.moodAfter } }
                : {}),
              stateProjectionCompletedAt: completedAt,
              stateProjectionActivityId: activity.id,
              stateProjectionVersion: version,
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
              updatedAt: appliedAt,
            },
          },
        ],
      );
    if (result.modifiedCount === 1) return true;
    // A crash can occur after the atomic state write but before its activity
    // marker is claimed. Treat only this exact persisted projection as an
    // idempotent success; lock/fence conflicts remain retryable failures.
    const projected = await this.mongo
      .getDb()
      .collection<ActorLifeStateEntity>(ACTOR_LIFE_STATES)
      .findOne({
        actorId: activity.actorId,
        stateProjectionCompletedAt: completedAt,
        stateProjectionActivityId: activity.id,
        stateProjectionVersion: version,
      });
    return projected !== null;
  }

  async getWorldPlace(id: number): Promise<WorldPlaceEntity | null> {
    const place = await this.getById<WorldPlaceEntity>(WORLD_PLACES, id);
    return place ? normalizeWorldPlaceDetails(place) : null;
  }

  async listWorldPlaces(
    req: ListWorldPlacesRequest,
  ): Promise<WorldPlaceEntity[]> {
    const filter: Filter<WorldPlaceEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.worldId !== undefined) filter.worldId = req.worldId;
    if (req.status !== undefined) {
      filter.status = Array.isArray(req.status)
        ? { $in: req.status }
        : req.status;
    }
    if (req.tag !== undefined) filter.tags = req.tag;
    let cursor = this.mongo
      .getDb()
      .collection<WorldPlaceEntity>(WORLD_PLACES)
      .find(filter)
      .sort({ updatedAt: -1, id: 1 });
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray())
      .map(omitMongoId)
      .map(normalizeWorldPlaceDetails);
  }

  async upsertWorldPlace(entity: WorldPlaceEntity): Promise<number> {
    entity.tags ??= [];
    entity.visitCount ??= 0;
    entity.importance ??= "ordinary";
    entity.details ??= [];
    entity.detailLevel = resolveWorldPlaceDetailLevel(entity);
    entity.updatedAt = Date.now();
    if (entity.id === undefined) {
      return this.upsertByNaturalKey(
        WORLD_PLACES,
        {
          actorId: entity.actorId,
          worldId: entity.worldId,
          placeKey: entity.placeKey,
        },
        entity,
      );
    }
    return upsertEntity(this.mongo, WORLD_PLACES, entity);
  }

  async deleteWorldPlace(id: number): Promise<boolean> {
    return this.deleteById(WORLD_PLACES, id);
  }

  async transitionWorldPlace(
    req: WorldPlaceTransitionRequest,
  ): Promise<WorldPlaceEntity | null> {
    assertWorldPlaceTransition(req.from, req.to);
    const at = req.transitionedAt ?? Date.now();
    const timestamps =
      req.to === "located"
        ? { firstLocatedAt: at }
        : req.to === "visited" || req.to === "familiar"
          ? { lastVisitedAt: at }
          : {};
    const increments =
      req.to === "visited" || req.to === "familiar"
        ? { visitCount: 1 }
        : undefined;
    return this.transitionStatus<WorldPlaceEntity>(
      WORLD_PLACES,
      req.id,
      req.from,
      req.to,
      at,
      timestamps,
      increments,
    );
  }

  async getWorldPlaceConnection(
    id: number,
  ): Promise<WorldPlaceConnectionEntity | null> {
    return this.getById<WorldPlaceConnectionEntity>(
      WORLD_PLACE_CONNECTIONS,
      id,
    );
  }

  async listWorldPlaceConnections(
    req: ListWorldPlaceConnectionsRequest,
  ): Promise<WorldPlaceConnectionEntity[]> {
    const filter: Filter<WorldPlaceConnectionEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.worldId !== undefined) filter.worldId = req.worldId;
    if (req.placeId !== undefined) {
      filter.$or = [{ fromPlaceId: req.placeId }, { toPlaceId: req.placeId }];
    }
    if (req.status !== undefined) {
      filter.status = Array.isArray(req.status)
        ? { $in: req.status }
        : req.status;
    }
    let cursor = this.mongo
      .getDb()
      .collection<WorldPlaceConnectionEntity>(WORLD_PLACE_CONNECTIONS)
      .find(filter)
      .sort({ updatedAt: -1, id: 1 });
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray()).map(omitMongoId);
  }

  async upsertWorldPlaceConnection(
    entity: WorldPlaceConnectionEntity,
  ): Promise<number> {
    entity.traversalCount ??= 0;
    entity.updatedAt = Date.now();
    if (entity.id === undefined) {
      return this.upsertByNaturalKey(
        WORLD_PLACE_CONNECTIONS,
        {
          actorId: entity.actorId,
          worldId: entity.worldId,
          fromPlaceId: entity.fromPlaceId,
          toPlaceId: entity.toPlaceId,
          kind: entity.kind,
        },
        entity,
      );
    }
    return upsertEntity(this.mongo, WORLD_PLACE_CONNECTIONS, entity);
  }

  async deleteWorldPlaceConnection(id: number): Promise<boolean> {
    return this.deleteById(WORLD_PLACE_CONNECTIONS, id);
  }

  async transitionWorldPlaceConnection(
    req: WorldPlaceConnectionTransitionRequest,
  ): Promise<WorldPlaceConnectionEntity | null> {
    assertWorldPlaceConnectionTransition(req.from, req.to);
    const at = req.transitionedAt ?? Date.now();
    return this.transitionStatus<WorldPlaceConnectionEntity>(
      WORLD_PLACE_CONNECTIONS,
      req.id,
      req.from,
      req.to,
      at,
      req.to === "traversed" ? { lastTraversedAt: at } : {},
      req.to === "traversed" ? { traversalCount: 1 } : undefined,
    );
  }

  async getPlaceDiscovery(id: number): Promise<PlaceDiscoveryEntity | null> {
    return this.getById<PlaceDiscoveryEntity>(PLACE_DISCOVERIES, id);
  }

  async listPlaceDiscoveries(
    req: ListPlaceDiscoveriesRequest,
  ): Promise<PlaceDiscoveryEntity[]> {
    const filter: Filter<PlaceDiscoveryEntity> = {};
    if (req.actorId !== undefined) filter.actorId = req.actorId;
    if (req.worldId !== undefined) filter.worldId = req.worldId;
    if (req.placeId !== undefined) filter.placeId = req.placeId;
    if (req.source !== undefined) filter["provenance.source"] = req.source;
    if (req.observedAfter !== undefined) {
      filter["provenance.observedAt"] = { $gte: req.observedAfter };
    }
    let cursor = this.mongo
      .getDb()
      .collection<PlaceDiscoveryEntity>(PLACE_DISCOVERIES)
      .find(filter)
      .sort({ "provenance.observedAt": -1, id: -1 });
    if (req.limit !== undefined) cursor = cursor.limit(req.limit);
    return (await cursor.toArray()).map(omitMongoId);
  }

  async upsertPlaceDiscovery(entity: PlaceDiscoveryEntity): Promise<number> {
    entity.relatedMemoryIds ??= [];
    entity.updatedAt = Date.now();
    if (entity.id === undefined) {
      return this.insertOnceByNaturalKey(
        PLACE_DISCOVERIES,
        {
          actorId: entity.actorId,
          worldId: entity.worldId,
          discoveryKey: entity.discoveryKey,
        },
        entity,
      );
    }
    return upsertEntity(this.mongo, PLACE_DISCOVERIES, entity);
  }

  async deletePlaceDiscovery(id: number): Promise<boolean> {
    return this.deleteById(PLACE_DISCOVERIES, id);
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
      db.collection(HOME_OBJECTS).createIndex({ id: 1 }, { unique: true }),
      db
        .collection(HOME_OBJECTS)
        .createIndex(
          { actorId: 1, worldId: 1, objectKey: 1 },
          { unique: true },
        ),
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
      db.collection(LIFE_ACTIVITIES).createIndex({
        actorId: 1,
        status: 1,
        effectsAppliedAt: 1,
        completedAt: 1,
        id: 1,
      }),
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
      db.collection(WORLD_PLACES).createIndex({ id: 1 }, { unique: true }),
      db
        .collection(WORLD_PLACES)
        .createIndex({ actorId: 1, worldId: 1, placeKey: 1 }, { unique: true }),
      db
        .collection(WORLD_PLACES)
        .createIndex({ actorId: 1, worldId: 1, status: 1, updatedAt: -1 }),
      db
        .collection(WORLD_PLACE_CONNECTIONS)
        .createIndex({ id: 1 }, { unique: true }),
      db
        .collection(WORLD_PLACE_CONNECTIONS)
        .createIndex(
          { actorId: 1, worldId: 1, fromPlaceId: 1, toPlaceId: 1, kind: 1 },
          { unique: true },
        ),
      db
        .collection(WORLD_PLACE_CONNECTIONS)
        .createIndex({ actorId: 1, worldId: 1, status: 1 }),
      db.collection(PLACE_DISCOVERIES).createIndex({ id: 1 }, { unique: true }),
      db
        .collection(PLACE_DISCOVERIES)
        .createIndex(
          { actorId: 1, worldId: 1, discoveryKey: 1 },
          { unique: true },
        ),
      db
        .collection(PLACE_DISCOVERIES)
        .createIndex({ actorId: 1, placeId: 1, "provenance.observedAt": -1 }),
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

  private async upsertByNaturalKey<
    T extends { id?: number; createdAt?: number; updatedAt?: number },
  >(collectionName: string, filter: Filter<T>, entity: T): Promise<number> {
    const id = await getNextId(this.mongo, collectionName);
    const { id: ignoredId, createdAt, ...fields } = entity;
    void ignoredId;
    const persisted = await this.mongo
      .getDb()
      .collection<T>(collectionName)
      .findOneAndUpdate(
        filter,
        {
          $set: fields,
          $setOnInsert: { id, createdAt: createdAt ?? Date.now() },
        } as UpdateFilter<T>,
        { upsert: true, returnDocument: "after" },
      );
    if (persisted?.id === undefined) {
      throw new Error(`Failed to upsert ${collectionName}`);
    }
    return persisted.id;
  }

  private async deleteById(
    collectionName: string,
    id: number,
  ): Promise<boolean> {
    return (
      (await this.mongo.getDb().collection(collectionName).deleteOne({ id }))
        .deletedCount === 1
    );
  }

  private async transitionStatus<
    T extends { id?: number; status: string; updatedAt?: number },
  >(
    collectionName: string,
    id: number,
    from: T["status"],
    to: T["status"],
    at: number,
    fields: Partial<T>,
    increments?: Record<string, number>,
  ): Promise<T | null> {
    const collection = this.mongo.getDb().collection<T>(collectionName);
    const update: UpdateFilter<T> = {
      $set: { ...fields, status: to, updatedAt: at } as Partial<T>,
      ...(increments ? { $inc: increments } : {}),
    } as UpdateFilter<T>;
    const updated = await collection.findOneAndUpdate(
      { id, status: from } as Filter<T>,
      update,
      { returnDocument: "after" },
    );
    if (updated) return omitMongoId(updated) as unknown as T;
    const existing = await collection.findOne({ id } as Filter<T>);
    return existing?.status === to
      ? (omitMongoId(existing) as unknown as T)
      : null;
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

  private async updateAttemptAudit(
    id: number,
    token: string,
    patch: Partial<import("../base").LifeActivityAttempt>,
  ): Promise<void> {
    const set = Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [
        `attempts.$[attempt].${key}`,
        value,
      ]),
    );
    if (Object.keys(set).length === 0) return;
    await this.mongo
      .getDb()
      .collection<LifeActivityEntity>(LIFE_ACTIVITIES)
      .updateOne(
        { id, "attempts.token": token },
        { $set: set },
        { arrayFilters: [{ "attempt.token": token }] },
      );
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
        {
          actorId: activity.actorId,
          currentActivityId: activity.id,
        } as Filter<ActorLifeStateEntity>,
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
    } else if (to === "cancelled" || to === "planned") {
      update = {
        $unset: { currentActivityId: "" },
        $set: { updatedAt: at },
      };
    } else {
      return;
    }
    await collection.updateOne(
      {
        actorId: activity.actorId,
        ...(to === "cancelled" || to === "planned"
          ? { currentActivityId: activity.id }
          : {}),
      } as Filter<ActorLifeStateEntity>,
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

function assertWorldPlaceTransition(
  from: WorldPlaceStatus,
  to: WorldPlaceStatus,
): void {
  if (from === to) return;
  const allowed: Record<WorldPlaceStatus, WorldPlaceStatus[]> = {
    rumored: ["located", "dormant", "closed"],
    located: ["visited", "dormant", "closed"],
    visited: ["visited", "familiar", "dormant", "closed"],
    familiar: ["familiar", "dormant", "closed"],
    dormant: ["located", "visited", "familiar", "closed"],
    closed: [],
  };
  if (!allowed[from].includes(to)) {
    throw new Error(`Invalid world place transition: ${from} -> ${to}`);
  }
}

function assertWorldPlaceConnectionTransition(
  from: WorldPlaceConnectionStatus,
  to: WorldPlaceConnectionStatus,
): void {
  if (from === to) return;
  const allowed: Record<
    WorldPlaceConnectionStatus,
    WorldPlaceConnectionStatus[]
  > = {
    rumored: ["known", "dormant", "closed"],
    known: ["traversed", "dormant", "closed"],
    traversed: ["dormant", "closed"],
    dormant: ["known", "traversed", "closed"],
    closed: [],
  };
  if (!allowed[from].includes(to)) {
    throw new Error(
      `Invalid world place connection transition: ${from} -> ${to}`,
    );
  }
}
