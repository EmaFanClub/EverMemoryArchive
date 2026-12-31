import { outdoorExchange } from "./real-world.mjs";
import { hdZone, deckAt } from "./floor.mjs";
import { clamp } from "./coordinates.mjs";

// A fast room-time model, not real sensors or a prediction of personal taste.
export const modes = { cool: "制冷", heat: "制热", dry: "除湿", fan: "送风" };
export const speeds = { auto: "自动", low: "低风", high: "高风" };
export const directions = { swing: "摆风", direct: "定向", avoid: "上扬避人" };
export const timers = [0, 1, 15, 30, 60];
export const settable = (m) => m === "cool" || m === "heat";
export const preset = (c) => ({
  mode: c.mode,
  setting: c.setting,
  fan: c.fan,
  wind: c.wind,
  timer: c.timer,
});
export function valid(p) {
  return (
    !!p &&
    typeof p.mode === "string" &&
    typeof p.fan === "string" &&
    typeof p.wind === "string" &&
    Object.hasOwn(modes, p.mode) &&
    Object.hasOwn(speeds, p.fan) &&
    Object.hasOwn(directions, p.wind) &&
    Number.isInteger(p.setting) &&
    p.setting >= 18 &&
    p.setting <= 30 &&
    timers.includes(p.timer)
  );
}
const storage = "hd0.climate.v1";
export function climate(s) {
  if (s.climate) return s.climate;
  let previous;
  if (!s.rehearsal)
    try {
      previous = JSON.parse(globalThis.localStorage?.getItem(storage) ?? "null");
    } catch {}
  return (s.climate = {
    ...(valid(previous)
      ? preset(previous)
      : { mode: "cool", setting: 25, fan: "auto", wind: "swing", timer: 0 }),
    power: false,
    by: null,
    job: null,
    temperature: 28.5,
    humidity: 72,
    compressor: false,
    remaining: 0,
    flow: 0,
    blade: 0,
    cycle: 0,
    steam: 0,
    stove: 0,
  });
}
export function change(s, params, by) {
  const c = climate(s);
  c.power = !!params;
  c.by = by;
  c.compressor = false;
  c.remaining = params ? 60 * params.timer : 0;
  c.changed = s.now;
  if (params) {
    Object.assign(c, preset(params));
    if (!s.rehearsal)
      try {
        globalThis.localStorage?.setItem(storage, JSON.stringify(preset(c)));
      } catch {}
  }
}
const relax = (v, to, dt, tau) => to + (v - to) * Math.exp(-dt / tau);
const smooth = (v, to, dt, tau) => {
  const a = relax(v, to, dt, tau);
  return Math.abs(a - to) < 0.0005 ? to : a;
};
export function airStep(s, dt) {
  if (!(dt > 0)) return;
  const c = climate(s);
  if (c.remaining > 0 && (c.remaining -= dt) <= 0) {
    change(s, null, null);
    s.climateNote = { text: "定时结束，空调已关机", until: s.now + 4 };
  }
  const steam = s.night?.slots?.some((a) => a?.id === "wash" && a.phase === "doing");
  c.steam = relax(c.steam, steam ? 1 : 0, dt, steam ? 8 : 90);
  const hot = ["stir", "simmer", "serve"].includes(s.meal?.phase);
  c.stove = relax(c.stove, hot ? 1 : 0, dt, hot ? 6 : 55);
  const { power, mode, setting, fan, wind, temperature, humidity } = c;
  const demand =
    mode === "fan"
      ? 0
      : mode === "dry"
        ? (humidity - 54) / 4
        : mode === "cool"
          ? temperature - setting
          : setting - temperature;
  c.compressor = power && demand > (c.compressor ? 0.03 : 0.48);
  const speed =
    fan === "high"
      ? 1
      : fan === "low"
        ? 0.32
        : mode === "fan"
          ? 0.54
          : clamp(0.25 + 0.22 * demand, 0.24, 0.89);
  c.flow = smooth(c.flow, power ? (mode === "dry" ? Math.min(speed, 0.5) : speed) : 0, dt, 0.75);
  c.cycle = (c.cycle + dt * 0.79) % (2 * Math.PI);
  const angle =
    wind === "avoid" ? 0.17 : wind === "direct" ? 0.39 : 0.54 + 0.36 * Math.sin(c.cycle);
  c.blade = smooth(c.blade, power ? angle : 0, dt, 0.36);
  // Ambient exchange continues during the thermostat's idle band, including
  // after switch-off. Fan-only moves air, never refrigerates the room.
  const load = c.steam * 0.53 + c.stove;
  const outside = outdoorExchange(s.realWorld?.data);
  c.temperature =
    relax(temperature, (outside?.temperature ?? 28.5) + load * 1.7, dt, 640) + dt * load * 0.018;
  c.humidity =
    relax(humidity, (outside?.humidity ?? 72) + load * 5, dt, 590) +
    dt * (c.steam * 0.099 + c.stove * 0.069);
  if (c.compressor) {
    const rate = (0.45 + 0.8 * c.flow) * dt;
    if (mode === "dry") {
      c.temperature = relax(c.temperature, Math.min(temperature, 26.5), rate, 190);
      c.humidity = relax(c.humidity, 49, rate, 51);
    } else {
      c.temperature = relax(c.temperature, setting + (mode === "cool" ? -0.55 : 0.55), rate, 52);
      c.humidity = relax(c.humidity, mode === "heat" ? 42 : 55, rate, 76);
    }
  }
  c.humidity = clamp(c.humidity, 24, 96);
}
export function comfort(s, j) {
  const c = climate(s),
    { x, z } = j ? s.a : s.p,
    zone = hdZone([x, z]),
    deck = deckAt(x, z);
  const outside = zone === "balcony",
    bath = zone === "bath" || zone === "shower",
    kitchen = z > 4.5 && x >= 2.28 && x < 4.4;
  const sleeping = s.night?.slots?.[j]?.id === "sleep" && s.night.slots[j].phase === "doing";
  const area = outside
    ? "阳台"
    : bath
      ? "卫浴"
      : kitchen
        ? "厨房"
        : deck === 0
          ? "床上"
          : deck === 1
            ? "沙发"
            : x > 3.3 && z < 1.56
              ? "书桌"
              : x >= 4.4 && z > 5.35
                ? "玄关"
                : "室内";
  // The unit is above the bookshelf facing +X across the aisle. The bathroom
  // partition, wardrobe and balcony glazing block the jet.
  const height = deck === 0 ? 0.83 : 0.67;
  const aim = Math.atan2(2.24 - height, Math.max(0.1, x - 0.2));
  const jet =
    c.wind === "avoid" || outside || bath || z > 4.35 || x < 0.66
      ? 0
      : Math.exp(-(((z - 3.38) / (0.32 + x * 0.14)) ** 2) - ((aim - c.blade * 0.96) / 0.23) ** 2);
  const breeze = outside || bath ? 0 : c.flow * (0.18 + 0.82 * jet);
  const temperature = outside
    ? (s.realWorld?.data?.outdoor?.temperature ?? 27)
    : c.temperature + (bath ? 1.9 * c.steam : kitchen ? 1.8 * c.stove : 0);
  const humidity = outside
    ? (s.realWorld?.data?.outdoor?.humidity ?? 87)
    : Math.min(99, c.humidity + (bath ? c.steam * 22 : kitchen ? c.stove * 5 : 0));
  const apparent =
    temperature + Math.max(0, humidity - 56) * 0.062 + (sleeping ? 0.9 : 0) - breeze * 2.5;
  const feel =
    apparent >= 28
      ? "闷热"
      : apparent > 26
        ? "偏热"
        : apparent < 21
          ? "冷"
          : apparent < 23
            ? "偏凉"
            : humidity < 38
              ? "偏干"
              : humidity > 70
                ? "偏潮"
                : "舒适";
  return { area, temperature, humidity, breeze, apparent, feel, draft: breeze > 0.42 };
}
export function climateSnapshot(s) {
  const c = climate(s);
  return {
    ...c,
    job: c.job ? { ...c.job, params: c.job.params && preset(c.job.params) } : null,
    people: [comfort(s, 0), comfort(s, 1)],
  };
}
export const climateStep = (v) =>
  v.phase === "walk"
    ? "去空调面板"
    : v.phase === "away"
      ? "让开面板"
      : v.done
        ? "松开按键"
        : v.params
          ? "按下空调设置"
          : "按下关机键";
export const climateLabel = (s) =>
  s.climate?.job
    ? (s.climate.job.maker ? "Astra" : "我") + " · " + climateStep(s.climate.job)
    : s.climateNote?.until > s.now
      ? s.climateNote.text
      : "";
export function climateRequest(text) {
  const m =
    /^(我|你|请你?|Astra)?(?:去|来)?(?:把)?(开空调|打开空调|关空调|关掉空调|空调关掉|空调打开|空调(?:调到|调成|设为)(\d{2})[度℃])[吧。！!~～]?$/.exec(
      text.replace(/\s/g, ""),
    );
  if (!m) return "";
  const j = m[1] === "我" ? 0 : 1;
  if (m[2].includes("关")) return "climate:off:" + j;
  return !m[3]
    ? "climate:on:" + j
    : +m[3] >= 18 && +m[3] <= 30
      ? "climate:set:" + j + ":" + m[3]
      : "";
}
