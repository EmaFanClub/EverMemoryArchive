/** Managed HD0, without an installed library or visitor. The owner supplies Unix
 * seconds and commits the world atomically. Neither observation nor time selects
 * a new action; an elapsed lease only completes the one already chosen. */
import { matchesHD0Target } from "./hd0-actions.js";

const seats = ["sofaWindow", "sofaInner", "desk", "bed"];
const places: Record<string, string> = {
  sofaWindow: "沙发靠窗", sofaInner: "沙发内侧", desk: "书桌椅", bed: "床边",
  shelf: "书架和取书托", table: "茶几", night: "床头柜",
};
const land: Record<string, string> = {
  water_break: "table", night_on: "night", night_off: "night", sleep: "bed", game: "desk",
  music: "sofaWindow", drink: "sofaWindow", meal: "sofaWindow", brew: "table", cook: "table",
  clear: "table", laundry: "table", collect: "table", wash: "night", shower: "night",
};
const lamps = ["lamp_off", "lamp_dim", "lamp_bright"];
const curtains = ["curtain_auto", "curtain_open", "curtain_close"];
// Dose in ml, hours until dry.
const soil: Record<string, [number, number]> = {
  living: [180, 26], balcony: [150, 18], desk: [22, 82], shelf: [45, 32],
};
const pots = Object.keys(soil);
const spans: Record<string, number> = {
  water_break: 18, night_on: 5, night_off: 5, cook: 54, meal: 38, clear: 43, laundry: 45,
  collect: 25, wash: 31, shower: 55, sleep: 43200, music: 240, game: 1200,
  climate: 7, climate_off: 7, brew: 48, drink: 12,
};
for (const id of [...lamps, ...curtains]) spans[id] = 4;
for (const pot of pots) {
  spans["check_" + pot] = 18;
  spans["water_" + pot] = 51;
  spans["wipe_" + pot] = 32;
}
export const residentDurations = Object.freeze(spans);

type Lease = { id: string; start: number; end: number };
type Pair = [number, number]; // physical slots: visitor, resident. No visitor is inferred.
type Pot = { wet: number; dose: number; dust: number; checked: number };
type Dwelling = {
  v: 1; rev: number; current: Lease | null;
  last: (Lease & { at: number; status: "completed" | "cancelled" }) | null;
  kitchen: "clean" | "served" | "dirty"; plates?: Pair; chef?: number | null;
  bites?: number; handoffs?: { dishes?: { at: number; rev: number } };
  tea: number; cups?: Pair; sips?: Pair; night: boolean; water: number; washAt: number; showerAt: number;
  linen: "basket" | "hanging" | "putAway"; dryAt: number; climate: boolean;
  lamp: number; curtain: number; rested: number; played: number; record: number;
  pots: Record<string, Pot>;
};
export type ResidentWorld = {
  habitat: {
    v: 1; at: string; revision: number; hand: null; mounted: null; layout?: number; vase: boolean;
    bins: { table: never[]; tray: never[]; night: never[]; sofa?: never[] }; marks: Record<string, never>;
  };
  dwelling: Dwelling;
};

const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
const timestamp = (n: number) => natural(n) && n <= 253402300799; // through 9999-12-31
export function newResident(now: number): ResidentWorld {
  if (!timestamp(now)) throw Error("invalid clock");
  return {
    habitat: { v: 1, at: "sofaWindow", revision: 0, hand: null, mounted: null, layout: 0, vase: false,
      bins: { table: [], tray: [], night: [], sofa: [] }, marks: {} },
    dwelling: { v: 1, rev: 0, current: null, last: null, kitchen: "clean", tea: 0, night: false,
      water: 0, washAt: 0, showerAt: 0, linen: "basket", dryAt: 0, climate: false, lamp: 2,
      curtain: 0, rested: 0, played: 0, record: 0,
      pots: Object.fromEntries(pots.map(k => [k, { wet: k === "desk" ? now : 0, dose: 0, dust: 0, checked: 0 }])) },
  };
}

