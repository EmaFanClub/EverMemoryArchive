/** HD0's object world for managed residents. The owner supplies Unix
 * seconds and commits the world atomically. Neither observation nor time selects
 * a new action; an elapsed lease only completes the one already chosen. */
import { hd0Durations as durations, hd0Objects, hd0Shared, hd0SkillObject } from "./hd0-actions.ts";
export { durations };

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

// Changes and receipts refer to the same observable object.
// Cooking and clearing change the dishes, not the stove or sink. The two
// cups have independent users even though they share a fixture.
const effects = new Map(hd0Shared.map(({ id }) =>
  [id, id === "cook" || id === "clear" ? "dishes" : hd0SkillObject(id)!.id]));
effects.set("tea", "tea"); // a separately confirmed shared serving
export const effectTargets: ReadonlySet<string> = new Set(effects.values());
const cupField = new Map([["brew", "myCupMl"], ["drink", "myCupMl"], ["refill", "otherCupMl"]]);
const oneHand = new Set([...hd0Objects.map(d => d.id), "climate", "climate_off", "night_on", "night_off",
  ...pots.map(k => "check_" + k)]);

export function effect(skill: unknown) {
  return typeof skill === "string" ? effects.get(skill) ?? null : null;
}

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
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
const timestamp = (n: number) => natural(n) && n <= 253402300799; // through 9999-12-31
export function initial(time: number): Dwelling {
  const now = Math.trunc(time);
  if (!timestamp(now)) throw Error("invalid clock");
  return { v: 1, rev: 0, current: null, last: null, kitchen: "clean", tea: 0, night: false,
      water: 0, washAt: 0, showerAt: 0, linen: "basket", dryAt: 0, climate: false, lamp: 2,
      curtain: 0, rested: 0, played: 0, record: 0,
      pots: Object.fromEntries(pots.map(k => [k, { wet: k === "desk" ? now : 0, dose: 0, dust: 0, checked: 0 }])) };
}

// Legacy snapshots carry just the kitchen and tea flags. Never synthesize a sip.
export function plates(w: Dwelling): Pair {
  return w.plates ?? (w.kitchen === "served" ? [1, 1] : w.kitchen === "dirty" ? [2, 2] : [0, 0]);
}
export function cups(w: Dwelling): Pair { return w.cups ?? [0, w.tea ? 150 : 0]; }
function bites(w: Dwelling) { return plates(w)[0] === 1 ? w.bites ?? 0 : 0; }
function canWithdraw(w: Dwelling) {
  return w.chef === 0 && w.plates?.every(n => n === 1) && !bites(w);
}
function percent(n: number) {
  // Preserve ties-to-even at the HD0 offer thresholds.
  const lo = Math.floor(n);
  return Math.max(0, Math.min(100, n - lo === 0.5 && lo % 2 === 0 ? lo : Math.round(n)));
}
export function levels(w: Dwelling, now: number) {
  const out: Record<string, Pair> = {};
  for (const k of pots) {
    const { wet, dust } = w.pots[k];
    out[k] = [wet ? percent(100 * (1 - (now - wet) / (3600 * soil[k][1]))) : 0,
      dust ? percent(100 * (now - dust) / (94 * 3600)) : 87];
  }
  return out;
}
type Side = 0 | 1; // visitor, resident
// The paired room UI projects its controls; an actor request checks only
// the named operation. Both paths use these same object and occupancy rules.
function canShare(w: Dwelling, id: string, now: number, who: Side, readings: ReturnType<typeof levels>) {
  switch (id) {
    case "climate": return !w.climate;
    case "climate_off": return w.climate;
    case "drink": return !!cups(w)[who];
    case "brew": return !cups(w)[who];
    case "refill": {
      // Brewing or topping up clears this serving's sip, not a clock tick.
      const j = w.current, other = 1 - who, tasted = w.sips?.[other];
      return (!who && j?.id === "drink" && j.start <= now && now < j.end && !j.topped) ||
        (cups(w)[other] < 150 && !!tasted && tasted <= now);
    }
    case "cook": return !plates(w)[who] && !plates(w).includes(2);
    case "meal": return plates(w)[who] === 1;
    case "clear": return plates(w).includes(2) || (!who && canWithdraw(w));
    case "laundry": return w.linen === "basket";
    case "collect": return w.linen === "hanging" && now >= w.dryAt;
  }
  if (lamps.includes(id)) return id !== lamps[w.lamp];
  if (curtains.includes(id)) return id !== curtains[w.curtain];
  const [verb, pot] = id.split("_");
  if (!pots.includes(pot)) return false;
  const [wet, dust] = readings[pot];
  return verb === "check" || (verb === "water" && wet < 45) || (verb === "wipe" && dust >= 50);
}

