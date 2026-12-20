import { lineDrying } from "./real-world.mjs";
// HD0 measurements in walking coordinates (+Z toward the entrance).
// The ceiling rail remains in place. Independent drop rails share it.
export const linens = [
  {
    id: "towel",
    name: "白毛巾",
    where: "卫浴",
    use: "擦手",
    mark: "RailBath",
    at: [1.5, 4.936],
    yaw: 0,
    slot: 2.018,
    width: 0.4,
    height: 0.43,
    seconds: 165,
  },
  {
    id: "kitchen",
    name: "厨房巾",
    where: "厨房",
    use: "擦台面",
    mark: "RailKitchen",
    at: [3.719, 5.895],
    yaw: 2.25,
    slot: 1.566,
    width: 0.22,
    height: 0.243,
    seconds: 112,
  },
  {
    id: "mat",
    name: "防滑地垫",
    where: "淋浴间",
    use: "吸干水迹",
    mark: "BathRug",
    at: [1.255, 5.385],
    yaw: -Math.PI / 2,
    slot: 2.59,
    width: 0.6,
    height: 0.4,
    seconds: 278,
  },
  {
    id: "shirt",
    name: "短袖上衣",
    where: "卫浴挂钩",
    mark: "ShirtHook",
    at: [1.5, 4.936],
    yaw: 0,
    slot: 1.11,
    width: 0.49,
    height: 0.432,
    seconds: 195,
  },
];
export const spread = (p) => Math.min(0.151, p.width * 0.389);
export const linen = (id) => linens.find((p) => p.id === id);
export const timing = {
  lift: 3.25,
  scrub: 6.8,
  wring: 2.85,
  work: 4.62,
  lower: 2.24,
  clip: 3.26,
  raise: 2.24,
  unclip: 2.77,
  fold: 3.44,
  put: 3.25,
};
export const laundryMarks = {};
const mark = (id, label, p) => {
  laundryMarks[id] = { label, p: [p, p], internal: true };
};
for (const p of linens) {
  mark(p.mark, p.where + p.name, p.at);
  mark("Line" + p.id, p.name + "夹位", [6.511, p.slot]);
}
mark("TubBath", "卫浴洗盆", [0.868, 5.008]);
mark("TubKitchen", "厨房洗盆", [3.366, 5.73]);
mark("ClearLine", "让开夹位", [6.24, 3.51]);
mark("ClearBath", "让开卫浴", [2.91, 4.86]);
mark("RestLine", "阳台另一侧", [6.899, 3.538]);
mark("RestBath", "卫浴过道", [1.749, 5.804]);
mark("RestKitchen", "灶台另一侧", [4.319, 5.12]);
mark("ClearKitchen", "让开灶台", [3.55, 5.142]);
const key = "hd0.laundry.v1",
  index = (n) => (n === 1 || n === 0 ? n : null);