// Legacy snapshots carry just the kitchen and tea flags. Never synthesize a sip.
function plates(w: Dwelling): Pair {
  return w.plates ?? (w.kitchen === "served" ? [1, 1] : w.kitchen === "dirty" ? [2, 2] : [0, 0]);
}
function cups(w: Dwelling): Pair { return w.cups ?? [0, w.tea ? 150 : 0]; }
function percent(n: number) {
  // Preserve ties-to-even at the HD0 offer thresholds.
  const lo = Math.floor(n);
  return Math.max(0, Math.min(100, n - lo === 0.5 && lo % 2 === 0 ? lo : Math.round(n)));
}
function levels(w: Dwelling, now: number) {
  const out: Record<string, Pair> = {};
  for (const k of pots) {
    const { wet, dust } = w.pots[k];
    out[k] = [wet ? percent(100 * (1 - (now - wet) / (3600 * soil[k][1]))) : 0,
      dust ? percent(100 * (now - dust) / (94 * 3600)) : 87];
  }
  return out;
}
function choices(w: Dwelling, now: number, moistureDust = levels(w, now)) {
  const sides = plates(w);
  const ids = ["rest", "move", "sleep", "game", "music", w.climate ? "climate_off" : "climate",
    cups(w)[1] ? "drink" : "brew"];
  if (!sides[1] && !sides.includes(2)) ids.push("cook");
  if (sides[1] === 1) ids.push("meal");
  if (sides.includes(2)) ids.push("clear");
  if (w.linen === "basket") ids.push("laundry");
  if (w.linen === "hanging" && now >= w.dryAt) ids.push("collect");
  ids.push(...lamps.filter(id => id !== lamps[w.lamp]), ...curtains.filter(id => id !== curtains[w.curtain]));
  for (const k of pots) {
    const [wet, dust] = moistureDust[k];
    ids.push("check_" + k);
    if (wet < 45) ids.push("water_" + k);
    if (dust >= 50) ids.push("wipe_" + k);
  }
  ids.push(w.night ? "night_off" : "night_on");
  if (!w.water || now - w.water >= 300) ids.push("water_break");
  if (!w.washAt || now - w.washAt > 1800) ids.push("wash");
  if (!w.showerAt || now - w.showerAt > 3600) ids.push("shower");
  return ids;
}

function validLease(j: Lease) {
  return j && typeof j.id === "string" && Object.hasOwn(spans, j.id) && timestamp(j.start) && timestamp(j.end) &&
    j.end - j.start >= Math.min(60, spans[j.id]) && j.end - j.start <= spans[j.id];
}
function validate({ habitat: h, dwelling: w }: ResidentWorld, now: number) {
  const { table, tray, night, sofa = [] } = h.bins;
  if (!timestamp(now) || h.v !== 1 || typeof h.at !== "string" || !Object.hasOwn(places, h.at) ||
      h.hand !== null || h.mounted !== null || (h.layout !== undefined && !natural(h.layout)) ||
      Object.keys(h.bins).some(k => !["table", "tray", "night", "sofa"].includes(k)) ||
      ![table, tray, night, sofa].every(pile => Array.isArray(pile) && !pile.length) ||
      w.v !== 1 || ![h.revision, w.rev, w.dryAt, w.water, w.washAt, w.showerAt, w.rested,
        w.played, w.record].every(natural) || ![w.climate, w.night].every(x => typeof x === "boolean") ||
      ![w.lamp, w.curtain].every(x => natural(x) && x <= 2) || ![0, 1].includes(w.tea) ||
      !["clean", "served", "dirty"].includes(w.kitchen) || !["basket", "hanging", "putAway"].includes(w.linen) ||
      ![plates(w), cups(w), w.sips ?? [0, 0]].every(p => Array.isArray(p) && p.length === 2 && p.every(natural)) ||
      plates(w).some(x => x > 2) || cups(w).some(x => x > 150) ||
      !pots.every(k => {
        const p = w.pots[k];
        return [p.wet, p.dose, p.dust, p.checked].every(natural);
      })) throw Error("invalid resident");
  const { current, last } = w;
  if (current !== null && (!validLease(current) || !choices(w, current.start).includes(current.id)))
    throw Error("invalid lease");
  if (last !== null && (!validLease(last) || !timestamp(last.at) ||
      (last.status === "completed" ? last.at !== last.end :
        last.status !== "cancelled" || last.at < last.start || last.at > last.end)))
    throw Error("invalid receipt");
}