const shared = ["climate", "climate_off", "drink", "brew", "refill", "cook", "meal", "clear",
  "laundry", "collect", ...lamps, ...curtains, ...pots.flatMap(k => ["check_" + k, "water_" + k, "wipe_" + k])];
function canVisit(w: Dwelling, id: string, now: number, readings: ReturnType<typeof levels>) {
  if (!Object.hasOwn(durations, id) || !canShare(w, id, now, 0, readings)) return false;
  const job = w.current?.id;
  if (!job || effect(id) !== effect(job)) return true;
  // Independent servings do not contend for the same plate or cup.
  if (effect(job) === "tea") return job === "drink" ||
    (cupField.get(job) === "myCupMl" && cupField.get(id) === "myCupMl");
  return job === "meal" && id === "meal";
}

export function can(w: Dwelling, id: string, now: number, held: boolean, readings = levels(w, now)) {
  if (w.current || !Object.hasOwn(durations, id) || (held && !oneHand.has(id))) return false;
  switch (id) {
    case "sleep": case "game": case "music": return true;
    case "night_on": return !w.night;
    case "night_off": return w.night;
    case "water_break": return !w.water || now - w.water >= 300;
    case "wash": return !w.washAt || now - w.washAt > 1800;
    case "shower": return !w.showerAt || now - w.showerAt > 3600;
    default: return canShare(w, id, now, 1, readings);
  }
}

const controls = ["sleep", "game", "music", ...shared, "night_on", "night_off", "water_break", "wash", "shower"];
export function choices(w: Dwelling, now: number, held: boolean, readings = levels(w, now)) {
  return controls.filter(id => can(w, id, now, held, readings));
}

// Physical leases have a minimum duration, unrelated to the next actor turn.
// Text-only turns cannot handle the visitor's belongings.
export function fits(id: string, now: number, next: number) {
  return next - Math.trunc(now) >= Math.min(60, durations[id]);
}
export function local(id: string) {
  return Object.hasOwn(durations, id) && cupField.get(id) !== "otherCupMl";
}

function validLease(j: Lease) {
  return j && typeof j.id === "string" && Object.hasOwn(durations, j.id) && timestamp(j.start) && timestamp(j.end) &&
    fits(j.id, j.start, j.end) && j.end - j.start <= durations[j.id];
}

