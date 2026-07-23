import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  createMongo,
  MongoLifeWorldDB,
  type ActorLifeStateEntity,
  type LifeActivityEntity,
  type Mongo,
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
});
