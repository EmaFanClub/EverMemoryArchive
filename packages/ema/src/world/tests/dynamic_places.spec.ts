import { describe, expect, test } from "vitest";
import type { WorldPlaceConnectionEntity, WorldPlaceEntity } from "../../db";
import {
  calculatePlaceBudget,
  createWorldPlaceDedupKey,
  deduplicateWorldPlaces,
  getReachableWorldPlaceIds,
  isWorldPlaceReachable,
  normalizeWorldPlaceKey,
  resolveWorldPlaceStatus,
  worldPlaceEntityToLocation,
} from "../index";

const provenance = { source: "world", observedAt: 0 } as const;
const place = (
  id: number,
  placeKey: string,
  status: WorldPlaceEntity["status"] = "located",
): WorldPlaceEntity => ({
  id,
  actorId: 7,
  worldId: "world",
  placeKey,
  name: placeKey,
  status,
  provenance,
  tags: [],
  visitCount: 0,
});
const places = [place(1, "shop"), place(2, "station"), place(3, "park")];
const edge = (
  id: number,
  fromPlaceId: number,
  toPlaceId: number,
  status: WorldPlaceConnectionEntity["status"] = "known",
): WorldPlaceConnectionEntity => ({
  id,
  actorId: 7,
  worldId: "world",
  fromPlaceId,
  toPlaceId,
  kind: "walk",
  status,
  provenance,
  traversalCount: 0,
});
const connections = [edge(1, 1, 2), edge(2, 2, 3), edge(3, 3, 1, "rumored")];

describe("dynamic place identity and resolution", () => {
  test("normalizes scoped keys and keeps the first duplicate", () => {
    expect(normalizeWorldPlaceKey(" Café！ Main  ")).toBe("café-main");
    expect(createWorldPlaceDedupKey(place(1, "Rose Garden"))).toBe(
      "7:world:rose-garden",
    );
    const items = deduplicateWorldPlaces([
      place(1, "Rose Garden"),
      place(2, "rose-garden"),
      { ...place(3, "Rose Garden"), actorId: 8 },
    ]);
    expect(items.map(({ id }) => id)).toEqual([1, 3]);
  });

  test("converts entities and resolves directed, transitive graph reachability", () => {
    const location = worldPlaceEntityToLocation(
      { ...places[0]!, name: "  Corner shop  ", tags: ["shop"] },
      places,
      connections,
      { availableActivityTypes: ["browse"], weatherExposure: "indoor" },
    );
    expect(location).toMatchObject({
      id: "world-place-1",
      name: "Corner shop",
      description: "",
      private: false,
      reachableLocationIds: ["world-place-1", "world-place-2", "world-place-3"],
    });
    expect(getReachableWorldPlaceIds(3, places, connections)).toEqual([3]);
    expect(isWorldPlaceReachable(1, 3, places, connections)).toBe(true);
    expect(isWorldPlaceReachable(3, 1, places, connections)).toBe(false);
  });

  test("excludes closed places from traversal", () => {
    const withClosedPark = [places[0]!, places[1]!, place(3, "park", "closed")];
    expect(getReachableWorldPlaceIds(1, withClosedPark, connections)).toEqual([
      1, 2,
    ]);
  });
});

describe("dynamic place lifecycle and familiarity", () => {
  const day = 86_400_000;
  const rules = {
    visitedVisitCount: 1,
    familiarVisitCount: 3,
    dormantAfterMs: 30 * day,
  };

  test("advances with location and visits, and becomes dormant when stale", () => {
    expect(
      resolveWorldPlaceStatus({ status: "rumored", visitCount: 0 }, 10, rules),
    ).toBe("rumored");
    expect(
      resolveWorldPlaceStatus(
        { status: "located", firstLocatedAt: 1, visitCount: 0 },
        10,
        rules,
      ),
    ).toBe("located");
    expect(
      resolveWorldPlaceStatus(
        { status: "visited", visitCount: 1, lastVisitedAt: 9 * day },
        10 * day,
        rules,
      ),
    ).toBe("visited");
    expect(
      resolveWorldPlaceStatus(
        { status: "visited", visitCount: 3, lastVisitedAt: 9 * day },
        10 * day,
        rules,
      ),
    ).toBe("familiar");
    expect(
      resolveWorldPlaceStatus(
        { status: "familiar", visitCount: 20, lastVisitedAt: 0 },
        31 * day,
        rules,
      ),
    ).toBe("dormant");
  });

  test("closure is terminal for derived lifecycle", () => {
    expect(
      resolveWorldPlaceStatus({ status: "closed", visitCount: 99 }, 10, rules),
    ).toBe("closed");
  });
});

describe("place budgets", () => {
  test("uses actor-local Monday weeks and months and ignores future records", () => {
    const at = Date.parse("2026-08-03T00:30:00Z");
    expect(
      calculatePlaceBudget(
        [
          Date.parse("2026-08-02T15:30:00Z"),
          Date.parse("2026-08-02T16:30:00Z"),
          Date.parse("2026-08-03T01:00:00Z"),
          Number.NaN,
        ],
        at,
        "Asia/Shanghai",
        { weekly: 2, monthly: 3 },
      ),
    ).toEqual({
      weeklyUsed: 1,
      monthlyUsed: 2,
      weeklyRemaining: 1,
      monthlyRemaining: 1,
      available: 1,
    });
  });

  test("never reports negative remaining budget", () => {
    const at = Date.parse("2026-08-03T12:00:00Z");
    const records = Array.from({ length: 5 }, () => at - 1);
    expect(
      calculatePlaceBudget(records, at, "UTC", { weekly: 2, monthly: 3 }),
    ).toMatchObject({
      weeklyRemaining: 0,
      monthlyRemaining: 0,
      available: 0,
    });
  });
});

describe("layered place detail", () => {
  test("deterministically combines importance and completed visit frequency", async () => {
    const {
      resolveWorldPlaceDetailLevel,
      getWorldPlaceDetailBudget,
      normalizeWorldPlaceDetails,
    } = await import("../index");
    expect(resolveWorldPlaceDetailLevel({ visitCount: 0 })).toBe("outline");
    expect(
      resolveWorldPlaceDetailLevel({
        importance: "significant",
        visitCount: 0,
      }),
    ).toBe("rich");
    expect(
      resolveWorldPlaceDetailLevel({ importance: "ordinary", visitCount: 3 }),
    ).toBe("rich");
    expect(
      resolveWorldPlaceDetailLevel({ importance: "notable", visitCount: 6 }),
    ).toBe("deep");
    expect(getWorldPlaceDetailBudget("deep")).toBe(6);
    expect(normalizeWorldPlaceDetails(place(9, "legacy"))).toMatchObject({
      importance: "ordinary",
      detailLevel: "outline",
      details: [],
    });
  });
});
