import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  createMongo,
  MongoLifeWorldDB,
  type ActorLifeStateEntity,
  type LifeActivityEntity,
  type Mongo,
  type WorldPlaceConnectionEntity,
  type WorldPlaceEntity,
} from "../..";

const mood = {
  valence: 0.2,
  arousal: 0.3,
  socialEnergy: 0.5,
  curiosity: 0.7,
  stress: 0.1,
  updatedAt: 1_700_000_000_000,
  causes: [],
};

function state(
  overrides: Partial<ActorLifeStateEntity> = {},
): ActorLifeStateEntity {
  return {
    actorId: 1,
    worldId: "ema-home",
    timezone: "Asia/Shanghai",
    homeLocationId: "home",
    currentLocationId: "living-room",
    mood,
    recentCompletedActivityIds: [],
    ...overrides,
  };
}

function activity(
  overrides: Partial<LifeActivityEntity> = {},
): LifeActivityEntity {
  return {
    actorId: 1,
    type: "reading",
    title: "Read by the window",
    locationId: "living-room",
    status: "planned",
    plannedAt: 1_700_000_000_000,
    plannedStartAt: 1_700_000_001_000,
    motivation: "Continue a novel",
    relatedInterestIds: [],
    relatedMemoryIds: [],
    experienceSource: "activity",
    ...overrides,
  };
}

function place(overrides: Partial<WorldPlaceEntity> = {}): WorldPlaceEntity {
  return {
    actorId: 1,
    worldId: "ema-home",
    placeKey: "riverside-cafe",
    name: "Riverside Cafe",
    availableActivityTypes: ["visit"],
    weatherExposure: "indoor",
    private: false,
    status: "rumored",
    provenance: {
      source: "conversation",
      sourceId: "message:1",
      observedAt: 100,
    },
    tags: ["coffee"],
    visitCount: 0,
    ...overrides,
  };
}

function connection(
  fromPlaceId: number,
  toPlaceId: number,
  overrides: Partial<WorldPlaceConnectionEntity> = {},
): WorldPlaceConnectionEntity {
  return {
    actorId: 1,
    worldId: "ema-home",
    fromPlaceId,
    toPlaceId,
    kind: "walk",
    status: "known",
    provenance: { source: "world", observedAt: 200 },
    traversalCount: 0,
    ...overrides,
  };
}

