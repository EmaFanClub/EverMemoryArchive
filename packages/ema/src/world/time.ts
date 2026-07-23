import type { DayPeriod, Season, WorldTimeSnapshot } from "./base";

function validTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(0);
  } catch {
    throw new RangeError(`Invalid IANA timezone: ${timezone}`);
  }
}

function seasonFor(month: number, hemisphere: "northern" | "southern"): Season {
  const northern: Season =
    month >= 3 && month <= 5
      ? "spring"
      : month <= 8 && month >= 6
        ? "summer"
        : month <= 11 && month >= 9
          ? "autumn"
          : "winter";
  if (hemisphere === "northern") return northern;
  return (
    {
      spring: "autumn",
      summer: "winter",
      autumn: "spring",
      winter: "summer",
    } as const
  )[northern];
}

function solarTimes(season: Season): { sunrise: string; sunset: string } {
  if (season === "summer") return { sunrise: "05:30", sunset: "20:30" };
  if (season === "winter") return { sunrise: "07:30", sunset: "17:00" };
  return { sunrise: "06:30", sunset: "18:30" };
}

/** Produces an immutable local-time view without depending on the host timezone. */
export function createWorldTimeSnapshot(
  timestamp: number | Date,
  timezone: string,
  hemisphere: "northern" | "southern" = "northern",
): WorldTimeSnapshot {
  validTimezone(timezone);
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (!Number.isFinite(date.getTime()))
    throw new RangeError("Invalid timestamp");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const year = Number(part("year"));
  const month = Number(part("month"));
  const day = Number(part("day"));
  const hour = Number(part("hour"));
  const minute = Number(part("minute"));
  const weekdayName = part("weekday");
  const weekday =
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekdayName) + 1;
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const season = seasonFor(month, hemisphere);
  return {
    timestamp: date.getTime(),
    timezone,
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    date: `${part("year")}-${part("month")}-${part("day")}`,
    localDateTime: `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`,
    utcOffsetMinutes: Math.round((localAsUtc - date.getTime()) / 60_000),
    dayPeriod:
      hour < 5
        ? "night"
        : hour < 12
          ? "morning"
          : hour < 18
            ? "afternoon"
            : hour < 22
              ? "evening"
              : "night",
    season,
    ...solarTimes(season),
  };
}
