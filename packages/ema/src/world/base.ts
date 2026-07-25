/** Identifier of the built-in world shipped with Ema. */
export const DEFAULT_WORLD_ID = "ema-default" as const;
export type DefaultWorldId = typeof DEFAULT_WORLD_ID;

export const DEFAULT_LOCATION_IDS = [
  "home-bedroom",
  "home-living-room",
  "home-kitchen",
  "home-balcony",
  "nearby-street",
  "nearby-park",
  "nearby-cafe",
  "nearby-florist",
  "nearby-library",
] as const;

export type DefaultLocationId = (typeof DEFAULT_LOCATION_IDS)[number];
export type WeatherExposure = "indoor" | "outdoor" | "mixed";
export type Season = "spring" | "summer" | "autumn" | "winter";
export type DayPeriod = "night" | "morning" | "afternoon" | "evening";

/** A weekly opening interval. Days use ISO numbering (Monday = 1). */
export interface OpeningInterval {
  readonly days: readonly number[];
  readonly opens: string;
  readonly closes: string;
}

export interface WorldLocation<
  Id extends string = string,
  WorldId extends string = string,
> {
  readonly id: Id;
  readonly worldId: WorldId;
  readonly name: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly openHours?: readonly OpeningInterval[];
  readonly availableActivityTypes: readonly string[];
  readonly weatherExposure: WeatherExposure;
  /** Directly reachable locations. A location is always reachable from itself. */
  readonly reachableLocationIds: readonly string[];
  readonly private: boolean;
  /** Stable physical details that may be referred to in everyday narration. */
  readonly details?: readonly string[];
}

export interface WorldTimeSnapshot {
  readonly timestamp: number;
  readonly timezone: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
  readonly date: string;
  readonly localDateTime: string;
  readonly utcOffsetMinutes: number;
  readonly dayPeriod: DayPeriod;
  readonly season: Season;
  readonly sunrise: string;
  readonly sunset: string;
}

export type WeatherCondition = "clear" | "cloudy" | "rain" | "snow" | "windy";

export interface WeatherSnapshot {
  readonly worldId: string;
  readonly locationId?: string;
  readonly periodStartsAt: number;
  readonly periodEndsAt: number;
  readonly condition: WeatherCondition;
  readonly temperatureC: number;
  readonly precipitationProbability: number;
  readonly windKph: number;
  readonly seed: string;
}

export interface WorldEvent {
  readonly id: string;
  readonly worldId: string;
  readonly locationId?: string;
  readonly type: string;
  readonly title: string;
  readonly facts: Readonly<Record<string, unknown>>;
  readonly startsAt: number;
  readonly endsAt: number;
  readonly source: "world" | "calendar" | "weather";
}