describe("MongoLifeWorldDB", () => {
  let mongo: Mongo;
  let db: MongoLifeWorldDB;

  beforeEach(async () => {
    mongo = await createMongo("", "test", "memory");
    await mongo.connect();
    db = new MongoLifeWorldDB(mongo);
    await db.createIndices();
  }, 60_000);

  afterEach(async () => {
    await mongo.close();
  });

  test("upserts one life-state and keeps only ten recent activities", async () => {
    const id = await db.upsertActorLifeState(
      state({
        recentCompletedActivityIds: Array.from({ length: 12 }, (_, i) => i + 1),
      }),
    );
    const secondId = await db.upsertActorLifeState(
      state({
        currentLocationId: "balcony",
        recentCompletedActivityIds: [3, 4],
      }),
    );

    expect(secondId).toBe(id);
    expect(await db.getActorLifeState(1)).toMatchObject({
      id,
      currentLocationId: "balcony",
      recentCompletedActivityIds: [3, 4],
      mood,
    });
  });

  test("creates activities idempotently and lists with filters", async () => {
    const first = await db.upsertLifeActivity(
      activity({ idempotencyKey: "job:1" }),
    );
    const retry = await db.upsertLifeActivity(
      activity({ idempotencyKey: "job:1", title: "retry must not overwrite" }),
    );
    await db.upsertLifeActivity(
      activity({ actorId: 2, idempotencyKey: "job:1", plannedStartAt: 2 }),
    );

    expect(retry).toBe(first);
    expect(await db.getLifeActivity(first)).toMatchObject({
      title: "Read by the window",
    });
    expect(
      await db.listLifeActivities({ actorId: 1, status: "planned" }),
    ).toHaveLength(1);
  });

  test("allows only one executor to claim a planned activity", async () => {
    await db.upsertActorLifeState(state());
    const id = await db.upsertLifeActivity(activity());

    const [first, second] = await Promise.all([
      db.claimLifeActivity({ id, transitionedAt: 100 }),
      db.claimLifeActivity({ id, transitionedAt: 101 }),
    ]);

    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect((await db.getLifeActivity(id))?.status).toBe("running");
  });

  test("honors retry time and lease ownership when requeueing and completing", async () => {
    await db.upsertActorLifeState(state());
    const id = await db.upsertLifeActivity(activity({ nextAttemptAt: 200 }));

    expect(
      await db.claimLifeActivity({
        id,
        executionKey: "attempt:1",
        transitionedAt: 199,
      }),
    ).toBeNull();
    const running = await db.claimLifeActivity({
      id,
      executionKey: "attempt:1",
      transitionedAt: 200,
      leaseDurationMs: 100,
    });
    expect(running).toMatchObject({
      attemptCount: 1,
      lastAttemptAt: 200,
      leaseExpiresAt: 300,
    });
    expect(
      await db.requeueLifeActivity({
        id,
        executionKey: "other",
        retryAt: 400,
        transitionedAt: 250,
      }),
    ).toBeNull();
    expect(
      await db.completeLifeActivity({
        id,
        executionKey: "attempt:1",
        transitionedAt: 300,
      }),
    ).toBeNull();
    expect(
      await db.requeueLifeActivity({
        id,
        executionKey: "attempt:1",
        retryAt: 400,
        transitionedAt: 301,
        progress: "partly read",
      }),
    ).toMatchObject({ status: "planned", nextAttemptAt: 400 });
  });

  test("rejects stale owner completion and requeue after lease recovery and reclaim", async () => {
    const id = await db.upsertLifeActivity(activity());
    const a = await db.claimLifeActivity({
      id,
      executionKey: "A",
      transitionedAt: 100,
      leaseDurationMs: 10,
    });
    expect(a?.executionKey).toBe("A");
    await db.requeueLifeActivity({
      id,
      executionKey: "A",
      retryAt: 111,
      transitionedAt: 111,
    });
    const b = await db.claimLifeActivity({
      id,
      executionKey: "B",
      transitionedAt: 111,
      leaseDurationMs: 100,
    });
    expect(b?.executionKey).toBe("B");
    await expect(
      db.completeLifeActivity({ id, executionKey: "A", transitionedAt: 112 }),
    ).resolves.toBeNull();
    await expect(
      db.requeueLifeActivity({
        id,
        executionKey: "A",
        retryAt: 200,
        transitionedAt: 112,
      }),
    ).resolves.toBeNull();
    expect(
      await db.completeLifeActivity({
        id,
        executionKey: "B",
        transitionedAt: 113,
      }),
    ).toMatchObject({ status: "completed" });
  });

  test("clears current activity conditionally and claims effects once", async () => {
    await db.upsertActorLifeState(state({ currentActivityId: 999 }));
    const id = await db.upsertLifeActivity(
      activity({
        status: "running",
        executionKey: "attempt:1",
        leaseExpiresAt: 500,
      }),
    );

    expect(
      await db.completeLifeActivity({
        id,
        executionKey: "attempt:1",
        transitionedAt: 300,
        patch: { result: "done" },
      }),
    ).toMatchObject({ status: "completed" });
    expect((await db.getActorLifeState(1))?.currentActivityId).toBe(999);
    expect(await db.claimLifeActivityEffect(id, "interestAppliedAt", 301)).toBe(
      true,
    );
    expect(await db.claimLifeActivityEffect(id, "interestAppliedAt", 302)).toBe(
      false,
    );
  });

  test("applies interest and visit completion effects once by activity natural key", async () => {
    const interestId = await db.upsertActorInterest({
      actorId: 1,
      topic: "reading",
      affinity: 0.5,
      competence: 0.1,
      curiosity: 0.5,
      novelty: 0.5,
      fatigue: 0,
      status: "active",
      totalEngagements: 0,
      discoveries: [],
      relatedMemoryIds: [],
    });
    expect(await db.applyLifeActivityToInterest(interestId, 77, 100)).toBe(
      true,
    );
    expect(await db.applyLifeActivityToInterest(interestId, 77, 200)).toBe(
      false,
    );
    expect(await db.getActorInterest(interestId)).toMatchObject({
      totalEngagements: 1,
      appliedActivityIds: [77],
    });

    const placeId = await db.upsertWorldPlace(place({ status: "located" }));
    await db.upsertLifeActivity(
      activity({
        id: 77,
        actorId: 1,
        type: "explore",
        status: "completed",
        locationId: `world-place-${placeId}`,
      }),
    );
    expect(
      await db.applyExplorationVisit(placeId, 77, "visited", 100),
    ).toMatchObject({ visitCount: 1, visitedActivityIds: [77] });
    await mongo
      .getDb()
      .collection("world_places")
      .updateOne(
        { id: placeId },
        { $unset: { importance: "", detailLevel: "", details: "" } },
      );
    expect(
      await db.applyExplorationVisit(placeId, 77, "visited", 200),
    ).toMatchObject({
      visitCount: 1,
      lastVisitedAt: 100,
      importance: "ordinary",
      detailLevel: "basic",
      details: [],
    });
  });

  test("exploration visits fail closed against non-terminal, forged, and cross-actor activities", async () => {
    const placeId = await db.upsertWorldPlace(place({ status: "located" }));
    const attempts = [
      activity({
        id: 81,
        type: "explore",
        status: "planned",
        locationId: `world-place-${placeId}`,
      }),
      activity({
        id: 82,
        type: "explore",
        status: "running",
        locationId: `world-place-${placeId}`,
      }),
      activity({
        id: 83,
        type: "explore",
        status: "cancelled",
        locationId: `world-place-${placeId}`,
      }),
      activity({
        id: 84,
        type: "visit",
        status: "completed",
        locationId: `world-place-${placeId}`,
      }),
      activity({
        id: 85,
        actorId: 2,
        type: "explore",
        status: "completed",
        locationId: `world-place-${placeId}`,
      }),
      activity({
        id: 86,
        type: "explore",
        status: "completed",
        locationId: "world-place-999",
      }),
    ];
    for (const candidate of attempts) {
      await db.upsertLifeActivity(candidate);
      expect(
        await db.applyExplorationVisit(placeId, candidate.id!, "visited", 100),
      ).toBeNull();
    }
    expect(await db.getWorldPlace(placeId)).toMatchObject({
      status: "located",
      visitCount: 0,
    });
  });

  test("queries only incomplete completion projections beyond an applied first page", async () => {
    for (let id = 1; id <= 120; id += 1) {
      await db.upsertLifeActivity(
        activity({
          id,
          status: "completed",
          completedAt: id,
          ...(id <= 20 ? { effectsAppliedAt: id } : {}),
        }),
      );
    }

    const first = await db.listLifeActivitiesNeedingEffects(1, 20);
    expect(first.map((item) => item.id)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 21),
    );
    for (const item of first)
      await db.markLifeActivityEffectsApplied(item.id!, 1_000);
    expect((await db.listLifeActivitiesNeedingEffects(1, 20))[0]?.id).toBe(41);
  });

  test("atomically fences state projection by completedAt, activity id and version", async () => {
    await db.upsertActorLifeState(state());
    const newer = activity({
      id: 20,
      status: "completed",
      completedAt: 300,
      locationId: "new-place",
      moodAfter: { ...mood, valence: 0.9 },
      effectsVersion: 1,
    });
    const old = activity({
      id: 10,
      status: "completed",
      completedAt: 200,
      locationId: "old-place",
      moodAfter: { ...mood, valence: -0.9 },
      effectsVersion: 99,
    });
    expect(await db.applyLifeActivityState(newer, 400)).toBe(true);
    expect(await db.applyLifeActivityState(old, 401)).toBe(false);
    expect(await db.getActorLifeState(1)).toMatchObject({
      currentLocationId: "new-place",
      stateProjectionCompletedAt: 300,
      stateProjectionActivityId: 20,
      stateProjectionVersion: 1,
      mood: { valence: 0.9 },
    });

    expect(
      await db.applyLifeActivityState(
        { ...newer, locationId: "new-version-place", effectsVersion: 2 },
        402,
      ),
    ).toBe(true);
    expect(await db.getActorLifeState(1)).toMatchObject({
      currentLocationId: "new-version-place",
      stateProjectionVersion: 2,
    });
  });

  test("deletes all life-world data for only the requested actor", async () => {
    await db.upsertActorLifeState(state());
    await db.upsertActorLifeState(state({ actorId: 2 }));
    await db.upsertLifeActivity(activity({ idempotencyKey: "actor-1" }));
    await db.upsertLifeActivity(
      activity({ actorId: 2, idempotencyKey: "actor-2" }),
    );

    expect(await db.deleteActorLifeWorldData(1)).toBe(2);
    expect(await db.getActorLifeState(1)).toBeNull();
    expect(await db.getActorLifeState(2)).not.toBeNull();
    expect(await db.listLifeActivities({ actorId: 1 })).toHaveLength(0);
    expect(await db.listLifeActivities({ actorId: 2 })).toHaveLength(1);
  });

  test("atomically and idempotently transitions activities and life state", async () => {
    await db.upsertActorLifeState(state());
    const id = await db.upsertLifeActivity(activity());

    const running = await db.transitionLifeActivity({
      id,
      from: "planned",
      to: "running",
      transitionedAt: 100,
      patch: { moodBefore: mood },
    });
    const runningRetry = await db.transitionLifeActivity({
      id,
      from: "planned",
      to: "running",
      transitionedAt: 200,
    });
    expect(runningRetry).toEqual(running);
    expect(await db.getActorLifeState(1)).toMatchObject({
      currentActivityId: id,
    });

    const completed = await db.transitionLifeActivity({
      id,
      from: "running",
      to: "completed",
      transitionedAt: 300,
      patch: { result: "Finished a chapter", moodAfter: mood },
    });
    expect(completed).toMatchObject({
      status: "completed",
      startedAt: 100,
      completedAt: 300,
      result: "Finished a chapter",
    });
    expect(await db.getActorLifeState(1)).toMatchObject({
      recentCompletedActivityIds: [id],
    });
    await db.transitionLifeActivity({
      id,
      from: "running",
      to: "completed",
      transitionedAt: 400,
    });
    expect((await db.getActorLifeState(1))?.recentCompletedActivityIds).toEqual(
      [id],
    );
    expect((await db.getActorLifeState(1))?.currentActivityId).toBeUndefined();
    await expect(
      db.transitionLifeActivity({ id, from: "completed", to: "running" }),
    ).rejects.toThrow("Invalid life activity transition");
  });

  test("persists interests and web discoveries", async () => {
    const interestId = await db.upsertActorInterest({
      actorId: 1,
      topic: "watercolour",
      affinity: 0.7,
      competence: 0.2,
      curiosity: 0.8,
      novelty: 0.9,
      fatigue: 0.1,
      status: "active",
      currentGoal: "paint a flower",
      totalEngagements: 2,
      discoveries: [],
      relatedMemoryIds: [],
    });
    const sameInterestId = await db.upsertActorInterest({
      actorId: 1,
      topic: "watercolour",
      affinity: 0.8,
      competence: 0.3,
      curiosity: 0.7,
      novelty: 0.8,
      fatigue: 0.2,
      status: "active",
      totalEngagements: 3,
      discoveries: [],
      relatedMemoryIds: [],
    });
    expect(sameInterestId).toBe(interestId);

    const discoveryId = await db.upsertWebDiscovery({
      actorId: 1,
      sourceUrl: "https://example.test/painting",
      title: "Painting guide",
      fetchedAt: 500,
      excerpt: "Use clean water.",
      reliability: "medium",
      actorReflection: "I should try this.",
      relatedInterestIds: [interestId],
    });
    expect(await db.getWebDiscovery(discoveryId)).toMatchObject({
      sourceUrl: "https://example.test/painting",
      actorReflection: "I should try this.",
    });
    expect(
      await db.listWebDiscoveries({
        actorId: 1,
        relatedInterestId: interestId,
      }),
    ).toHaveLength(1);
  });

  test("deduplicates and atomically consumes share candidates", async () => {
    const id = await db.upsertShareCandidate({
      actorId: 1,
      experienceId: "activity:1",
      salience: 0.8,
      emotionalIntensity: 0.5,
      userRelevance: 0.9,
      novelty: 0.7,
      urgency: 0.4,
      expiresAt: 1_000,
      status: "pending",
    });
    const duplicate = await db.upsertShareCandidate({
      actorId: 1,
      experienceId: "activity:1",
      salience: 0.8,
      emotionalIntensity: 0.5,
      userRelevance: 0.9,
      novelty: 0.7,
      urgency: 0.4,
      expiresAt: 1_000,
      status: "pending",
    });
    expect(duplicate).toBe(id);
    expect(
      await db.listShareCandidates({ status: "pending", unexpiredAt: 999 }),
    ).toHaveLength(1);

    const shared = await db.transitionShareCandidate(
      id,
      "pending",
      "shared",
      700,
    );
    const retry = await db.transitionShareCandidate(
      id,
      "pending",
      "shared",
      800,
    );
    expect(shared).toMatchObject({ status: "shared", sharedAt: 700 });
    expect(retry).toEqual(shared);
  });

  test("deduplicates actor-owned places and filters their lifecycle", async () => {
    const [first, duplicate] = await Promise.all([
      db.upsertWorldPlace(place()),
      db.upsertWorldPlace(place({ name: "The Riverside Cafe" })),
    ]);

    expect(duplicate).toBe(first);
    expect(await db.listWorldPlaces({ actorId: 1, tag: "coffee" })).toEqual([
      expect.objectContaining({ id: first, placeKey: "riverside-cafe" }),
    ]);
    await db.upsertWorldPlace(place({ actorId: 2 }));
    expect(
      await db.listWorldPlaces({ actorId: 1, status: "rumored" }),
    ).toHaveLength(1);
  });

  test("atomically advances place lifecycle and counts visits once", async () => {
    const id = await db.upsertWorldPlace(place());
    expect(
      await db.transitionWorldPlace({
        id,
        from: "rumored",
        to: "located",
        transitionedAt: 300,
      }),
    ).toMatchObject({ status: "located", firstLocatedAt: 300 });

    const [winner, retry] = await Promise.all([
      db.transitionWorldPlace({
        id,
        from: "located",
        to: "visited",
        transitionedAt: 400,
      }),
      db.transitionWorldPlace({
        id,
        from: "located",
        to: "visited",
        transitionedAt: 401,
      }),
    ]);
    expect(winner?.status).toBe("visited");
    expect(retry?.status).toBe("visited");
    expect(await db.getWorldPlace(id)).toMatchObject({
      visitCount: 1,
      lastVisitedAt: expect.any(Number),
    });
    await expect(
      db.transitionWorldPlace({ id, from: "visited", to: "rumored" }),
    ).rejects.toThrow("Invalid world place transition");
  });

  test("persists, deduplicates, transitions and deletes place connections", async () => {
    const from = await db.upsertWorldPlace(place({ placeKey: "home" }));
    const to = await db.upsertWorldPlace(place({ placeKey: "cafe" }));
    const first = await db.upsertWorldPlaceConnection(connection(from, to));
    const duplicate = await db.upsertWorldPlaceConnection(
      connection(from, to, { description: "along the river" }),
    );
    expect(duplicate).toBe(first);
    expect(
      await db.listWorldPlaceConnections({ actorId: 1, placeId: from }),
    ).toHaveLength(1);

    const traversed = await db.transitionWorldPlaceConnection({
      id: first,
      from: "known",
      to: "traversed",
      transitionedAt: 500,
    });
    const retry = await db.transitionWorldPlaceConnection({
      id: first,
      from: "known",
      to: "traversed",
      transitionedAt: 600,
    });
    expect(traversed).toMatchObject({
      status: "traversed",
      traversalCount: 1,
      lastTraversedAt: 500,
    });
    expect(retry).toEqual(traversed);
    expect(await db.deleteWorldPlaceConnection(first)).toBe(true);
    expect(await db.deleteWorldPlaceConnection(first)).toBe(false);
  });

  test("deduplicates sourced place discoveries and includes all new collections in cleanup", async () => {
    const placeId = await db.upsertWorldPlace(place());
    const entity = {
      actorId: 1,
      worldId: "ema-home",
      placeId,
      discoveryKey: "message:1:cafe",
      summary: "A friend mentioned the cafe.",
      provenance: {
        source: "conversation" as const,
        sourceId: "message:1",
        observedAt: 700,
      },
      relatedMemoryIds: [9],
    };
    const first = await db.upsertPlaceDiscovery(entity);
    const duplicate = await db.upsertPlaceDiscovery({
      ...entity,
      summary: "duplicate ingestion must not overwrite",
    });
    expect(duplicate).toBe(first);
    expect(
      await db.listPlaceDiscoveries({
        actorId: 1,
        placeId,
        source: "conversation",
        observedAfter: 699,
      }),
    ).toEqual([
      expect.objectContaining({
        id: first,
        summary: "A friend mentioned the cafe.",
      }),
    ]);

    const otherPlace = await db.upsertWorldPlace(
      place({ actorId: 2, placeKey: "other" }),
    );
    await db.upsertPlaceDiscovery({
      ...entity,
      actorId: 2,
      placeId: otherPlace,
    });
    expect(await db.deleteActorLifeWorldData(1)).toBe(2);
    expect(await db.getWorldPlace(placeId)).toBeNull();
    expect(await db.getPlaceDiscovery(first)).toBeNull();
    expect(await db.getWorldPlace(otherPlace)).not.toBeNull();
  });
});

