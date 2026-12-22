/** HD0's object world, shared by standalone homes and managed residents. The owner supplies Unix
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
  music: "sofaWindow", drink: "sofaWindow", meal: "sofaWindow", brew: "table", refill: "table", cook: "table",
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
// Keep the standalone journal's original action order.
for (const modes of [lamps, curtains]) for (const id of [modes[1], modes[2], modes[0]]) spans[id] = 4;
for (const pot of pots) {
  spans["check_" + pot] = 18;
  spans["water_" + pot] = 51;
  spans["wipe_" + pot] = 32;
}
export const residentDurations = Object.freeze(spans);
// Refill requires a real visitor interaction. A managed solo host never offers it.
const durations: Readonly<Record<string, number>> = Object.freeze({ ...spans, refill: 9 });

type Lease = { id: string; start: number; end: number; origin?: string; key?: number | null; topped?: boolean };
type Pair = [number, number]; // physical slots: visitor, resident. No visitor is inferred.
type Pot = { wet: number; dose: number; dust: number; checked: number };
type Dwelling = {
  v: 1; rev: number; current: Lease | null;
  last: (Lease & { at: number; status: "completed" | "cancelled" }) | null;
  kitchen: "clean" | "served" | "dirty"; plates?: Pair; chef?: number | null;
  bites?: number; handoffs?: Partial<Record<"tea" | "dishes", { at: number; rev: number }>>;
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
function bites(w: Dwelling) { return plates(w)[0] === 1 ? w.bites ?? 0 : 0; }
function canWithdraw(w: Dwelling) {
  return w.chef === 0 && w.plates?.every(n => n === 1) && !bites(w);
}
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
type Side = 0 | 1; // visitor, resident
function shared(w: Dwelling, now: number, who: Side, withVisitor: boolean, moistureDust = levels(w, now)) {
  const ids = [w.climate ? "climate_off" : "climate"];
  const amounts = cups(w), j = w.current;
  if (who || j?.id !== "refill") ids.push(amounts[who] ? "drink" : "brew");
  if (withVisitor) {
    const other = 1 - who, recent = w.sips?.[other];
    const drinking = !who && j?.id === "drink" && j.start <= now && now < j.end && !j.topped;
    if (drinking || (amounts[other] < 150 && recent && recent <= now && now - recent < 1200))
      ids.push("refill");
  }
  const sides = plates(w);
  if (!sides[who] && !sides.includes(2)) ids.push("cook");
  if (sides[who] === 1) ids.push("meal");
  if (sides.includes(2) || (!who && canWithdraw(w))) ids.push("clear");
  if (w.linen === "basket") ids.push("laundry");
  if (w.linen === "hanging" && now >= w.dryAt) ids.push("collect");
  ids.push(...lamps.filter(id => id !== lamps[w.lamp]), ...curtains.filter(id => id !== curtains[w.curtain]));
  for (const k of pots) {
    const [wet, dust] = moistureDust[k];
    ids.push("check_" + k);
    if (wet < 45) ids.push("water_" + k);
    if (dust >= 50) ids.push("wipe_" + k);
  }
  return ids;
}

function resource(skill: string) {
  if (["cook", "meal", "clear"].includes(skill)) return "kitchen";
  if (skill === "collect" || skill === "laundry") return "laundry";
  const [verb, pot] = skill.split("_");
  return ["check", "wipe", "water"].includes(verb) ? pot : verb;
}

function visitor(w: Dwelling, now: number, moistureDust = levels(w, now)) {
  const job = w.current?.id;
  return shared(w, now, 0, true, moistureDust).filter(id => !job || resource(id) !== resource(job) ||
    (job === "meal" && id === "meal") || (["brew", "drink"].includes(job) && ["brew", "drink"].includes(id)));
}

function choices(w: Dwelling, now: number, withVisitor = false, moistureDust = levels(w, now)) {
  const ids = ["sleep", "game", "music", ...shared(w, now, 1, withVisitor, moistureDust)];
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

function summary(w: Dwelling, now: number, moistureDust = levels(w, now)) {
  const j = w.current, at = Math.trunc(now);
  const [otherPlate, myPlate] = plates(w), [otherCupMl, myCupMl] = cups(w);
  return { nowDoing: j?.id ?? null, remaining: j ? Math.max(0, j.end - at) : 0,
    kitchen: w.kitchen, myPlate, otherPlate, tea: w.tea, myCupMl, otherCupMl,
    linen: w.linen, dryIn: Math.max(0, w.dryAt - at), bedLamp: w.night,
    lastWater: w.water || null, air: w.climate, lamp: w.lamp, curtain: w.curtain,
    moistureDust, last: w.last?.id ?? null };
}

export function residentView(world: ResidentWorld, now: number) {
  validate(world, now);
  const { habitat: h, dwelling: w } = world;
  const moistureDust = levels(w, now);
  return {
    allowed: w.current ? [] : ["rest", "move", ...choices(w, now, false, moistureDust)],
    habitat: { at: h.at, places: { ...places }, seats: [...seats], near: [], hand: null,
      heldTitle: null, currentSource: null, lastPageRead: false, hasNext: false, revision: h.revision },
    home: summary(w, now, moistureDust),
  };
}

function beginLease(w: Dwelling, id: string, now: number, seconds: number, trace?: Pick<Lease, "origin" | "key">) {
  const start = Math.trunc(now);
  const end = start + Math.max(1, Math.min(Math.trunc(seconds), durations[id]));
  if (!timestamp(start) || !timestamp(end)) throw RangeError("invalid deadline");
  w.current = { id, start, end, ...trace };
  w.rev++;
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
    beginLease(w, action, now, seconds);
  }
  h.revision++;
}

function delivered(w: Dwelling, item: "dishes" | "tea", at: number) {
  (w.handoffs ??= {})[item] = { at: Math.trunc(at), rev: w.rev + 1 };
}

function apply(w: Dwelling, { id, start, end, topped }: Lease, who: Side) {
  if (id === "water_break") w.water = end;
  else if (id === "night_on" || id === "night_off") w.night = id === "night_on";
  else if (id === "cook" || id === "meal" || id === "clear") {
    const [guest, own] = plates(w);
    const sides: Pair = [guest, own];
    // Preserve the provenance of a serving on the table, not evidence of
    // anyone being present, accepting a meal or eating with the resident.
    if (id === "cook") {
      w.chef = guest || own ? null : who;
      if (who && !guest) delivered(w, "dishes", end);
      sides[0] ||= 1;
      sides[1] ||= 1;
    } else if (id === "meal") {
      if (sides[who] !== 1) throw RangeError("missing serving");
      sides[who] = 2;
      if (!who) delete w.handoffs?.dishes;
    } else {
      // Leave a saved serving intact unless its visitor chef explicitly
      // withdraws the entire untouched batch.
      const withdraw = !who && canWithdraw(w);
      if (guest === 2 || withdraw) sides[0] = 0;
      if (own === 2 || withdraw) sides[1] = 0;
      if (!sides[0]) delete w.handoffs?.dishes;
    }
    if (sides[0] !== 1 || guest !== 1) delete w.bites;
    if (!sides.some(Boolean)) delete w.chef;
    w.plates = sides;
    w.kitchen = sides.includes(1) ? "served" : sides.includes(2) ? "dirty" : "clean";
  } else if (id === "brew" || id === "drink" || id === "refill") {
    const amounts: Pair = [...cups(w)], sips: Pair = [...(w.sips ?? [0, 0])];
    if (id === "refill") {
      if (who) delivered(w, "tea", end);
      if (!who && w.current?.id === "drink") w.current.topped = true;
      amounts[1 - who] = 150;
      sips[1 - who] = 0;
    } else {
      if (!who) delete w.handoffs?.tea;
      if (id === "drink") {
        amounts[who] = who ? (topped ? 150 : 0) : Math.max(0, amounts[who] - 50);
        sips[who] = end;
      } else {
        amounts[who] = 150;
        sips[who] = 0;
      }
    }
    w.cups = amounts;
    w.sips = sips;
    w.tea = Number(!!amounts[1]);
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

function finishLease(w: Dwelling, now: number, cancel: boolean) {
  const j = w.current;
  if (!j || (!cancel && now < j.end)) return null;
  if (!Object.hasOwn(durations, j.id)) throw RangeError("unknown lease");
  if (!cancel) apply(w, j, 1);
  w.last = { ...j, at: cancel ? Math.trunc(now) : j.end, status: cancel ? "cancelled" : "completed" };
  w.current = null;
  w.rev++;
  return { dwelling: w, landing: cancel ? null : land[j.id] ?? null };
}

export function finishResident(world: ResidentWorld, now: number): boolean {
  validate(world, now);
  const result = finishLease(world.dwelling, now, false);
  if (!result) return false;
  const h = world.habitat;
  h.at = result.landing ?? h.at;
  h.revision++;
  return true;
}

// These owners can have books, a visitor and short leases. They pass only
// whether a hand is occupied, not a full library, title, page or account.
function available(w: Dwelling, now: number, held: boolean, moistureDust = levels(w, now)) {
  return w.current || held ? [] : choices(w, now, true, moistureDust);
}

function project(w: Dwelling, now: number, held: boolean) {
  const j = w.current, readings = levels(w, now);
  return { v: 1, rev: w.rev, night: w.night, active: j ? [j.id, j.start, j.end] : null,
    state: [["clean", "served", "dirty"].indexOf(w.kitchen), w.tea, Number(w.linen === "hanging"),
      Number(w.climate), w.lamp, w.curtain], plants: Object.values(readings),
    available: available(w, now, held, readings), cups: cups(w), plates: plates(w), bites: bites(w),
    visitor: visitor(w, now, readings) };
}

// Compare both versions at the same instant. Ambient drying and time passing
// must not create a fresh interaction for the resident's attention window.
function facts(w: Dwelling, now: number) {
  const [guest, own] = cups(w), [otherPlate, myPlate] = plates(w);
  const rows: [string, string, number][] = [
    ["tea", "otherCupMl", guest], ["tea", "myCupMl", own], ["tea", "topped", Number(!!w.current?.topped)],
    ["dishes", "guestPlate", otherPlate], ["dishes", "residentPlate", myPlate],
    ["rack", "hanging", Number(w.linen === "hanging")], ["lamp", "level", w.lamp],
    ["curtain", "position", w.curtain], ["cooler", "power", Number(w.climate)],
  ];
  for (const [pot, [wet, dust]] of Object.entries(levels(w, now))) {
    rows.push(["plant." + pot, "moisture", wet], ["plant." + pot, "dust", dust]);
  }
  return rows;
}

function deltas(previous: Dwelling, w: Dwelling, now: number) {
  const prior = facts(previous, now);
  return facts(w, now).flatMap(([fixture, field, after], i) => {
    const before = prior[i][2];
    return before === after ? [] : [{ fixture, field, before, after, consumable: field === "otherCupMl" }];
  });
}

// Visitor writes touch object state only. A partial bite cannot be bypassed
// with a legacy whole-meal write or made to look like a finished handoff.
function serve(w: Dwelling, now: number, skill: string, bite?: number) {
  if (bite !== undefined && (skill !== "meal" || !natural(bite) || bite < 1 || bite > 4)) return null;
  if (!visitor(w, now).includes(skill)) return null;
  if (bite !== undefined && bite !== bites(w) + 1) return null;
  if (bite === undefined && skill === "meal" && bites(w)) return null;
  const pulse = bite === undefined || bite === 4;
  const t = Math.trunc(now);
  if (pulse) apply(w, { id: skill, start: t, end: t }, 0);
  else w.bites = bite;
  w.rev++;
  return { dwelling: w, pulse };
}

/** Private owner protocol. Never import the standalone library or infer a visitor. */
export function residentCommand(input: any) {
  const w: Dwelling = input.dwelling;
  const { now, held, skill } = input;
  switch (input.op) {
    case "catalog": return { durations, land, lamps, curtains, soil };
    case "initial": return newResident(Math.trunc(now)).dwelling;
    case "cups": return cups(w);
    case "plates": return plates(w);
    case "bites": return bites(w);
    case "levels": return levels(w, now);
    case "choices": return available(w, now, held);
    case "visitor": return visitor(w, now);
    case "shared": return shared(w, now, input.who, true);
    case "resource": return resource(skill);
    case "summary": return summary(w, now);
    case "project": return project(w, now, held);
    case "deltas": return deltas(input.previous, w, now);
    case "responses": {
      if (!input.resting) return [];
      const changed = new Set(input.changed);
      return available(w, now, held).filter(k => changed.has(k === "refill" ? "tea" : k));
    }
    case "serve": return serve(w, now, skill, input.bite);
    case "shared-tea": {
      if (w.current) throw RangeError("busy");
      const end = Math.trunc(now);
      apply(w, { id: "brew", start: end, end }, 1);
      apply(w, { id: "refill", start: end, end }, 1);
      w.rev++;
      return w;
    }
    case "studio": {
      if (input.next - now < 3) return "busy";
      if (input.stale) return "stale";
      if (skill === "break_activity") return w.current && w.current.end > now ? null : "stale";
      if (!available(w, now, held).includes(skill)) return "stale";
      return input.next - Math.trunc(now) < Math.min(60, durations[skill]) ? "busy" : null;
    }
    case "apply": {
      if (!Object.hasOwn(durations, input.job.id) || ![0, 1].includes(input.who))
        throw RangeError("invalid effect");
      apply(w, input.job, input.who);
      return w;
    }
    case "begin": {
      if (!available(w, now, held).includes(skill)) throw RangeError("unavailable");
      const { origin, key } = input;
      const seconds = input.next !== undefined ? Math.min(input.next - Math.trunc(now), 600) : input.seconds;
      beginLease(w, skill, now, seconds, { origin, key });
      return w;
    }
    case "finish": return finishLease(w, now, input.cancel);
    default: throw TypeError("unknown world command");
  }
}
