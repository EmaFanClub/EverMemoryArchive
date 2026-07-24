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
    expect(
      await db.applyExplorationVisit(placeId, 77, "visited", 100),
    ).toMatchObject({ visitCount: 1, visitedActivityIds: [77] });
    expect(
      await db.applyExplorationVisit(placeId, 77, "visited", 200),
    ).toMatchObject({ visitCount: 1, lastVisitedAt: 100 });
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