describe("MongoLifeWorldDB home/detail compatibility", () => {
  let mongo: Mongo;
  let db: MongoLifeWorldDB;
  beforeEach(async () => {
    mongo = await createMongo("", "test-detail", "memory");
    await mongo.connect();
    db = new MongoLifeWorldDB(mongo);
    await db.createIndices();
  }, 60_000);
  afterEach(async () => {
    await mongo.close();
  });

  const wardrobe = () => ({
    actorId: 1,
    worldId: "ema-default",
    objectKey: "bedroom-wardrobe",
    locationId: "home-bedroom",
    name: "衣柜",
    kind: "wardrobe",
    description: "双门衣柜",
    container: true,
    interaction: {
      position: "closed" as const,
      contentsKnowledge: "unknown" as const,
    },
  });

  test("reseed preserves observed interaction and user-customized state", async () => {
    const first = await db.upsertHomeObject(wardrobe());
    await mongo
      .getDb()
      .collection("home_objects")
      .updateOne(
        { id: first },
        {
          $set: {
            name: "我的衣柜",
            description: "用户改过的描述",
            interaction: {
              position: "open",
              contentsKnowledge: "observed",
              observedContents: ["蓝围巾"],
              observedAt: 123,
            },
            userState: { color: "walnut" },
          },
        },
      );

    expect(await db.upsertHomeObject(wardrobe())).toBe(first);
    expect(
      await db.listHomeObjects({ actorId: 1, locationId: "home-bedroom" }),
    ).toEqual([
      expect.objectContaining({
        id: first,
        name: "我的衣柜",
        description: "用户改过的描述",
        interaction: {
          position: "open",
          contentsKnowledge: "observed",
          observedContents: ["蓝围巾"],
          observedAt: 123,
        },
        userState: { color: "walnut" },
      }),
    ]);
  });

  test("concurrent furniture seeds insert once without overwriting state", async () => {
    const ids = await Promise.all(
      Array.from({ length: 12 }, () =>
        db.upsertHomeObject(structuredClone(wardrobe())),
      ),
    );
    expect(new Set(ids).size).toBe(1);
    expect(await db.listHomeObjects({ actorId: 1 })).toHaveLength(1);
  });

  test("safely reads legacy places", async () => {
    const id = await db.upsertWorldPlace(
      place({ placeKey: "legacy", visitCount: 0 }),
    );
    await mongo
      .getDb()
      .collection("world_places")
      .updateOne(
        { id },
        { $unset: { importance: "", detailLevel: "", details: "" } },
      );
    expect(await db.getWorldPlace(id)).toMatchObject({
      importance: "ordinary",
      detailLevel: "outline",
      details: [],
    });
  });
});

