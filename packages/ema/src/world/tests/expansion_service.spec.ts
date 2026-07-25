import { describe, expect, test, vi } from "vitest";
import { WorldExpansionService } from "../expansion_service";

function fixture() {
  let next = 1;
  const places = new Map<number, any>();
  const discoveries = new Map<number, any>();
  const activities = new Map<number, any>();
  const db = {
    listWorldPlaces: vi.fn(async ({ actorId, status }: any) =>
      [...places.values()].filter(
        (x) => x.actorId === actorId && (!status || x.status === status),
      ),
    ),
    upsertWorldPlace: vi.fn(async (entity: any) => {
      const found = [...places.values()].find(
        (x) => x.actorId === entity.actorId && x.placeKey === entity.placeKey,
      );
      if (found) {
        Object.assign(found, structuredClone(entity));
        return found.id;
      }
      entity.id ??= next++;
      places.set(entity.id, structuredClone(entity));
      return entity.id;
    }),
    getWorldPlace: vi.fn(async (id: number) =>
      structuredClone(places.get(id) ?? null),
    ),
    transitionWorldPlace: vi.fn(
      async ({ id, from, to, transitionedAt }: any) => {
        const place = places.get(id);
        if (!place || place.status !== from) return null;
        place.status = to;
        if (to === "located") place.firstLocatedAt = transitionedAt;
        if (to === "visited" || to === "familiar") {
          place.visitCount += 1;
          place.lastVisitedAt = transitionedAt;
        }
        return structuredClone(place);
      },
    ),
    applyExplorationVisit: vi.fn(
      async (id: number, activityId: number, status: string, at: number) => {
        const place = places.get(id);
        if (!place) return null;
        place.visitedActivityIds ??= [];
        if (!place.visitedActivityIds.includes(activityId)) {
          place.visitedActivityIds.push(activityId);
          place.visitCount += 1;
          place.status = status;
          place.lastVisitedAt = at;
        }
        return structuredClone(place);
      },
    ),
    listPlaceDiscoveries: vi.fn(async ({ actorId, observedAfter }: any) =>
      [...discoveries.values()].filter(
        (x) =>
          x.actorId === actorId &&
          (!observedAfter || x.provenance.observedAt >= observedAfter),
      ),
    ),
    upsertPlaceDiscovery: vi.fn(async (entity: any) => {
      const found = [...discoveries.values()].find(
        (x) =>
          x.actorId === entity.actorId &&
          x.discoveryKey === entity.discoveryKey,
      );
      if (found) return found.id;
      entity.id ??= next++;
      discoveries.set(entity.id, structuredClone(entity));
      return entity.id;
    }),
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
    getLifeActivity: vi.fn(async (id: number) =>
      structuredClone(activities.get(id) ?? null),
    ),
    listLifeActivities: vi.fn(async ({ actorId }: any) =>
      [...activities.values()]
        .filter((x) => x.actorId === actorId)
        .map((x) => structuredClone(x)),
    ),
  };
  const scheduleItems: any[] = [];
  const scheduler = {
    list: vi.fn(async () => ({
      overdue: [],
      upcoming: scheduleItems,
      recurring: [],
      focused: [],
    })),
    add: vi.fn(async (items: any[]) => {
      scheduleItems.push(
        ...items.map((item, index) => ({
          id: `schedule-${scheduleItems.length + index + 1}`,
          ...item,
        })),
      );
      return { added: items };
    }),
  };
  const server: any = {
    lifeService: {
      ensureActor: vi.fn(async (actorId: number) => ({
        actorId,
        worldId: "ema-default",
      })),
    },
    dbService: { lifeWorldDB: db },
    getActorScheduler: vi.fn(() => scheduler),
  };
  return {
    service: new WorldExpansionService(server),
    places,
    discoveries,
    activities,
    scheduler,
    scheduleItems,
  };
}

