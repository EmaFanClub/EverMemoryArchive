import { plots, potFor, capacity, moistureAt } from "./plant-layout.mjs";

// Save observations and just the work actually done. No actors, paths or
// running jobs in storage; rehearsals run against a fresh isolated garden.
const key = "hd0.plants.v1";
const bound = (n, max = 1) => (Number.isFinite(n) ? Math.max(0, Math.min(n, max)) : 0);
const who = (n) => (n === 0 || n === 1 ? n : null);
function age(p, item, hours) {
  item.wet = bound(item.wet - hours / p.hours);
  item.dust = bound(item.dust + hours / 94);
}
export function garden(s) {
  if (s.plants) return s.plants;
  let old = null,
    volatile = false;
  if (!s.rehearsal)
    try {
      old = JSON.parse(globalThis.localStorage?.getItem(key) ?? "null");
    } catch {
      volatile = true;
    }
  const pots = {};
  for (const p of plots) {
    const data = old?.pots?.[p.id];
    const item = (pots[p.id] = {
      wet: p.id === "desk" ? 0.78 : 0,
      dust: 0.87,
      checkedBy: null,
      wateredBy: null,
      wipedBy: null,
    });
    if (data && Number.isFinite(data.wet) && Number.isFinite(data.dust)) {
      Object.assign(item, {
        wet: bound(data.wet),
        dust: bound(data.dust),
        checkedBy: who(data.checkedBy),
        wateredBy: who(data.wateredBy),
        wipedBy: who(data.wipedBy),
      });
      age(p, item, bound((Date.now() - old.saved) / 3600000, 100));
    }
  }
  return (s.plants = { pots, ml: bound(old?.ml, capacity), job: null, last: null, volatile });
}
export function agePlants(s, dt) {
  const v = s.plants;
  if (!v) return;
  for (const p of plots) age(p, v.pots[p.id], dt / 3600);
}
export function saveGarden(s) {
  if (s.rehearsal) return;
  const v = s.plants;
  try {
    globalThis.localStorage?.setItem(
      key,
      JSON.stringify({ saved: Date.now(), pots: v.pots, ml: v.ml }),
    );
  } catch {
    v.volatile = true;
  }
}
export const moist = (item) => item.wet >= moistureAt;
export const clean = (item) => item.dust < 0.5;
const labels = {
  walk: "走到花盆旁",
  test: "查看盆土和叶面",
  wipe: "轻拭叶片",
  fetch: "去阳台取壶",
  lift: "提起浇水壶",
  tap: "去厨房接水",
  fill: "给壶接水",
  carry: "把水壶提过来",
  pour: "沿盆边浇水",
  return: "送回阳台",
  park: "放好浇水壶",
  away: "让开花盆",
  held: "路被挡住，等过道空出来",
};
export const plantStep = (v) =>
  v.cancelled && !["held", "return", "park", "away"].includes(v.phase)
    ? "停下，收好工具"
    : labels[v.phase];
export const actorName = (j) => (j ? "Astra" : "我");
export function plantLabel(s) {
  const v = s.plants?.job;
  if (v) return actorName(v.maker) + " · " + potFor(v.id).where + " · " + plantStep(v);
  return s.plantNote?.until > s.now ? s.plantNote.text : "";
}
export function plantSnapshot(s) {
  const { pots, ml, job: v, last, volatile } = garden(s);
  return {
    canMl: Math.round(ml),
    volatile,
    last: last && { ...last },
    pots: plots.map(({ id, name, where }) => {
      const item = pots[id];
      return {
        id,
        name,
        where,
        moist: moist(item),
        clean: clean(item),
        checkedBy: item.checkedBy,
        wateredBy: item.wateredBy,
        wipedBy: item.wipedBy,
      };
    }),
    job: v
      ? {
          id: v.id,
          actor: v.maker,
          phase: v.phase,
          action: v.action,
          holding: v.held,
          tap: v.tap,
          pouring: v.pouring,
          ml: Math.round(v.ml),
          cancelled: v.cancelled,
        }
      : null,
  };
}
export function plantRequest(text) {
  const m = text
    .replace(/[，。？！!?,~～\s]+$/gu, "")
    .match(
      /^(我|你|她|Astra)?(?:去|来)?(照顾|照料|检查|看看|浇水|擦叶|给)(客厅|书桌|阳台|书架)(?:上|里)?的?(绿萝|植物|多肉|龟背竹|盆栽|花)(浇水|擦叶子?)?$/i,
    );
  if (!m || (m[2] === "给" && !m[5])) return "";
  const plot = plots.find((p) => p.where === m[3]);
  if (!plot || ![plot.name, "植物", "盆栽", "花"].includes(m[4])) return "";
  const id = plot.id,
    verb = m[5] ?? m[2];
  return (
    "plant:" +
    (/浇/.test(verb) ? "water" : /擦/.test(verb) ? "wipe" : /看|检/.test(verb) ? "check" : "care") +
    ":" +
    (!m[1] || m[1] === "我" ? 0 : 1) +
    ":" +
    id
  );
}
