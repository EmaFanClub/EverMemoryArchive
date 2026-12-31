// Projection only. Never copy provider configuration or owner decisions
// into a conversation, bookmark or activity; the room cannot grant access.
export const weatherNames = {
  clear: "晴",
  cloudy: "多云",
  rain: "雨",
  snow: "雪",
  fog: "雾",
  storm: "雷雨",
};
const empty = () => ({ connected: false, permissions: {}, data: {} });
function project(frame) {
  const next = empty();
  if (frame?.connected !== true) return next;
  next.connected = true;
  for (const key of ["time", "weather", "outdoor"]) {
    const state = frame.permissions?.[key];
    if (!["pending", "granted", "denied", "expired", "revoked"].includes(state)) continue;
    next.permissions[key] = state;
    const v = frame.data?.[key];
    if (state !== "granted" || !v) continue;
    if (key === "time") {
      if (
        typeof v.date === "string" &&
        /^\d{4}-\d\d-\d\d$/.test(v.date) &&
        typeof v.time === "string" &&
        /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.time)
      )
        next.data.time = { date: v.date, time: v.time };
      continue;
    }
    if (!["model", "manual"].includes(v.source)) continue;
    if (
      key === "weather" &&
      typeof v.condition === "string" &&
      Object.hasOwn(weatherNames, v.condition)
    )
      next.data.weather = { condition: v.condition, source: v.source };
    if (
      key === "outdoor" &&
      Number.isFinite(v.temperature) &&
      v.temperature >= -90 &&
      v.temperature <= 65 &&
      Number.isFinite(v.humidity) &&
      v.humidity >= 0 &&
      v.humidity <= 100
    )
      next.data.outdoor = { temperature: v.temperature, humidity: v.humidity, source: v.source };
  }
  return next;
}
export function applyRealWorld(s, frame) {
  // The underlying room keeps its wall-clock subscription during an isolated take.
  const real = s.rehearsal?.home ?? s;
  real.realWorld = project(frame);
}
export function realWorldSnapshot(s) {
  return s.rehearsal ? empty() : project(s.realWorld);
}
export function outdoorExchange(data) {
  const air = data?.outdoor;
  if (!air) return null;
  const temperature = Math.min(35, Math.max(12, 21 + (air.temperature - 16) * 0.48));
  const humidity = Math.min(87, Math.max(32, 54 + (air.humidity - 50) * 0.58));
  return { temperature, humidity };
}
export function lineDrying(data) {
  if (!data) return 1;
  const air = data.outdoor;
  const dry = air
    ? Math.min(
        1.65,
        Math.max(0.45, 1 + (air.temperature - 23) * 0.018 - (air.humidity - 60) * 0.011),
      )
    : 1;
  const exposure = { rain: 0.72, storm: 0.53, snow: 0.55, clear: 1.15, cloudy: 1, fog: 0.63 };
  return dry * (exposure[data.weather?.condition] ?? 1);
}