describe("MongoLifeWorldDB scoped home actions", () => {
  let mongo: Mongo;
  let db: MongoLifeWorldDB;
  beforeEach(async () => {
    mongo = await createMongo("", "test-home-actions", "memory");
    await mongo.connect();
    db = new MongoLifeWorldDB(mongo);
    await db.createIndices();
    for (const actorId of [1, 2]) {
      await db.upsertActorLifeState({
        actorId,
        worldId: "ema-default",
        timezone: "Asia/Shanghai",
        homeLocationId: "home-bedroom",
        currentLocationId: "home-bedroom",
        mood: {
          valence: 0,
          arousal: 0,
          socialEnergy: 0,
          curiosity: 0,
          stress: 0,
          causes: [],
          updatedAt: 1,
        },
        recentCompletedActivityIds: [],
      });
      await db.upsertHomeObject({
        actorId,
        worldId: "ema-default",
        objectKey: "bedroom-wardrobe",
        locationId: "home-bedroom",
        name: "衣柜",
        kind: "wardrobe",
        description: "双门衣柜",
        container: true,
        interaction: { position: "closed", contentsKnowledge: "unknown" },
      });
    }
  }, 60_000);
  afterEach(async () => mongo.close());

  test("persists move idempotently and actor/world scoped", async () => {
    await Promise.all(
      Array.from({ length: 8 }, () =>
        db.moveActorHomeLocation({
          actorId: 1,
          worldId: "ema-default",
          locationId: "home-kitchen",
          movedAt: 100,
        }),
      ),
    );
    expect(await db.getActorLifeState(1)).toMatchObject({
      currentLocationId: "home-kitchen",
      homeNavigationAt: 100,
    });
    expect(await db.getActorLifeState(2)).toMatchObject({
      currentLocationId: "home-bedroom",
    });
    expect(
      await db.moveActorHomeLocation({
        actorId: 1,
        worldId: "forged",
        locationId: "home-balcony",
        movedAt: 101,
      }),
    ).toBeNull();
  });

  test("inspection is room/object/actor scoped and keeps contents unknown", async () => {
    const observed = await db.observeHomeObject({
      actorId: 1,
      worldId: "ema-default",
      locationId: "home-bedroom",
      objectKey: "bedroom-wardrobe",
      open: true,
      observedAt: 100,
    });
    expect(observed).toMatchObject({
      actorId: 1,
      interaction: {
        position: "open",
        contentsKnowledge: "unknown",
        observedAt: 100,
      },
    });
    expect(observed?.interaction.observedContents).toBeUndefined();
    expect(
      await db.observeHomeObject({
        actorId: 1,
        worldId: "ema-default",
        locationId: "home-kitchen",
        objectKey: "bedroom-wardrobe",
        observedAt: 101,
      }),
    ).toBeNull();
    expect((await db.listHomeObjects({ actorId: 2 }))[0]).toMatchObject({
      interaction: { position: "closed", contentsKnowledge: "unknown" },
    });
  });

  test("uses one monotonic location fence for move/activity ties", async () => {
    await db.moveActorHomeLocation({
      actorId: 1,
      worldId: "ema-default",
      locationId: "home-kitchen",
      movedAt: 300,
    });
    expect(
      await db.applyLifeActivityState(
        activity({
          id: 41,
          actorId: 1,
          locationId: "home-balcony",
          status: "completed",
          completedAt: 299,
        }),
        301,
      ),
    ).toBe(true);
    expect(await db.getActorLifeState(1)).toMatchObject({
      currentLocationId: "home-kitchen",
      locationFenceAt: 300,
      locationFenceOrder: "move:home-kitchen",
    });

    // At equal time, the stable order (move > activity) is independent of race order.
    await db.applyLifeActivityState(
      activity({
        id: 42,
        actorId: 1,
        locationId: "home-balcony",
        status: "completed",
        completedAt: 300,
      }),
      302,
    );
    expect((await db.getActorLifeState(1))?.currentLocationId).toBe(
      "home-kitchen",
    );
    expect(
      await db.moveActorHomeLocation({
        actorId: 1,
        worldId: "ema-default",
        locationId: "home-living-room",
        movedAt: 298,
      }),
    ).toBeNull();
  });

  test("does not claim state marker while inspection lock blocks projection", async () => {
    const completed = activity({
      id: 43,
      actorId: 1,
      locationId: "home-balcony",
      status: "completed",
      completedAt: 600,
    });
    await db.upsertLifeActivity(completed);
    await mongo
      .getDb()
      .collection("actor_life_states")
      .updateOne(
        { actorId: 1 },
        {
          $set: {
            homeInspectionToken: "inspect:test-held",
            homeInspectionUntil: Date.now() + 30_000,
          },
        },
      );

    const blocked = await db.applyLifeActivityState(completed, 601);
    if (blocked) await db.claimLifeActivityEffect(43, "stateAppliedAt", 601);
    expect(blocked).toBe(false);
    expect(
      (await db.getLifeActivity(43))?.effects?.stateAppliedAt,
    ).toBeUndefined();
    expect((await db.getActorLifeState(1))?.currentLocationId).toBe(
      "home-bedroom",
    );

    await mongo
      .getDb()
      .collection("actor_life_states")
      .updateOne(
        { actorId: 1, homeInspectionToken: "inspect:test-held" },
        { $unset: { homeInspectionToken: "", homeInspectionUntil: "" } },
      );
    const recovered = await db.applyLifeActivityState(completed, 602);
    if (recovered) await db.claimLifeActivityEffect(43, "stateAppliedAt", 602);

    expect(recovered).toBe(true);
    expect(await db.getActorLifeState(1)).toMatchObject({
      currentLocationId: "home-balcony",
      stateProjectionActivityId: 43,
    });
    expect((await db.getLifeActivity(43))?.effects?.stateAppliedAt).toBe(602);
  });

  test("rejects inspection when a concurrent move changed its location fence", async () => {
    const before = await db.getActorLifeState(1);
    await db.moveActorHomeLocation({
      actorId: 1,
      worldId: "ema-default",
      locationId: "home-kitchen",
      movedAt: 500,
    });
    expect(
      await db.observeHomeObject({
        actorId: 1,
        worldId: "ema-default",
        locationId: "home-bedroom",
        objectKey: "bedroom-wardrobe",
        observedAt: 501,
        expectedLocationFenceAt: before?.locationFenceAt,
        expectedLocationFenceOrder: before?.locationFenceOrder,
      }),
    ).toBeNull();
    expect((await db.listHomeObjects({ actorId: 1 }))[0]).toMatchObject({
      interaction: { position: "closed", contentsKnowledge: "unknown" },
    });
  });
});

