import type { WeatherSnapshot, WorldLocation, WorldTimeSnapshot } from "./base";

export type ActivityConditionCode =
  | "location_closed"
  | "location_unreachable"
  | "activity_unavailable"
  | "unsafe_weather";
export interface ActivityConditionIssue {
  readonly code: ActivityConditionCode;
  readonly message: string;
}
export interface ActivityConditionResult {
  readonly valid: boolean;
  readonly issues: readonly ActivityConditionIssue[];
}

function minutes(value: string): number {
  if (value === "24:00") return 1440;
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value))
    throw new RangeError(`Invalid opening time: ${value}`);
  const [hour, minute] = value.split(":").map(Number);
  return hour! * 60 + minute!;
}
export function isLocationOpen(
  location: WorldLocation,
  time: WorldTimeSnapshot,
): boolean {
  if (!location.openHours) return true;
  const now = time.hour * 60 + time.minute;
  return location.openHours.some((interval) => {
    if (!interval.days.includes(time.weekday)) return false;
    const opens = minutes(interval.opens);
    const closes = minutes(interval.closes);
    return closes > opens
      ? now >= opens && now < closes
      : now >= opens || now < closes;
  });
}

/** Applies objective world constraints before an activity is selected or run. */
export function validateActivityConditions(options: {
  readonly activityType: string;
  readonly location: WorldLocation;
  readonly currentLocation: WorldLocation;
  readonly time: WorldTimeSnapshot;
  readonly weather: WeatherSnapshot;
}): ActivityConditionResult {
  const issues: ActivityConditionIssue[] = [];
  if (!isLocationOpen(options.location, options.time))
    issues.push({
      code: "location_closed",
      message: `${options.location.name} is closed`,
    });
  if (
    options.currentLocation.id !== options.location.id &&
    !options.currentLocation.reachableLocationIds.includes(
      options.location.id as never,
    )
  )
    issues.push({
      code: "location_unreachable",
      message: `${options.location.name} is not reachable from ${options.currentLocation.id}`,
    });
  if (!options.location.availableActivityTypes.includes(options.activityType))
    issues.push({
      code: "activity_unavailable",
      message: `${options.activityType} is not available at ${options.location.name}`,
    });
  if (
    options.location.weatherExposure === "outdoor" &&
    (options.weather.condition === "rain" ||
      options.weather.condition === "snow") &&
    ["walk", "exercise", "picnic", "read", "draw"].includes(
      options.activityType,
    )
  )
    issues.push({
      code: "unsafe_weather",
      message: `${options.weather.condition} is unsuitable for ${options.activityType}`,
    });
  return { valid: issues.length === 0, issues };
}
