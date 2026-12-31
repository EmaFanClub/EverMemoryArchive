import { weatherNames } from "./real-world.mjs";

// Receive only the projection from real-world.mjs. No device clock, weather
// fetch, location or simulation counter is a substitute for a missing field.
const smooth = (x) => {
  x = Math.max(0, Math.min(1, x));
  return x * x * (3 - 2 * x);
};
const phaseAt = (h) =>
  h < 5.5
    ? "深夜"
    : h < 7.5
      ? "清晨"
      : h < 11
        ? "上午"
        : h < 14
          ? "正午"
          : h < 17.5
            ? "午后"
            : h < 19.5
              ? "傍晚"
              : h < 22
                ? "入夜"
                : "深夜";
export function windowOutlook(data) {
  const time = data?.time;
  const clock =
    typeof time?.time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time?.time)
      ? time.time
      : null;
  const h = clock ? Number(clock.slice(0, 2)) + Number(clock.slice(3)) / 60 : null;
  const condition =
    typeof data?.weather?.condition === "string" &&
    Object.hasOwn(weatherNames, data.weather.condition)
      ? data.weather.condition
      : null;
  const weather = weatherNames[condition] || "";
  const phase = clock ? phaseAt(h) : null;
  // These are art-direction intervals, not solar ephemerides. Never derive
  // a geographical location from the clock or expose the configured zone.
  const day = clock ? smooth(Math.min(h - 5.5, 19.5 - h) / 2) : 0;
  const half = h === null ? 0 : h < 12 ? -1 : 1;
  const twilight = 4 * day * (1 - day);
  const cover =
    { clear: 0.08, cloudy: 0.58, rain: 0.82, storm: 0.97, snow: 0.78, fog: 1 }[condition] ?? 0.33;
  const caption = [phase, clock, weather].filter(Boolean).join(" · ");
  return {
    phase,
    clock,
    condition,
    weather,
    caption,
    h,
    day,
    twilight,
    half,
    cover,
    date: clock ? time.date : null,
    // Without either grant keep the original fictional rainy night. If only
    // time is shared, show neutral light, not a fabricated weather report.
    active: !!(clock || condition),
    rain: condition === "rain" || condition === "storm" || !(clock || condition || data?.live),
    snow: condition === "snow",
    skyKey: [clock, condition].join("/"),
  };
}