describe("LifeActivity authority and attempt audit", () => {
  let mongo: Mongo;
  let db: MongoLifeWorldDB;
  beforeEach(async () => {
    mongo = await createMongo("", "test", "memory");
    await mongo.connect();
    db = new MongoLifeWorldDB(mongo);
    await db.createIndices();
  }, 60_000);
  afterEach(async () => mongo.close());

  test("fences stale generations and keeps distinct attempt tokens with audit", async () => {
    const id = await db.upsertLifeActivity(activity({ activityGeneration: 2 }));
    await expect(
      db.claimLifeActivity({
        id,
        expectedGeneration: 1,
        executionKey: "old",
        transitionedAt: 100,
      }),
    ).resolves.toBeNull();
    const running = await db.claimLifeActivity({
      id,
      expectedGeneration: 2,
      executionKey: "attempt:a",
      transitionedAt: 101,
      leaseDurationMs: 10,
    });
    expect(running).toMatchObject({
      activityGeneration: 2,
      currentAttemptToken: "attempt:a",
      attemptCount: 1,
    });
    expect(running?.attempts?.[0]).toMatchObject({
      token: "attempt:a",
      generation: 2,
      attemptNumber: 1,
      outcome: "running",
    });
    await db.requeueLifeActivity({
      id,
      executionKey: "attempt:a",
      retryAt: 112,
      transitionedAt: 112,
      progress: "half",
      blockReason: "partial_progress",
    });
    const second = await db.claimLifeActivity({
      id,
      expectedGeneration: 2,
      executionKey: "attempt:b",
      transitionedAt: 112,
    });
    expect(second?.attempts).toMatchObject([
      { token: "attempt:a", outcome: "retry_scheduled", progress: "half" },
      { token: "attempt:b", outcome: "running", attemptNumber: 2 },
    ]);
  });

  test("queries current exactly and projection cannot revive terminal authority", async () => {
    const old = await db.upsertLifeActivity(activity({ plannedStartAt: 1 }));
    const current = await db.upsertLifeActivity(
      activity({ plannedStartAt: 2 }),
    );
    await db.claimLifeActivity({
      id: current,
      expectedGeneration: 1,
      executionKey: "attempt",
      transitionedAt: 10,
    });
    expect((await db.getCurrentLifeActivity(1))?.id).toBe(current);
    await db.completeLifeActivity({
      id: current,
      executionKey: "attempt",
      transitionedAt: 11,
    });
    await expect(
      db.markLifeActivityProjection({
        id: current,
        generation: 1,
        status: "scheduled",
        observedAt: 12,
      }),
    ).resolves.toBeNull();
    expect((await db.getLifeActivity(current))?.status).toBe("completed");
    expect((await db.getLifeActivity(old))?.status).toBe("planned");
  });
});
