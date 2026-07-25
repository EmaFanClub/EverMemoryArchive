import { describe, expect, test } from "vitest";
import {
  DEFAULT_LOCATION_IDS,
  DEFAULT_LOCATIONS,
  DEFAULT_WORLD_ID,
  createSeasonalWorldEvents,
  createSeededWeather,
  createWorldTimeSnapshot,
  getDefaultLocation,
  isDefaultLocationId,
  isLocationOpen,
  validateActivityConditions,
  type WeatherSnapshot,
} from "../index";

describe("default location catalog", () => {
  test("is finite, complete, unique, and internally connected", () => {
    expect(DEFAULT_LOCATIONS).toHaveLength(DEFAULT_LOCATION_IDS.length);
    expect(new Set(DEFAULT_LOCATIONS.map(({ id }) => id)).size).toBe(
      DEFAULT_LOCATIONS.length,
    );
    expect(DEFAULT_LOCATIONS.map(({ id }) => id)).toEqual(DEFAULT_LOCATION_IDS);
    for (const location of DEFAULT_LOCATIONS) {
      expect(location.worldId).toBe(DEFAULT_WORLD_ID);
      expect(location.name).not.toBe("");
      expect(location.availableActivityTypes.length).toBeGreaterThan(0);
      expect(location.reachableLocationIds.length).toBeGreaterThan(0);
      expect(location.reachableLocationIds.every(isDefaultLocationId)).toBe(
        true,
      );
    }
  });

  test("provides safe id guards and lookup", () => {
    expect(isDefaultLocationId("nearby-park")).toBe(true);
    expect(isDefaultLocationId("moon")).toBe(false);
    expect(getDefaultLocation("home-bedroom").private).toBe(true);
  });
});

describe("world time", () => {
  test("renders calendar fields in the requested timezone rather than host time", () => {
    const instant = Date.parse("2026-07-23T16:30:00.000Z");
    const tokyo = createWorldTimeSnapshot(instant, "Asia/Tokyo");
    const newYork = createWorldTimeSnapshot(instant, "America/New_York");
    expect(tokyo).toMatchObject({
      date: "2026-07-24",
      hour: 1,
      minute: 30,
      weekday: 5,
      dayPeriod: "night",
      season: "summer",
      utcOffsetMinutes: 540,
    });
    expect(newYork).toMatchObject({
      date: "2026-07-23",
      hour: 12,
      minute: 30,
      weekday: 4,
      dayPeriod: "afternoon",
      utcOffsetMinutes: -240,
    });
  });

  test("accounts for DST and southern seasons", () => {
    expect(
      createWorldTimeSnapshot(
        Date.parse("2026-01-15T12:00:00Z"),
        "America/New_York",
      ).utcOffsetMinutes,
    ).toBe(-300);
    expect(
      createWorldTimeSnapshot(
        Date.parse("2026-07-15T12:00:00Z"),
        "Australia/Sydney",
        "southern",
      ).season,
    ).toBe("winter");
  });

  test("rejects invalid timestamps and timezones", () => {
    expect(() => createWorldTimeSnapshot(0, "Mars/Olympus")).toThrow(
      RangeError,
    );
    expect(() => createWorldTimeSnapshot(Number.NaN, "UTC")).toThrow(
      RangeError,
    );
  });
});

describe("seeded weather", () => {
  const options = {
    worldId: DEFAULT_WORLD_ID,
    timezone: "Asia/Shanghai",
    seed: "test-seed",
    locationId: "nearby-park",
  } as const;
  test("is deterministic throughout each six-hour local period", () => {
    const first = createSeededWeather({
      ...options,
      timestamp: Date.parse("2026-04-03T01:01:00Z"),
    });
    const later = createSeededWeather({
      ...options,
      timestamp: Date.parse("2026-04-03T03:59:59Z"),
    });
    expect(later).toEqual(first);
    expect(first.periodEndsAt - first.periodStartsAt).toBe(6 * 60 * 60_000);
  });

  test("varies by seed or period and stays in physical ranges", () => {
    const first = createSeededWeather({
      ...options,
      timestamp: Date.parse("2026-04-03T01:01:00Z"),
    });
    const next = createSeededWeather({
      ...options,
      timestamp: Date.parse("2026-04-03T04:01:00Z"),
    });
    const otherSeed = createSeededWeather({
      ...options,
      seed: "other",
      timestamp: Date.parse("2026-04-03T01:01:00Z"),
    });
    expect(next.seed).not.toBe(first.seed);
    expect(otherSeed.seed).not.toBe(first.seed);
    expect(first.precipitationProbability).toBeGreaterThanOrEqual(0);
    expect(first.precipitationProbability).toBeLessThanOrEqual(100);
    expect(first.windKph).toBeGreaterThanOrEqual(0);
  });
});