export function residentView(world: ResidentWorld, now: number) {
  validate(world, now);
  const { habitat: h, dwelling: w } = world;
  const j = w.current, moistureDust = levels(w, now);
  const [otherPlate, myPlate] = plates(w), [otherCupMl, myCupMl] = cups(w);
  return {
    allowed: j ? [] : choices(w, now, moistureDust),
    habitat: { at: h.at, places: { ...places }, seats: [...seats], near: [], hand: null,
      heldTitle: null, currentSource: null, lastPageRead: false, hasNext: false, revision: h.revision },
    home: { nowDoing: j?.id ?? null, remaining: j ? Math.max(0, j.end - now) : 0,
      kitchen: w.kitchen, myPlate, otherPlate, tea: w.tea, myCupMl, otherCupMl,
      linen: w.linen, dryIn: Math.max(0, w.dryAt - now), bedLamp: w.night,
      lastWater: w.water || null, air: w.climate, lamp: w.lamp, curtain: w.curtain,
      moistureDust, last: w.last?.id ?? null },
  };
}

export function beginResident(world: ResidentWorld, plan: unknown, now: number): void {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw Error("invalid plan");
  const { action, revision, seconds, to, target } = plan as Record<string, unknown>;
  const { habitat: h, dwelling: w } = world;
  if (revision !== h.revision || typeof seconds !== "number" || !natural(seconds) ||
      seconds < 60 || seconds > 43200) throw Error("invalid revision or interval");
  const destination = to == null || to === "" ? undefined : to;
  if (typeof action !== "string" || !residentView(world, now).allowed.includes(action) ||
      (destination !== undefined && (typeof destination !== "string" || !Object.hasOwn(places, destination) ||
        (action !== "move" && action !== "rest"))) ||
      (action === "move" && (!destination || destination === h.at)) ||
      !matchesHD0Target({ habitat: h }, action, target, undefined, destination)) throw Error("invalid action");
  if (action === "move" || action === "rest") {
    h.at = destination ?? h.at;
  } else {
    const end = now + Math.min(seconds, spans[action]);
    if (!timestamp(end)) throw Error("invalid deadline");
    w.current = { id: action, start: now, end };
    w.rev++;
  }
  h.revision++;
}

function apply(w: Dwelling, { id, start, end }: Lease) {
  if (id === "water_break") w.water = end;
  else if (id === "night_on" || id === "night_off") w.night = id === "night_on";
  else if (id === "cook" || id === "meal" || id === "clear") {
    const [other, own] = plates(w);
    // Preserve the provenance of a serving on the table, not evidence of
    // anyone being present, accepting a meal or eating with the resident.
    if (id === "cook") {
      w.chef = other || own ? null : 1;
      if (!other) (w.handoffs ??= {}).dishes = { at: end, rev: w.rev + 1 };
    }
    w.plates = id === "cook" ? [other || 1, own || 1] :
      id === "meal" ? [other, 2] : [other === 2 ? 0 : other, own === 2 ? 0 : own];
    if (!w.plates[0]) delete w.handoffs?.dishes;
    if (w.plates[0] !== 1 || other !== 1) delete w.bites;
    if (!w.plates.some(Boolean)) delete w.chef;
    w.kitchen = w.plates.includes(1) ? "served" : w.plates.includes(2) ? "dirty" : "clean";
  } else if (id === "brew" || id === "drink") {
    w.tea = id === "brew" ? 1 : 0;
    w.cups = [cups(w)[0], w.tea * 150];
    w.sips = [w.sips?.[0] ?? 0, w.tea ? 0 : end];
  } else if (id === "laundry") {
    w.linen = "hanging";
    w.dryAt = end + 5400;
  } else if (id === "collect") {
    w.linen = "putAway";
    w.dryAt = 0;
  } else if (id === "wash") w.washAt = end;
  else if (id === "shower") {
    w.showerAt = end;
    if (w.linen === "putAway") w.linen = "basket";
  } else if (id === "sleep") w.rested += end - start;
  else if (id === "game") w.played += end - start;
  else if (id === "music") w.record += end - start;
  else if (id === "climate" || id === "climate_off") w.climate = id === "climate";
  else if (lamps.includes(id)) w.lamp = lamps.indexOf(id);
  else if (curtains.includes(id)) w.curtain = curtains.indexOf(id);
  else {
    const [verb, k] = id.split("_");
    const pot = w.pots[k];
    if (verb === "water") { pot.wet = end; pot.dose = soil[k][0]; }
    if (verb === "wipe") pot.dust = end;
    pot.checked = end;
  }
}

export function finishResident(world: ResidentWorld, now: number): boolean {
  validate(world, now);
  const { habitat: h, dwelling: w } = world;
  const j = w.current;
  if (!j || now < j.end) return false;
  apply(w, j);
  h.at = land[j.id] ?? h.at;
  w.last = { ...j, at: j.end, status: "completed" };
  w.current = null;
  w.rev++;
  h.revision++;
  return true;
}