const clamp = (n) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);
export function laundry(s) {
  if (s.laundry) {
    // Already mounted rooms can still carry the old, three-piece state.
    s.laundry.items.shirt ??= freshLinen();
    return s.laundry;
  }
  let old = null,
    volatile = false;
  if (!s.rehearsal)
    try {
      old = JSON.parse(globalThis.localStorage?.getItem(key) ?? "null");
    } catch {
      volatile = true;
    }
  const items = Object.fromEntries(linens.map(p => [p.id, freshLinen(old?.items?.[p.id])]));
  const state = (s.laundry = {
    items,
    job: null,
    last: null,
    volatile,
    floor: clamp(old?.floor),
    air: old?.air === true,
  });
  const elapsed = (Date.now() - old?.saved) / 1000;
  if (Number.isFinite(elapsed) && elapsed > 0) dry(state, Math.min(elapsed, 86400));
  return state;
}
function freshLinen(a) {
  return {
    at: a?.at === "line" ? "line" : "home",
    wet: clamp(a?.wet),
    washedBy: index(a?.washedBy),
    hungBy: index(a?.hungBy),
    returnedBy: index(a?.returnedBy),
    usedBy: index(a?.usedBy),
    dirty: a?.dirty === true,
  };
}
export function saveLinen(s) {
  if (s.rehearsal) return;
  const l = s.laundry;
  // A carried item recovers at its last supported location, never in midair.
  const items = {};
  for (const [id, a] of Object.entries(l.items))
    items[id] = { ...a, at: a.at === "hand" ? l.job.origin : a.at };
  try {
    globalThis.localStorage?.setItem(
      key,
      JSON.stringify({ saved: Date.now(), items, air: l.air, floor: l.floor }),
    );
  } catch {
    l.volatile = true;
  }
}
// Covered, rainy balcony: airflow accelerates drying, folded fabric indoors
// dries much more slowly. No schedule or actor action is triggered by dryness.
export function rate(l, p, climate, environment) {
  const a = l.items[p.id];
  // The kitchen cloth shares the living-room air. The balcony and the
  // bathroom beyond the partition don't get an indoor fan bonus.
  const roomAir =
    a.at === "home" && p.id === "kitchen" && climate?.power
      ? Math.max(0.8, 1 + (72 - climate.humidity) / 52 + climate.flow * 0.17)
      : 1;
  return (
    roomAir *
    (a.at === "line" ? lineDrying(environment) : 1) *
    ((a.at === "line"
      ? l.air
        ? 1.85
        : 1
      : a.at === "home"
        ? p.id === "mat"
          ? 0.085
          : 0.19
        : 0) /
      p.seconds)
  );
}
export function dry(l, dt, climate, environment) {
  let changed = false;
  for (const p of linens) {
    const a = l.items[p.id];
    if (a.wet > 0) {
      a.wet = Math.max(0, a.wet - dt * rate(l, p, climate, environment));
      if (!a.wet) changed = true;
    }
  }
  l.floor = Math.max(0, l.floor - dt / 480);
  return changed;
}
export const nameOf = (j) => (j ? "Astra" : "我");
const names = {
  walk: "去取织物",
  lift: "取下并拢好",
  sink: "带到水盆旁",
  scrub: "浸水揉洗",
  wring: "拧去多余的水",
  carry: "带到阳台",
  lower: "放低晾衣夹",
  clip: "抖开，夹好两端",
  raise: "升回晾衣杆",
  unclip: "解开夹子",
  fold: "对齐边角叠好",
  back: "送回原处",
  put: "放回原处",
  away: "让开过道",
  held: "路被挡住，先拿稳",
};
export function laundryStep(v) {
  const p = linen(v.id);
  if (v.phase === "work") return p.use;
  if (v.phase === "walk" && v.origin === "line") return "去阳台收取";
  if (v.phase === "put" && p.id === "mat") return "铺平地垫";
  if (v.phase === "lift" && p.id === "mat") return "蹲下卷起地垫";
  return names[v.phase];
}
export function laundryLabel(s) {
  const v = s.laundry?.job;
  return v
    ? nameOf(v.maker) + " · " + linen(v.id).name + " · " + laundryStep(v)
    : s.laundryNote?.until > s.now
      ? s.laundryNote.text
      : "";
}
export function laundrySnapshot(s) {
  const l = laundry(s),
    v = l.job;
  return {
    air: l.air,
    volatile: l.volatile,
    floor: Math.ceil(l.floor * 100),
    last: l.last && { ...l.last },
    items: linens.map((p) => {
      const a = l.items[p.id],
        speed = rate(l, p, s.climate, s.realWorld?.data);
      return {
        id: p.id,
        name: p.name,
        ...a,
        wet: Math.ceil(a.wet * 100),
        dry: !a.wet,
        remaining: speed ? Math.ceil(a.wet / speed) : null,
      };
    }),
    job: v
      ? {
          actor: v.maker,
          id: v.id,
          action: v.action,
          phase: v.phase,
          held: v.held,
          tap: v.tap,
          cancelled: v.cancelled,
        }
      : null,
  };
}
export function laundryRequest(text) {
  const m = text
    .trim()
    .replace(/[，。？！!?,~～]+$/gu, "")
    .match(
      /^(我|你|她|Astra)?(?:去|来)?(洗好晾上|洗晒|洗一洗|洗|晾晒|晾|收下|收回|收|擦台面|擦手|吸干水迹)(白毛巾|毛巾|厨房巾|防滑地垫|地垫|衣服|衣物|短袖上衣|上衣)?$/i,
    );
  if (!m) return "";
  const p = ["衣服","衣物"].includes(m[3]) ? linen("shirt") :
    linens.find((a) => (m[3] ? a.name.endsWith(m[3]) : a.use === m[2]));
  if (!p || (!/^[洗晾收]/.test(m[2]) && p.use !== m[2])) return "";
  const action = /^洗/.test(m[2])
    ? "wash"
    : /^晾/.test(m[2])
      ? "hang"
      : /^收/.test(m[2])
        ? "collect"
        : "use";
  return "laundry:" + action + ":" + (!m[1] || m[1] === "我" ? 0 : 1) + ":" + p.id;
}