describe("seasonal world events", () => {
  test("is deterministic, low-frequency, bounded, and seasonal", () => {
    let activeWeeks = 0;
    for (let week = 0; week < 52; week += 1) {
      const timestamp =
        Date.parse("2026-01-05T12:00:00Z") + week * 7 * 86_400_000;
      const input = {
        worldId: DEFAULT_WORLD_ID,
        timestamp,
        timezone: "UTC",
        seed: "annual-test",
      } as const;
      const events = createSeasonalWorldEvents(input);
      expect(createSeasonalWorldEvents(input)).toEqual(events);
      expect(events.length).toBeLessThanOrEqual(1);
      for (const event of events) {
        expect(event.endsAt - event.startsAt).toBe(7 * 86_400_000);
        expect(event.source).toBe("world");
        expect(event.id).toContain(DEFAULT_WORLD_ID);
      }
      activeWeeks += events.length;
    }
    expect(activeWeeks).toBeGreaterThan(2);
    expect(activeWeeks).toBeLessThan(18);
  });
});

describe("activity condition validation", () => {
  const weather = (
    condition: WeatherSnapshot["condition"],
  ): WeatherSnapshot => ({
    worldId: DEFAULT_WORLD_ID,
    periodStartsAt: 0,
    periodEndsAt: 1,
    condition,
    temperatureC: 20,
    precipitationProbability: 0,
    windKph: 5,
    seed: "fixed",
  });
  const at = (iso: string) => createWorldTimeSnapshot(Date.parse(iso), "UTC");

  test("checks opening intervals, including closed weekdays", () => {
    const library = getDefaultLocation("nearby-library");
    expect(isLocationOpen(library, at("2026-07-23T10:00:00Z"))).toBe(true);
    expect(isLocationOpen(library, at("2026-07-23T20:00:00Z"))).toBe(false);
    expect(isLocationOpen(library, at("2026-07-20T10:00:00Z"))).toBe(false);
  });

  test("accepts an available, reachable indoor activity", () => {
    const result = validateActivityConditions({
      activityType: "read",
      location: getDefaultLocation("nearby-library"),
      currentLocation: getDefaultLocation("nearby-street"),
      time: at("2026-07-23T10:00:00Z"),
      weather: weather("rain"),
    });
    expect(result).toEqual({ valid: true, issues: [] });
  });

  test("reports all objective failures rather than stopping at the first", () => {
    const result = validateActivityConditions({
      activityType: "picnic",
      location: getDefaultLocation("nearby-park"),
      currentLocation: getDefaultLocation("home-bedroom"),
      time: at("2026-07-23T23:00:00Z"),
      weather: weather("rain"),
    });
    expect(result.valid).toBe(false);
    expect(result.issues.map(({ code }) => code)).toEqual([
      "location_closed",
      "location_unreachable",
      "unsafe_weather",
    ]);
  });

  test("rejects activities not supported by a location", () => {
    const result = validateActivityConditions({
      activityType: "bake",
      location: getDefaultLocation("nearby-park"),
      currentLocation: getDefaultLocation("nearby-street"),
      time: at("2026-07-23T10:00:00Z"),
      weather: weather("clear"),
    });
    expect(result.issues.map(({ code }) => code)).toContain(
      "activity_unavailable",
    );
  });
});

describe("home factual detail", () => {
  test("ships stable rich rooms and an interactive wardrobe with unknown contents", async () => {
    const { createDefaultHomeObjects, applyHomeObjectInteraction } =
      await import("../index");
    const objects = createDefaultHomeObjects(7, DEFAULT_WORLD_ID);
    expect(getDefaultLocation("home-bedroom").details).toContain("双门衣柜");
    expect(objects.length).toBeGreaterThanOrEqual(10);
    const wardrobe = objects.find(
      (item) => item.objectKey === "bedroom-wardrobe",
    )!;
    expect(wardrobe).toMatchObject({
      container: true,
      interaction: { position: "closed", contentsKnowledge: "unknown" },
    });
    expect(wardrobe.interaction.observedContents).toBeUndefined();
    expect(
      applyHomeObjectInteraction(
        wardrobe,
        { position: "open", contentsKnowledge: "unknown" },
        100,
      ).interaction,
    ).toMatchObject({
      position: "open",
      contentsKnowledge: "unknown",
      observedAt: 100,
    });
  });
});
