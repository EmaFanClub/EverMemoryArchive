import type { Season, WeatherCondition, WeatherSnapshot } from "./base";
import { createWorldTimeSnapshot } from "./time";

function hash(input: string): number {
  let value = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}
function randomAt(seed: string, channel: number): number {
  return hash(`${seed}:${channel}`) / 0x1_0000_0000;
}
function conditionFor(season: Season, n: number): WeatherCondition {
  if (season === "winter" && n < 0.13) return "snow";
  if (n < 0.2) return "rain";
  if (n < 0.43) return "cloudy";
  if (n < 0.52) return "windy";
  return "clear";
}

/**
 * Generates stable weather for six-hour periods. Equal inputs always return
 * equal snapshots, allowing callers to recompute rather than persist forecasts.
 */
export function createSeededWeather(options: {
  readonly worldId: string;
  readonly timestamp: number | Date;
  readonly timezone: string;
  readonly seed?: string | number;
  readonly locationId?: string;
  readonly hemisphere?: "northern" | "southern";
}): WeatherSnapshot {
  const timestamp =
    options.timestamp instanceof Date
      ? options.timestamp.getTime()
      : options.timestamp;
  if (!Number.isFinite(timestamp)) throw new RangeError("Invalid timestamp");
  const time = createWorldTimeSnapshot(
    timestamp,
    options.timezone,
    options.hemisphere,
  );
  const periodHour = Math.floor(time.hour / 6) * 6;
  const localPeriod = `${time.date}T${String(periodHour).padStart(2, "0")}:00`;
  const periodStartsAt =
    timestamp -
    ((time.hour - periodHour) * 60 + time.minute) * 60_000 -
    (timestamp % 60_000);
  const seed = `${options.seed ?? options.worldId}|${options.worldId}|${options.locationId ?? "world"}|${localPeriod}`;
  const condition = conditionFor(time.season, randomAt(seed, 0));
  const base = ({ winter: 5, spring: 15, summer: 25, autumn: 16 } as const)[
    time.season
  ];
  const daylightAdjustment = periodHour === 12 ? 4 : periodHour === 0 ? -4 : 0;
  const precipitationProbability =
    condition === "rain" || condition === "snow"
      ? 65 + Math.floor(randomAt(seed, 1) * 31)
      : Math.floor(randomAt(seed, 1) * 36);
  return {
    worldId: options.worldId,
    locationId: options.locationId,
    periodStartsAt,
    periodEndsAt: periodStartsAt + 6 * 60 * 60_000,
    condition,
    temperatureC:
      Math.round(
        (base + daylightAdjustment + (randomAt(seed, 2) * 6 - 3)) * 10,
      ) / 10,
    precipitationProbability,
    windKph:
      Math.round(
        (4 + randomAt(seed, 3) * (condition === "windy" ? 35 : 18)) * 10,
      ) / 10,
    seed,
  };
}
