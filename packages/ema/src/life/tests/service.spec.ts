import { describe, expect, test, vi } from "vitest";
import { LifeService, type LifeEffectFaultPoint } from "../service";

function fixture(characterRevision?: any) {
  const states = new Map<number, any>();
  const interests = new Map<number, any>();
  const activities = new Map<number, any>();
  const shares = new Map<number, any>();
  const visits = new Map<number, { activityId: number; visitCount: number }>();
  const memories = new Map<number, { sourceId: number; memory: string }>();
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
    listLifeActivities: vi.fn(async (req: any) => {
      let result = [...activities.values()].filter(
        (x) =>
          (req.actorId === undefined || x.actorId === req.actorId) &&
          (req.status === undefined || x.status === req.status) &&
          (req.effectsApplied === undefined ||
            (x.effectsAppliedAt !== undefined) === req.effectsApplied),
      );
      result.sort((a, b) =>
        req.status === "completed"
          ? (a.completedAt ?? 0) - (b.completedAt ?? 0) || a.id - b.id
          : (a.plannedStartAt ?? 0) - (b.plannedStartAt ?? 0) || a.id - b.id,
      );
      if (req.sort === "desc") result.reverse();
      if (req.completedAfter) {
        result = result.filter(
          (item) =>
            (item.completedAt ?? 0) > req.completedAfter.completedAt ||
            ((item.completedAt ?? 0) === req.completedAfter.completedAt &&
              item.id > req.completedAfter.id),
        );
      }
      return result
        .slice(0, req.limit ?? result.length)
        .map((item) => structuredClone(item));
    }),
    listLifeActivitiesNeedingEffects: vi.fn(
      async (actorId: number, limit: number) =>
        [...activities.values()]
          .filter(
            (x) =>
              x.actorId === actorId &&
              x.status === "completed" &&
              x.effectsAppliedAt === undefined,
          )
          .sort(
            (a, b) =>
              (a.completedAt ?? 0) - (b.completedAt ?? 0) || a.id - b.id,
          )
          .slice(0, limit)
          .map((item) => structuredClone(item)),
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
    claimLifeActivity: vi.fn(
      async ({ id, patch, transitionedAt, executionKey }: any) => {
        const item = activities.get(id);
        if (!item || item.status !== "planned") return null;
        Object.assign(item, patch, {
          status: "running",
          executionKey,
          leaseExpiresAt: transitionedAt + 300_000,
          startedAt: transitionedAt,
          lastAttemptAt: transitionedAt,
          attemptCount: (item.attemptCount ?? 0) + 1,
        });
        return structuredClone(item);
      },
    ),
    requeueLifeActivity: vi.fn(
      async ({ id, executionKey, retryAt, transitionedAt, ...patch }: any) => {
        const item = activities.get(id);
        if (
          !item ||
          item.status !== "running" ||
          item.executionKey !== executionKey
        )
          return null;
        Object.assign(item, patch, {
          status: "planned",
          nextAttemptAt: retryAt,
          updatedAt: transitionedAt,
        });
        delete item.executionKey;
        delete item.leaseExpiresAt;
        return structuredClone(item);
      },
    ),
    completeLifeActivity: vi.fn(
      async ({ id, executionKey, patch, transitionedAt }: any) => {
        const item = activities.get(id);
        if (item?.status === "completed" && item.executionKey === executionKey)
          return structuredClone(item);
        if (
          !item ||
          item.status !== "running" ||
          item.executionKey !== executionKey
        )
          return null;
        Object.assign(item, patch, {
          status: "completed",
          completedAt: transitionedAt,
        });
        delete item.leaseExpiresAt;
        return structuredClone(item);
      },
    ),
    claimLifeActivityEffect: vi.fn(
      async (id: number, effect: string, appliedAt: number) => {
        const item = activities.get(id);
        item.effects ??= {};
        if (item.effects[effect] !== undefined) return false;
        item.effects[effect] = appliedAt;
        return true;
      },
    ),
    applyLifeActivityState: vi.fn(async (activity: any, at: number) => {
      const state = states.get(activity.actorId);
      if (!state) return false;
      const incoming = [
        activity.completedAt ?? 0,
        activity.id,
        activity.effectsVersion ?? 1,
      ];
      const persisted = [
        state.stateProjectionCompletedAt ?? -1,
        state.stateProjectionActivityId ?? -1,
        state.stateProjectionVersion ?? -1,
      ];
      const newer =
        incoming[0] > persisted[0] ||
        (incoming[0] === persisted[0] && incoming[1] > persisted[1]) ||
        (incoming[0] === persisted[0] &&
          incoming[1] === persisted[1] &&
          incoming[2] > persisted[2]);
      if (!newer) {
        return (
          incoming[0] === persisted[0] &&
          incoming[1] === persisted[1] &&
          incoming[2] === persisted[2]
        );
      }
      Object.assign(state, {
        currentLocationId: activity.locationId,
        mood: activity.moodAfter ?? state.mood,
        stateProjectionCompletedAt: incoming[0],
        stateProjectionActivityId: incoming[1],
        stateProjectionVersion: incoming[2],
        updatedAt: at,
      });
      state.recentCompletedActivityIds = [
        ...state.recentCompletedActivityIds.filter(
          (id: number) => id !== activity.id,
        ),
        activity.id,
      ].slice(-10);
      return true;
    }),
    applyLifeActivityToInterest: vi.fn(
      async (id: number, activityId: number, at: number) => {
        const interest = interests.get(id);
        if (!interest) return false;
        interest.appliedActivityIds ??= [];
        if (interest.appliedActivityIds.includes(activityId)) return false;
        interest.appliedActivityIds.push(activityId);
        interest.totalEngagements += 1;
        interest.competence += 0.025;
        interest.curiosity -= 0.03;
        interest.novelty -= 0.04;
        interest.fatigue += 0.12;
        interest.affinity += 0.005;
        interest.lastEngagedAt = at;
        return true;
      },
    ),
    markLifeActivityEffectsApplied: vi.fn(
      async (id: number, appliedAt: number) => {
        const item = activities.get(id);
        if (!item || item.status !== "completed") return false;
        item.effectsAppliedAt = appliedAt;
        return true;
      },
    ),
    listWorldPlaces: vi.fn(async () => []),
    listPlaceDiscoveries: vi.fn(async () => []),
    listShareCandidates: vi.fn(async ({ actorId }: any) =>
      [...shares.values()].filter((x) => x.actorId === actorId),
    ),
    upsertShareCandidate: vi.fn(async (entity: any) => {
      const existing = [...shares.values()].find(
        (item) =>
          item.actorId === entity.actorId &&
          item.experienceId === entity.experienceId,
      );
      if (existing) return existing.id;
      entity.id ??= next++;
      shares.set(entity.id, structuredClone(entity));
      return entity.id;
    }),
    upsertWebDiscovery: vi.fn(async (entity: any) => {
      entity.id ??= next++;
      return entity.id;
    }),
  };
  const server: any = {
    dbService: { lifeWorldDB: db },
    memoryManager: {
      upsertLifeActivityMemory: vi.fn(async (activity: any) => {
        if (activity.id === undefined || !activity.result?.trim()) return;
        memories.set(activity.id, {
          sourceId: activity.id,
          memory: `${activity.title}：${activity.result.trim()}`,
        });
      }),
    },
    worldExpansionService: {
      recordVisit: vi.fn(async (activity: any) => {
        if (activity.id === undefined || activity.type !== "explore")
          return null;
        if (!visits.has(activity.id))
          visits.set(activity.id, { activityId: activity.id, visitCount: 1 });
        return visits.get(activity.id);
      }),
    },
  };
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
    visits,
    memories,
    server,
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

  test("begins exploration of an anchored dynamic place from the bedroom", async () => {
    const { service, activities, server } = fixture();
    await service.ensureActor(1, 100);
    server.worldExpansionService = {
      resolveLocation: vi.fn(async () => ({
        id: "world-place-1",
        worldId: "ema-default",
        name: "不打烊的灯塔广场",
        description: "",
        tags: [],
        availableActivityTypes: ["explore", "探索", "散步", "观察"],
        weatherExposure: "mixed",
        reachableLocationIds: ["world-place-1", "nearby-street"],
        private: false,
      })),
    };
    activities.set(49, {
      id: 49,
      actorId: 1,
      type: "explore",
      title: "探索不打烊的灯塔广场",
      locationId: "world-place-1",
      status: "planned",
      plannedAt: 100,
      plannedStartAt: 200,
      motivation: "亲自确认",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
    });

    const activity = await service.beginActivity(1, 49, 200);

    expect(activity).toMatchObject({ status: "running" });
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

  test("requeues partial progress and reclaims only with a new lease", async () => {
    const { service, activities } = fixture();
    await service.ensureActor(1, 100);
    activities.set(51, {
      id: 51,
      actorId: 1,
      type: "read",
      title: "阅读时间",
      locationId: "home-living-room",
      status: "planned",
      plannedAt: 100,
      plannedStartAt: 200,
      motivation: "读",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
    });

    const running = await service.beginActivity(1, 51, 200);
    const requeued = await service.requeueActivity(
      1,
      51,
      { retryAt: 500, progress: "读了一部分", blockReason: "需要更多正文" },
      300,
    );

    expect(running).toMatchObject({
      attemptCount: 1,
      executionKey: expect.stringMatching(/^life-activity:51:attempt:/),
    });
    expect(requeued).toMatchObject({
      status: "planned",
      nextAttemptAt: 500,
      progress: "读了一部分",
    });
  });

  test("reconciles missing completion effects without duplicating applied effects", async () => {
    const { service, activities, interests, shares, db } = fixture();
    await service.ensureActor(1, 100);
    const interest = structuredClone([...interests.values()][0]);
    activities.set(52, {
      id: 52,
      actorId: 1,
      type: "read",
      title: "阅读时间",
      locationId: "home-living-room",
      status: "completed",
      plannedAt: 100,
      plannedStartAt: 200,
      completedAt: 300,
      motivation: "读",
      relatedInterestIds: [interest.id],
      relatedMemoryIds: [],
      experienceSource: "activity",
      effects: { stateAppliedAt: 300 },
    });

    await service.reconcileActorLifeActivities(1, 400);
    await service.reconcileActorLifeActivities(1, 500);

    expect(interests.get(interest.id).totalEngagements).toBe(
      interest.totalEngagements + 1,
    );
    expect(shares).toHaveLength(1);
    expect(db.claimLifeActivityEffect).toHaveBeenCalled();
  });
  test("direct recovery query reaches item 21 and drains a 1000-item backlog in bounded calls", async () => {
    const { service, activities, db } = fixture();
    await service.ensureActor(1, 100);
    for (let id = 1; id <= 1_020; id += 1) {
      activities.set(id, {
        id,
        actorId: 1,
        type: "rest",
        title: `activity ${id}`,
        locationId: "home-bedroom",
        status: "completed",
        plannedAt: id,
        plannedStartAt: id,
        completedAt: id,
        motivation: "test",
        relatedInterestIds: [],
        relatedMemoryIds: [],
        experienceSource: "activity",
        ...(id <= 20 ? { effectsAppliedAt: id } : {}),
      });
    }

    const first = await service.reconcileActorLifeActivities(1, 1_000);
    expect(first.effectsReconciled).toBe(20);
    expect(activities.get(21).effectsAppliedAt).toBe(1_000);
    expect(activities.get(41).effectsAppliedAt).toBeUndefined();
    for (let call = 1; call < 50; call += 1)
      await service.reconcileActorLifeActivities(1, 1_000 + call);

    expect(activities.get(1_020).effectsAppliedAt).toBe(1_049);
    expect(db.listLifeActivitiesNeedingEffects).toHaveBeenCalledTimes(50);
    expect(db.listLifeActivitiesNeedingEffects).toHaveBeenCalledWith(1, 20);
  });

  test.each([21, 100])(
    "legacy adapter cursor reaches missing effect at row %i while ignoring filters",
    async (targetId) => {
      const fx = fixture();
      await fx.service.ensureActor(1, 100);
      delete (fx.db as any).listLifeActivitiesNeedingEffects;
      // Simulate an old adapter that ignores the newer effectsApplied filter;
      // the stable completedAt/id cursor remains supported.
      fx.db.listLifeActivities.mockImplementation(async (req: any) => {
        let result = [...fx.activities.values()]
          .filter(
            (item) =>
              (req.actorId === undefined || item.actorId === req.actorId) &&
              (req.status === undefined || item.status === req.status),
          )
          .sort(
            (a, b) =>
              (a.completedAt ?? 0) - (b.completedAt ?? 0) || a.id - b.id,
          );
        if (req.completedAfter) {
          result = result.filter(
            (item) =>
              (item.completedAt ?? 0) > req.completedAfter.completedAt ||
              ((item.completedAt ?? 0) === req.completedAfter.completedAt &&
                item.id > req.completedAfter.id),
          );
        }
        return result
          .slice(0, req.limit ?? result.length)
          .map((item) => structuredClone(item));
      });
      for (let id = 1; id <= 100; id += 1) {
        fx.activities.set(id, {
          id,
          actorId: 1,
          type: "rest",
          title: `legacy ${id}`,
          locationId: "home-bedroom",
          status: "completed",
          plannedAt: id,
          plannedStartAt: id,
          completedAt: id,
          motivation: "test",
          relatedInterestIds: [],
          relatedMemoryIds: [],
          experienceSource: "activity",
          ...(id === targetId ? {} : { effectsAppliedAt: id }),
        });
      }

      const result = await fx.service.reconcileActorLifeActivities(1, 1_000);

      expect(result.effectsReconciled).toBe(1);
      expect(fx.activities.get(targetId).effectsAppliedAt).toBe(1_000);
      // One running query plus at most five 20-row legacy pages.
      expect(fx.db.listLifeActivities).toHaveBeenCalledTimes(6);
      expect(
        fx.db.listLifeActivities.mock.calls.map(([request]: any[]) => request),
      ).toContainEqual(
        expect.objectContaining({
          completedAfter: {
            completedAt: targetId === 21 ? 20 : 80,
            id: targetId === 21 ? 20 : 80,
          },
        }),
      );
    },
  );

  test.each([
    "completeLifeActivity",
    "claimLifeActivityEffect",
    "markLifeActivityEffectsApplied",
    "applyLifeActivityState",
  ])(
    "fails closed without %s and performs no completion side effects",
    async (capability) => {
      const fx = fixture();
      await fx.service.ensureActor(1, 100);
      const stateBefore = structuredClone(fx.states.get(1));
      const interestBefore = structuredClone([...fx.interests.values()][0]);
      fx.activities.set(800, {
        id: 800,
        actorId: 1,
        type: "explore",
        title: "不可恢复活动",
        locationId: "world-place-800",
        status: "completed",
        plannedAt: 100,
        plannedStartAt: 100,
        completedAt: 200,
        motivation: "test",
        result: "不应投影",
        relatedInterestIds: [interestBefore.id],
        relatedMemoryIds: [],
        experienceSource: "activity",
      });
      delete (fx.db as any)[capability];

      await expect(
        fx.service.reconcileActorLifeActivities(1, 300),
      ).rejects.toThrow("LIFE_EFFECT_RECOVERY_MIGRATION_REQUIRED");

      expect(fx.states.get(1)).toEqual(stateBefore);
      expect(fx.interests.get(interestBefore.id)).toEqual(interestBefore);
      expect(fx.shares).toHaveLength(0);
      expect(fx.visits).toHaveLength(0);
      expect(fx.memories).toHaveLength(0);
      expect(fx.activities.get(800).effects).toBeUndefined();
    },
  );

  test("completion fails closed when the atomic completion transition is unavailable", async () => {
    const fx = fixture();
    await fx.service.ensureActor(1, 100);
    fx.activities.set(801, {
      id: 801,
      actorId: 1,
      type: "rest",
      title: "原子完成门控",
      locationId: "home-bedroom",
      status: "running",
      executionKey: "lease-801",
      plannedAt: 100,
      plannedStartAt: 100,
      startedAt: 100,
      motivation: "test",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
    });
    delete (fx.db as any).completeLifeActivity;

    await expect(
      fx.service.completeActivity(1, 801, "不应完成", 200, "lease-801"),
    ).rejects.toMatchObject({
      code: "LIFE_EFFECT_RECOVERY_MIGRATION_REQUIRED",
    });
    expect(fx.activities.get(801)).toMatchObject({
      status: "running",
      executionKey: "lease-801",
    });
    expect(fx.db.transitionLifeActivity).not.toHaveBeenCalled();
  });

  test("keeps state effect unclaimed while inspection blocks projection and recovers later", async () => {
    const fx = fixture();
    await fx.service.ensureActor(1, 100);
    fx.activities.set(802, {
      id: 802,
      actorId: 1,
      type: "rest",
      title: "inspection-conflicted completion",
      locationId: "home-living-room",
      status: "completed",
      plannedAt: 100,
      plannedStartAt: 100,
      completedAt: 200,
      motivation: "test",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
    });
    const realApply = fx.db.applyLifeActivityState.getMockImplementation();
    let inspectionHeld = true;
    fx.db.applyLifeActivityState.mockImplementation(async (...args: any[]) =>
      inspectionHeld ? false : await realApply!(...args),
    );

    await fx.service.reconcileActorLifeActivities(1, 300);

    expect(fx.activities.get(802).effects?.stateAppliedAt).toBeUndefined();
    expect(fx.activities.get(802).effectsAppliedAt).toBeUndefined();
    expect(fx.states.get(1).currentLocationId).not.toBe("home-living-room");

    inspectionHeld = false;
    await fx.service.reconcileActorLifeActivities(1, 400);

    expect(fx.states.get(1).currentLocationId).toBe("home-living-room");
    expect(fx.activities.get(802).effects.stateAppliedAt).toBe(400);
    expect(fx.activities.get(802).effectsAppliedAt).toBe(400);
  });

  test("older markerless state replay is marked but cannot roll back newer state", async () => {
    const fx = fixture();
    await fx.service.ensureActor(1, 100);
    const oldMood = {
      valence: -0.5,
      arousal: 0.1,
      socialEnergy: 0.2,
      curiosity: 0.1,
      stress: 0.8,
      causes: [],
      updatedAt: 200,
    };
    const newMood = { ...oldMood, valence: 0.8, updatedAt: 300 };
    fx.activities.set(1, {
      id: 1,
      actorId: 1,
      type: "rest",
      title: "old",
      locationId: "old-place",
      status: "completed",
      plannedAt: 1,
      plannedStartAt: 1,
      completedAt: 200,
      motivation: "test",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
      moodAfter: oldMood,
    });
    fx.activities.set(2, {
      id: 2,
      actorId: 1,
      type: "rest",
      title: "new",
      locationId: "new-place",
      status: "completed",
      plannedAt: 2,
      plannedStartAt: 2,
      completedAt: 300,
      motivation: "test",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity",
      moodAfter: newMood,
    });
    await fx.service.reconcileActorLifeActivities(1, 400);
    const state = fx.states.get(1);
    expect(state).toMatchObject({
      currentLocationId: "new-place",
      mood: newMood,
      stateProjectionCompletedAt: 300,
      stateProjectionActivityId: 2,
    });
    expect(fx.activities.get(1).effects.stateAppliedAt).toBeDefined();
    expect(fx.activities.get(1).effectsAppliedAt).toBeDefined();
  });

  test.each<LifeEffectFaultPoint>([
    "state:before",
    "state:after",
    "interest:before",
    "interest:after",
    "visit:before",
    "visit:after",
    "share:before",
    "share:after",
    "memory:before",
    "memory:after",
  ])(
    "recovers %s crash after rebuilding service and persists each natural key once",
    async (faultPoint) => {
      const fx = fixture();
      await fx.service.ensureActor(1, 100);
      const interest = structuredClone([...fx.interests.values()][0]);
      const moodAfter = {
        valence: 0.8,
        arousal: 0.25,
        socialEnergy: 0.5,
        curiosity: 0.7,
        stress: 0.05,
        causes: ["fault recovery"],
        updatedAt: 200,
      };
      fx.activities.set(700, {
        id: 700,
        actorId: 1,
        type: "explore",
        title: "故障恢复探索",
        locationId: "world-place-700",
        status: "completed",
        plannedAt: 100,
        plannedStartAt: 100,
        completedAt: 200,
        motivation: "验证恢复",
        result: "完成一次探索",
        moodAfter,
        relatedInterestIds: [interest.id],
        relatedMemoryIds: [],
        experienceSource: "activity",
      });

      let fired = false;
      const crashing = new LifeService(fx.server as never, (point) => {
        if (!fired && point === faultPoint) {
          fired = true;
          throw new Error(`injected:${point}`);
        }
      });
      await expect(
        crashing.reconcileActorLifeActivities(1, 300),
      ).rejects.toThrow(`injected:${faultPoint}`);

      const rebuilt = new LifeService(fx.server as never);
      await rebuilt.reconcileActorLifeActivities(1, 400);
      await rebuilt.reconcileActorLifeActivities(1, 500);

      const stored = fx.activities.get(700);
      expect(stored.effects).toMatchObject({
        stateAppliedAt: expect.any(Number),
        interestAppliedAt: expect.any(Number),
        visitAppliedAt: expect.any(Number),
        shareAppliedAt: expect.any(Number),
        memoryAppliedAt: expect.any(Number),
      });
      expect(stored.effectsAppliedAt).toEqual(expect.any(Number));
      expect(fx.states.get(1)).toMatchObject({
        currentLocationId: "world-place-700",
        mood: moodAfter,
        stateProjectionCompletedAt: 200,
        stateProjectionActivityId: 700,
      });
      expect(
        fx.states
          .get(1)
          .recentCompletedActivityIds.filter((id: number) => id === 700),
      ).toHaveLength(1);
      expect(fx.interests.get(interest.id)).toMatchObject({
        totalEngagements: interest.totalEngagements + 1,
        appliedActivityIds: [700],
      });
      expect([...fx.shares.values()]).toEqual([
        expect.objectContaining({
          actorId: 1,
          experienceId: "activity:700",
        }),
      ]);
      expect(fx.visits.get(700)).toEqual({ activityId: 700, visitCount: 1 });
      expect(fx.memories.get(700)).toEqual({
        sourceId: 700,
        memory: "故障恢复探索：完成一次探索",
      });
    },
  );
});

describe("life prompt everyday fact language", () => {
  test("does not use game-world language or turn unvisited places into experience", async () => {
    const fx = fixture();
    await fx.service.ensureActor(1, 100);
    const text = await fx.service.formatPromptContext(1, 200);
    expect(text).not.toMatch(/虚拟世界|解锁|NPC/i);
    expect(text).toContain("未到访处只能说听说或查到");
  });
});