describe("WorldExpansionService", () => {
  test("deduplicates rumors, then requires locating before exploration", async () => {
    const { service, places, discoveries, activities, scheduleItems } =
      fixture();
    const first = await service.discoverPlace({
      actorId: 1,
      name: "旧书店",
      source: "conversation",
      sourceDescription: "owner 提到",
      at: 100,
    });
    const retry = await service.discoverPlace({
      actorId: 1,
      name: "旧书店！",
      source: "conversation",
      sourceDescription: "再次提到",
      at: 200,
    });
    expect(retry.id).toBe(first.id);
    expect(places.size).toBe(1);
    expect(discoveries.size).toBe(1);
    await expect(service.planExploration(1, first.id!, 300)).rejects.toThrow(
      "located",
    );
    expect((await service.locatePlace(1, first.id!, 300))?.status).toBe(
      "located",
    );
    const activity = await service.planExploration(1, first.id!, 400);
    expect(activity.status).toBe("planned");
    expect(scheduleItems).toHaveLength(1);
    expect(scheduleItems[0]).toMatchObject({
      task: "activity",
      runAt: activity.plannedStartAt,
      addition: { lifeActivityId: activity.id },
    });
    await service.planExploration(1, first.id!, 400);
    expect(scheduleItems).toHaveLength(1);

    activities.get(activity.id!)!.status = "cancelled";
    const cancelledActivity = await service.planExploration(
      1,
      first.id!,
      500 + 3 * 86_400_000,
    );
    expect(cancelledActivity).toMatchObject({
      id: activity.id,
      status: "cancelled",
    });
    expect(scheduleItems).toHaveLength(1);
    expect([...activities.values()]).toHaveLength(1);

    const reopened = await service.reopenExploration(
      1,
      first.id!,
      500 + 4 * 86_400_000,
    );
    expect(reopened.id).not.toBe(activity.id);
    expect(reopened.idempotencyKey).toContain("generation:2");
    expect(scheduleItems).toHaveLength(2);
  });

  test("resolves located places with the canonical exploration activity type", async () => {
    const { service } = fixture();
    const place = await service.discoverPlace({
      actorId: 1,
      name: "不打烊的灯塔广场",
      source: "conversation",
      availableActivityTypes: ["探索", "散步", "观察"],
      anchorLocationId: "nearby-street",
      at: 100,
    });
    await service.locatePlace(1, place.id!, 200);

    const location = await service.resolveLocation(
      1,
      `world-place-${place.id}`,
    );

    expect(location?.availableActivityTypes).toEqual([
      "explore",
      "探索",
      "散步",
      "观察",
    ]);
    expect(location?.reachableLocationIds).toContain("nearby-street");
  });

  test("promotes completed exploration visits gradually to familiar", async () => {
    const { service, activities } = fixture();
    const place = await service.discoverPlace({
      actorId: 1,
      name: "画材店",
      source: "web",
      sourceId: "https://example.com",
      sourceDescription: "网页看到",
      at: 100,
    });
    await service.locatePlace(1, place.id!, 200);
    for (let index = 0; index < 3; index++) {
      const completed = {
        id: 50 + index,
        actorId: 1,
        type: "explore",
        title: "探索",
        locationId: `world-place-${place.id}`,
        status: "completed" as const,
        plannedAt: 1,
        plannedStartAt: 2,
        motivation: "",
        relatedInterestIds: [],
        relatedMemoryIds: [],
        experienceSource: "activity" as const,
      };
      activities.set(completed.id, structuredClone(completed));
      const updated = await service.recordVisit(completed, 300 + index);
      expect(updated?.status).toBe(index === 2 ? "familiar" : "visited");
    }
  });

  test("rejects non-completed, forged, cross-actor, and duplicate visits", async () => {
    const { service, places, activities, discoveries } = fixture();
    const place = await service.discoverPlace({
      actorId: 1,
      name: "河畔公园",
      source: "conversation",
      at: 100,
    });
    await service.locatePlace(1, place.id!, 200);
    const base = {
      id: 80,
      actorId: 1,
      type: "explore",
      title: "探索",
      locationId: `world-place-${place.id}`,
      status: "planned" as const,
      plannedAt: 1,
      plannedStartAt: 2,
      motivation: "",
      relatedInterestIds: [],
      relatedMemoryIds: [],
      experienceSource: "activity" as const,
    };
    activities.set(base.id, structuredClone(base));

    for (const status of ["planned", "running", "cancelled"] as const) {
      activities.get(base.id)!.status = status;
      expect(await service.recordVisit({ ...base, status }, 300)).toBeNull();
    }
    activities.get(base.id)!.status = "planned";
    expect(
      await service.recordVisit({ ...base, status: "completed" }, 300),
    ).toBeNull();

    const completed = { ...base, status: "completed" as const };
    activities.set(base.id, structuredClone(completed));
    expect(
      await service.recordVisit({ ...completed, actorId: 2 }, 300),
    ).toBeNull();
    expect(
      await service.recordVisit(
        { ...completed, locationId: "world-place-999" },
        300,
      ),
    ).toBeNull();
    expect(places.get(place.id!)!.visitCount).toBe(0);
    expect(discoveries.size).toBe(1);

    expect(await service.recordVisit(completed, 400)).toMatchObject({
      visitCount: 1,
    });
    expect(await service.recordVisit(completed, 500)).toMatchObject({
      visitCount: 1,
      lastVisitedAt: 400,
    });
    expect(places.get(place.id!)!.visitCount).toBe(1);
    expect(
      [...discoveries.values()].filter((item) => item.relatedActivityId === 80),
    ).toHaveLength(1);
  });

  test("enforces a bounded weekly discovery budget", async () => {
    const { service } = fixture();
    for (const [index, name] of ["甲", "乙"].entries())
      await service.discoverPlace({
        actorId: 1,
        name,
        source: "world",
        sourceId: String(index),
        sourceDescription: "事件",
        at: 100 + index,
      });
    await expect(
      service.discoverPlace({
        actorId: 1,
        name: "丙",
        source: "world",
        sourceDescription: "事件",
        at: 300,
      }),
    ).rejects.toThrow("Weekly");
  });
});