export function validate(w: Dwelling, now: number, held = false) {
  if (!timestamp(Math.trunc(now)) || w.v !== 1 || ![w.rev, w.dryAt, w.water, w.washAt, w.showerAt, w.rested,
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
  if (current !== null) {
    // Leases store whole seconds. An interactive choice may have crossed
    // a strict cooldown boundary within the recorded start second.
    const inWindow = (at: number) => can({ ...w, current: null }, current.id, at, held);
    if (!validLease(current) || !(inWindow(current.start) || inWindow(current.start + .999)))
      throw Error("invalid lease");
  }
  if (last !== null && (!validLease(last) || !timestamp(last.at) ||
      (last.status === "completed" ? last.at !== last.end :
        last.status !== "cancelled" || last.at < last.start || last.at > last.end)))
    throw Error("invalid receipt");
}

export function summary(w: Dwelling, now: number, moistureDust = levels(w, now)) {
  const j = w.current, at = Math.trunc(now);
  const [otherPlate, myPlate] = plates(w), [otherCupMl, myCupMl] = cups(w);
  return { nowDoing: j?.id ?? null, remaining: j ? Math.max(0, j.end - at) : 0,
    kitchen: w.kitchen, myPlate, otherPlate, tea: w.tea, myCupMl, otherCupMl,
    linen: w.linen, dryIn: Math.max(0, w.dryAt - at), bedLamp: w.night,
    lastWater: w.water || null, air: w.climate, lamp: w.lamp, curtain: w.curtain,
    moistureDust, last: w.last?.id ?? null };
}

export function begin(w: Dwelling, id: string, now: number, seconds: number, held: boolean,
                      trace: Pick<Lease, "origin" | "key">) {
  if (!can(w, id, now, held)) throw RangeError("unavailable");
  const start = Math.trunc(now);
  const end = start + Math.min(Math.trunc(seconds), durations[id]);
  const job = { id, start, end, origin: trace.origin, key: trace.key };
  if (!validLease(job)) throw RangeError("invalid deadline");
  w.current = job;
  w.rev++;
  return w.current;
}

function delivered(w: Dwelling, item: "dishes" | "tea", at: number) {
  (w.handoffs ??= {})[item] = { at: Math.trunc(at), rev: w.rev + 1 };
}

// Return proof on the write which actually consumed this serving. A fresh
// serving replaces the previous one without claiming it was tasted.
function takeServing(w: Dwelling, item: "dishes" | "tea", replaced = false) {
  const gift = w.handoffs?.[item];
  delete w.handoffs?.[item];
  if (!replaced && !gift) return;
  return {
    field: item === "tea" ? "otherCupMl" : "guestPlate",
    delivery: !replaced && gift ? { instance: "g" + gift.rev, since: gift.at } : null,
  };
}

function apply(w: Dwelling, { id, start, end, topped }: Lease, who: Side) {
  let serving;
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
      if (!who && !guest) serving = takeServing(w, "dishes", true);
      sides[0] ||= 1;
      sides[1] ||= 1;
    } else if (id === "meal") {
      if (sides[who] !== 1) throw RangeError("missing serving");
      sides[who] = 2;
      if (!who) serving = takeServing(w, "dishes");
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
      if (!who) serving = takeServing(w, "tea", id === "brew");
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
  return serving;
}

export function finish(w: Dwelling, now: number, cancel: boolean) {
  const j = w.current;
  if (!j || (!cancel && now < j.end)) return null;
  if (!Object.hasOwn(durations, j.id)) throw RangeError("unknown lease");
  if (!cancel) apply(w, j, 1);
  w.last = { ...j, at: cancel ? Math.trunc(now) : j.end, status: cancel ? "cancelled" : "completed" };
  w.current = null;
  w.rev++;
  return { landing: cancel ? null : land[j.id] ?? null };
}

export function project(w: Dwelling, now: number, held: boolean) {
  const j = w.current, readings = levels(w, now);
  return { v: 1, rev: w.rev, night: w.night, active: j ? [j.id, j.start, j.end] : null,
    state: [["clean", "served", "dirty"].indexOf(w.kitchen), w.tea, Number(w.linen === "hanging"),
      Number(w.climate), w.lamp, w.curtain], plants: Object.values(readings),
    available: choices(w, now, held, readings), cups: cups(w), plates: plates(w), bites: bites(w),
    visitor: shared.filter(id => canVisit(w, id, now, readings)) };
}

// Compare both versions at the same instant. Ambient drying and time passing
// must not be mistaken for an interaction.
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

function compare(prior: ReturnType<typeof facts>, w: Dwelling, now: number, serving?: ReturnType<typeof takeServing>) {
  return facts(w, now).flatMap(([fixture, field, after], i) => {
    const before = prior[i][2];
    return before === after ? [] : [{ fixture, field, before, after, consumable: field === "otherCupMl",
      ...(field === serving?.field ? { delivery: serving.delivery } : {}) }];
  });
}

export function deltas(previous: Dwelling, w: Dwelling, now: number) {
  return compare(facts(previous, now), w, now);
}

// Visitor writes touch object state only. A partial bite cannot be bypassed
// with a legacy whole-meal write or made to look like a finished handoff.
export function serve(w: Dwelling, now: number, skill: string, bite?: number) {
  if (bite !== undefined && (skill !== "meal" || !natural(bite) || bite < 1 || bite > 4)) return null;
  if (!canVisit(w, skill, now, levels(w, now))) return null;
  if (bite !== undefined && bite !== bites(w) + 1) return null;
  if (bite === undefined && skill === "meal" && bites(w)) return null;
  const pulse = bite === undefined || bite === 4;
  let changes: ReturnType<typeof compare> = [];
  if (pulse) {
    const t = Math.trunc(now), prior = facts(w, now);
    const serving = apply(w, { id: skill, start: t, end: t }, 0);
    changes = compare(prior, w, now, serving);
  } else w.bites = bite;
  w.rev++;
  return { dwelling: w, pulse, changes };
}

// Only an explicit, confirmed shared seating receipt calls this operation.
export function sharedTea(w: Dwelling, now: number) {
  if (w.current) throw RangeError("busy");
  const end = Math.trunc(now);
  apply(w, { id: "brew", start: end, end }, 1);
  apply(w, { id: "refill", start: end, end }, 1);
  w.rev++;
}
