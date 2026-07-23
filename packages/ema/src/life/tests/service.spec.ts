import { describe, expect, test, vi } from "vitest";
import { LifeService } from "../service";

function fixture(characterRevision?: any) {
  const states = new Map<number, any>();
  const interests = new Map<number, any>();
  const activities = new Map<number, any>();
  const shares = new Map<number, any>();
  let next = 1;
  const db = {
    getActorLifeState: vi.fn(
      async (actorId: number) => states.get(actorId) ?? null,
    ),
    upsertActorLifeState: vi.fn(async (entity: any) => {
      entity.id ??= next++;
      states.set(entity.actorId, structuredClone(entity));
      return entity.id;
    }),
    listActorInterests: vi.fn(async ({ actorId }: any) =>
      [...interests.values()].filter((x) => x.actorId === actorId),
    ),
    upsertActorInterest: vi.fn(async (entity: any) => {
      entity.id ??= next++;
      interests.set(entity.id, structuredClone(entity));
      return entity.id;
    }),
    getActorInterest: vi.fn(async (id: number) => interests.get(id) ?? null),
    listLifeActivities: vi.fn(async ({ actorId }: any) =>
      [...activities.values()].filter((x) => x.actorId === actorId),
    ),
    upsertLifeActivity: vi.fn(async (entity: any) => {
      const found = [...activities.values()].find(
        (x) =>
          x.actorId === entity.actorId &&
          x.idempotencyKey === entity.idempotencyKey,
      );
      if (found) return found.id;
      entity.id ??= next++;
      activities.set(entity.id, structuredClone(entity));
      return entity.id;
    }),
    getLifeActivity: vi.fn(async (id: number) => activities.get(id) ?? null),
    transitionLifeActivity: vi.fn(
      async ({ id, from, to, patch, transitionedAt }: any) => {
        const item = activities.get(id);
        if (!item) return null;
        if (item.status === to) return item;
        if (item.status !== from) return null;
        Object.assign(item, patch, {
          status: to,
          ...(to === "running" ? { startedAt: transitionedAt } : {}),
          ...(to === "completed" ? { completedAt: transitionedAt } : {}),
        });
        return structuredClone(item);
      },
    ),
    claimLifeActivity: vi.fn(async ({ id, patch, transitionedAt }: any) => {
      const item = activities.get(id);
      if (!item || item.status !== "planned") return null;
      Object.assign(item, patch, {
        status: "running",
        startedAt: transitionedAt,
      });
      return structuredClone(item);
    }),
    listWorldPlaces: vi.fn(async () => []),
    listPlaceDiscoveries: vi.fn(async () => []),
    listShareCandidates: vi.fn(async ({ actorId }: any) =>
      [...shares.values()].filter((x) => x.actorId === actorId),
    ),
    upsertShareCandidate: vi.fn(async (entity: any) => {
      entity.id ??= next++;
      shares.set(entity.id, structuredClone(entity));
      return entity.id;
    }),
    upsertWebDiscovery: vi.fn(async (entity: any) => {
      entity.id ??= next++;
      return entity.id;
    }),
  };
  const server: any = { dbService: { lifeWorldDB: db } };
  if (characterRevision) {
    server.characterService = {
      getEffectiveBlueprint: vi.fn(async () => characterRevision),
    };
  }
  return {
    service: new LifeService(server as never),
    db,
    states,
    interests,
    activities,
    shares,
  };
}

describe("LifeService", () => {
  test("initializes durable state and three gradual interests", async () => {
    const { service, interests } = fixture();
    const state = await service.ensureActor(1, Date.UTC(2026, 6, 23));
    expect(state.currentLocationId).toBe("home-bedroom");
    expect([...interests.values()].map((x) => x.topic)).toEqual([
      "阅读",
      "绘画",
      "烘焙",
    ]);
  });

  test("initializes blueprint interest seeds without overwriting existing interests", async () => {
    const { service, interests } = fixture({
      blueprint: {
        lifeSeed: {
          interests: [
            {
              topic: "摄影",
              source: "explicit",
              affinity: 0.7,
              competence: 0.1,
              curiosity: 0.8,
              currentGoal: "练习构图",
              confidence: 0.95,
            },
          ],
        },
      },
    });

    await service.ensureActor(1, 100);
    const seeded = [...interests.values()][0];
    expect([...interests.values()].map((item) => item.topic)).toEqual(["摄影"]);
    expect(seeded.discoveries[0].summary).toContain("explicit");

    seeded.competence = 0.6;
    interests.set(seeded.id, structuredClone(seeded));
    await service.ensureActor(1, 200);

    expect(interests).toHaveLength(1);
    expect(interests.get(seeded.id).competence).toBe(0.6);
  });

  test("planning is idempotent for the same local day", async () => {
    const { service, activities } = fixture();
    const at = Date.UTC(2026, 6, 23, 0);
    await service.planDailyActivities(1, at);
    const first = activities.size;
    await service.planDailyActivities(1, at);
    expect(activities.size).toBe(first);
    expect(first).toBeGreaterThanOrEqual(3);
    expect(first).toBeLessThanOrEqual(6);
  });

  test("conversation content only increases curiosity", async () => {
    const { service } = fixture();
    const first = structuredClone(
      await service.recordConversationCuriosity(1, "天文", 100),
    );
    const second = await service.recordConversationCuriosity(1, "天文", 200);
    expect(second.curiosity).toBeGreaterThan(first.curiosity);
    expect(second.competence).toBe(0);
    expect(second.affinity).toBe(0.2);
  });

  test("completed interest activity evolves mood, interest and share queue once", async () => {
    const { service, activities, interests, shares } = fixture();
    await service.ensureActor(1, 100);
    const interest = structuredClone([...interests.values()][0]);
    activities.set(50, {
      id: 50,
      actorId: 1,
      type: "read",
      title: "阅读时间",
      locationId: "home-living-room",
      status: "planned",
      plannedAt: 100,
      plannedStartAt: 200,
      motivation: "读",
      relatedInterestIds: [interest.id],
      relatedMemoryIds: [],
      experienceSource: "activity",
    });
    expect((await service.beginActivity(1, 50, 200))?.status).toBe("running");
    expect(
      (await service.completeActivity(1, 50, "读完一篇短文", 300))?.status,
    ).toBe("completed");
    expect(interests.get(interest.id).competence).toBeGreaterThan(
      interest.competence,
    );
    expect(shares.size).toBe(1);
    await service.completeActivity(1, 50, "重复", 400);
    expect(shares.size).toBe(1);
  });
});
