export const scopes = ["time", "weather", "outdoor"] as const;
export type Scope = (typeof scopes)[number];
export const conditions = ["clear", "cloudy", "fog", "rain", "snow", "storm"] as const;
export type Condition = (typeof conditions)[number];
export interface City {
  label: string;
  lat: number;
  lon: number;
}
export interface Settings {
  zone: string;
  mode: "off" | "manual" | "model";
  city?: City;
  condition: Condition;
  temperature: number;
  humidity: number;
}
export type Environment = {
  time?: { date: string; time: string };
  weather?: { condition: Condition; source: "model" | "manual" };
  outdoor?: { temperature: number; humidity: number; source: "model" | "manual" };
};
const bounded = (x: unknown, a: number, b: number): x is number =>
  typeof x === "number" && Number.isFinite(x) && x >= a && x <= b;
export function validCity(x: unknown): x is City {
  const city = x as City;
  return (
    !!city &&
    typeof city.label === "string" &&
    city.label.length > 0 &&
    city.label.length <= 128 &&
    bounded(city.lat, -90, 90) &&
    bounded(city.lon, -180, 180)
  );
}
export function settings(x: unknown): Settings {
  const p = x as Settings;
  if (
    !p ||
    typeof p.zone !== "string" ||
    !p.zone.trim() ||
    p.zone.length > 70 ||
    !["off", "manual", "model"].includes(p.mode) ||
    !conditions.includes(p.condition) ||
    !bounded(p.temperature, -90, 65) ||
    !bounded(p.humidity, 0, 100) ||
    (p.mode === "model" && !validCity(p.city))
  )
    throw Error("invalid settings");
  const zone = new Intl.DateTimeFormat("en", { timeZone: p.zone }).resolvedOptions().timeZone;
  const data: Settings = {
    zone,
    mode: p.mode,
    condition: p.condition,
    temperature: p.temperature,
    humidity: p.humidity,
  };
  // A selected city centre, never device geolocation. Forget it on disconnect.
  if (p.mode === "model" && p.city)
    data.city = {
      label: p.city.label,
      lat: Math.round(p.city.lat * 100) / 100,
      lon: Math.round(p.city.lon * 100) / 100,
    };
  return data;
}
export const defaults = (): Settings => ({
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  mode: "off",
  temperature: 22,
  humidity: 55,
  condition: "clear",
});
export function clock(now: number, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const p = Object.fromEntries(parts.map((v) => [v.type, v.value]));
  return { date: p.year + "-" + p.month + "-" + p.day, time: p.hour + ":" + p.minute };
}
export function condition(code: number): Condition {
  if (code === 0) return "clear";
  if ([1, 2, 3].includes(code)) return "cloudy";
  if ([45, 48].includes(code)) return "fog";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "rain";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if ([95, 96, 99].includes(code)) return "storm";
  throw Error("unknown weather");
}
async function json(url: URL, get: typeof fetch) {
  const response = await get(url, {
    signal: AbortSignal.timeout(5500),
    redirect: "error",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw Error("unavailable");
  return response.json();
}
export async function cities(input: unknown, get: typeof fetch = fetch) {
  if (typeof input !== "string" || !/^[-\p{L}\p{M} .·']{2,45}$/u.test(input.trim()))
    throw Error("city name");
  const u = new URL("https://geocoding-api.open-meteo.com/v1/search");
  u.search = new URLSearchParams({ name: input.trim(), language: "zh", count: "6" }).toString();
  const r = await json(u, get);
  if (!Array.isArray(r?.results)) return [];
  return r.results
    .slice(0, 6)
    .map((v: Record<string, unknown>) => ({
      label: [v.name, v.admin1, v.country].filter((x) => typeof x === "string" && x).join(" · "),
      lat: v.latitude,
      lon: v.longitude,
    }))
    .filter(validCity)
    .map((v: City) => ({
      ...v,
      lat: Math.round(v.lat * 100) / 100,
      lon: Math.round(v.lon * 100) / 100,
    }));
}
// One cache per configured provider, including coalesced in-flight reads.
// A failed refresh never masquerades as current data.
export class OutdoorSource {
  #cache = new Map<string, { until: number; promise: Promise<Environment> }>();
  constructor(
    private get: typeof fetch,
    private now: () => number,
  ) {}
  async read(p: Settings, weather: boolean, outdoor: boolean): Promise<Environment> {
    if ((!weather && !outdoor) || p.mode === "off") return {};
    if (p.mode === "manual")
      return {
        ...(weather ? { weather: { condition: p.condition, source: "manual" as const } } : {}),
        ...(outdoor
          ? {
              outdoor: {
                temperature: p.temperature,
                humidity: p.humidity,
                source: "manual" as const,
              },
            }
          : {}),
      };
    if (!p.city) return {};
    const fields = [
      ...(weather ? ["weather_code"] : []),
      ...(outdoor ? ["temperature_2m", "relative_humidity_2m"] : []),
    ].join(",");
    const u = new URL("https://api.open-meteo.com/v1/forecast");
    u.search = new URLSearchParams({
      latitude: String(p.city.lat),
      longitude: String(p.city.lon),
      current: fields,
      temperature_unit: "celsius",
      timeformat: "unixtime",
    }).toString();
    const key = u.href,
      now = this.now(),
      entry = this.#cache.get(key);
    if (entry && now < entry.until) return entry.promise;
    const work = json(u, this.get)
      .then((r) => {
        const a = r?.current;
        if (!a || !Number.isSafeInteger(a.time) || Math.abs(this.now() - a.time * 1000) > 3600000)
          throw Error("stale");
        const data: Environment = {};
        if (weather) data.weather = { condition: condition(a.weather_code), source: "model" };
        if (outdoor) {
          if (!bounded(a.temperature_2m, -90, 65) || !bounded(a.relative_humidity_2m, 0, 100))
            throw Error("invalid outdoor reading");
          data.outdoor = {
            temperature: a.temperature_2m,
            humidity: a.relative_humidity_2m,
            source: "model",
          };
        }
        return data;
      })
      .catch(() => {
        const entry = this.#cache.get(key);
        if (entry?.promise === work) entry.until = this.now() + 60000;
        return {};
      });
    this.#cache.set(key, { until: now + 900000, promise: work });
    return work;
  }
}
