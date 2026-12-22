import { expect, it } from "vitest";
import { hd0House } from "../src/worlds/hd0-actions.js";
import { beginResident, finishResident, newResident, residentCommand, residentDurations, residentView } from "../src/worlds/resident.js";

const epoch = 1_800_000_000;

it("offers only solo capabilities and rechecks plan, destination and revision before mutating", () => {
  const w = newResident(epoch);
  const before = structuredClone(w);
  const view = residentView(w, epoch);
  expect(view.habitat).toMatchObject({ at: "sofaWindow", near: [], hand: null, hasNext: false });
  expect(view.allowed).toContain("rest");
  expect(view.allowed).toContain("move");
  expect(Object.keys(residentDurations).sort()).toEqual(hd0House.map(x => x.id).filter(id => id !== "refill").sort());
  const plan = { revision: 0, seconds: 60, action: "move", to: "desk" };
  for (const update of [
    { revision: undefined }, { revision: 1 }, { seconds: 59 }, { seconds: 43201 }, { seconds: 63.5 },
    { seconds: "60" }, { to: "sofaWindow" }, { to: "constructor" }, { to: undefined }, { to: ["bed"] },
    { action: "cook" }, { target: "bed" },
    ...["meal", "read", "shelf", "take", "attention", "refill", "hug", "tv", "brew_now", "__proto__"]
      .map(action => ({ action, to: undefined })),
  ]) {
    expect(() => beginResident(w, { ...plan, ...update }, epoch)).toThrow();
    expect(w).toEqual(before);
  }
  beginResident(w, { ...plan, target: "desk" }, epoch);
  expect(w.habitat).toMatchObject({ at: "desk", revision: 1 });
  expect(() => beginResident(w, { ...plan, to: "bed" }, epoch)).toThrow();
  beginResident(w, { ...plan, revision: 1, action: "rest", to: "night" }, epoch + 60);
  expect(w.habitat).toMatchObject({ at: "night", revision: 2 });
  expect(w.dwelling).toEqual(before.dwelling);
});

it("restores a single outstanding lease, never a new decision or a repeated effect", () => {
  const w = newResident(epoch);
  const plan = { revision: 0, seconds: 1800, action: "brew" };
  beginResident(w, plan, epoch);
  expect(residentView(w, epoch + 10)).toMatchObject({
    allowed: [], home: { nowDoing: "brew", remaining: 38, myCupMl: 0 },
    habitat: { at: "sofaWindow", revision: 1 },
  });
  expect(() => beginResident(w, { ...plan, revision: 1 }, epoch + 1)).toThrow();
  const saved = JSON.parse(JSON.stringify(w));
  expect(finishResident(saved, epoch + 47)).toBe(false);
  expect(saved).toEqual(w);
  expect(finishResident(saved, epoch + 7200)).toBe(true);
  expect(saved.dwelling.last).toMatchObject({ id: "brew", status: "completed", at: epoch + 48 });
  expect(residentView(saved, epoch + 7200)).toMatchObject({
    home: { nowDoing: null, last: "brew", myCupMl: 150, otherCupMl: 0 },
    habitat: { at: "table", revision: 2 },
  });
  expect(finishResident(saved, epoch + 7200)).toBe(false);
  expect(saved.dwelling.rev).toBe(2);
  for (const change of [{ id: "meal" }, { id: "refill" }, { end: epoch + 1 }, { end: epoch + 4096 }]) {
    const damaged = structuredClone(w);
    Object.assign(damaged.dwelling.current!, change);
    expect(() => finishResident(damaged, epoch + 7200)).toThrow();
    expect(damaged.dwelling.last).toBeNull();
  }
});

it("applies the solo household effects against wall time and never consumes another serving", () => {
  let now = epoch;
  const w = newResident(now);
  const view = () => residentView(w, now);
  const used = new Set<string>();
  // Independent HD0 vectors: deadlines are relative to the choice, not to
  // the first observation after reopening. Unlisted landings stay put.
  const landing: Record<string, string> = {
    brew: "table", drink: "sofaWindow", cook: "table", clear: "table", meal: "sofaWindow",
    laundry: "table", collect: "table", water_break: "table", night_on: "night", night_off: "night",
    wash: "night", shower: "night", game: "desk", music: "sofaWindow", sleep: "bed",
  };
  const secondsByAction: Record<string, number> = {
    brew: 48, drink: 12, cook: 54, clear: 43, meal: 38, laundry: 45, collect: 25, water_break: 18,
    night_on: 5, night_off: 5, wash: 31, shower: 55, game: 1200, music: 240, sleep: 43200,
    climate: 7, climate_off: 7, lamp: 4, curtain: 4, check: 18, wipe: 32, water: 51,
  };
  function run(action: string, seconds = 1800) {
    const { revision, at } = w.habitat;
    const span = secondsByAction[action] ?? secondsByAction[action.split("_")[0]];
    expect(residentDurations[action]).toBe(span);
    expect(view().allowed).toContain(action);
    const dwelling = structuredClone(w.dwelling);
    expect(residentCommand({ op: "summary", dwelling, now })).toEqual(view().home);
    expect(residentCommand({ op: "choices", dwelling, now, held: false })).toEqual(view().allowed.slice(2));
    residentCommand({ op: "begin", dwelling, now, skill: action, seconds, held: false });
    beginResident(w, { revision, action, seconds }, now);
    expect(dwelling).toEqual(w.dwelling);
    expect(w.habitat.at).toBe(at);
    expect(w.dwelling.current).toMatchObject({ id: action, start: now, end: now + Math.min(span, seconds) });
    now = w.dwelling.current!.end;
    const reopened = JSON.parse(JSON.stringify(w));
    expect(finishResident(reopened, now - 1)).toBe(false);
    expect(finishResident(reopened, now + 3600)).toBe(true);
    expect(finishResident(w, now)).toBe(true);
    expect(residentCommand({ op: "finish", dwelling, now, cancel: false }))
      .toEqual({ dwelling: w.dwelling, landing: landing[action] ?? null });
    expect(finishResident(w, now)).toBe(false);
    expect(w).toEqual(reopened);
    expect(w.habitat).toMatchObject({ at: landing[action] ?? at, revision: revision + 2 });
    used.add(action);
    return view().home;
  }
  expect(run("cook")).toMatchObject({ myPlate: 1, otherPlate: 1 });
  const served = { at: epoch + 54, rev: 2 };
  expect(w.dwelling.handoffs?.dishes).toEqual(served);
  expect(run("meal")).toMatchObject({ myPlate: 2, otherPlate: 1 });
  expect(run("clear")).toMatchObject({ myPlate: 0, otherPlate: 1 });
  expect(w.dwelling.handoffs?.dishes).toEqual(served);
  expect(view().allowed).not.toContain("meal");
  expect(run("brew").myCupMl).toBe(150);
  expect(run("drink").myCupMl).toBe(0);
  expect(view().allowed).not.toContain("refill");
  expect(run("laundry").dryIn).toBe(5400);
  now += 5399;
  expect(view().allowed).not.toContain("collect");
  now++;
  expect(run("collect").linen).toBe("putAway");
  run("wash");
  expect(run("shower").linen).toBe("basket");
  run("water_break");
  for (const action of ["wash", "shower", "water_break"]) expect(view().allowed).not.toContain(action);
  now += 300;
  expect(view().allowed).toContain("water_break");
  expect(run("night_on").bedLamp).toBe(true);
  expect(run("night_off").bedLamp).toBe(false);
  run("sleep", 43200);
  expect(w.habitat.at).toBe("bed");
  run("game", 180);
  expect(w.habitat.at).toBe("desk");
  run("music");
  expect(w.dwelling).toMatchObject({ rested: 43200, played: 180, record: 240 });
  expect(run("climate").air).toBe(true);
  expect(run("climate_off").air).toBe(false);
  for (const [action, value] of [["lamp_dim", 1], ["lamp_off", 0], ["lamp_bright", 2]] as const)
    expect(run(action).lamp).toBe(value);
  for (const [action, value] of [["curtain_open", 1], ["curtain_close", 2], ["curtain_auto", 0]] as const)
    expect(run(action).curtain).toBe(value);
  expect(view().allowed).not.toContain("water_desk");
  now += 48 * 3600;
  for (const [k, dose] of Object.entries({ living: 180, balcony: 150, shelf: 45, desk: 22 })) {
    run("check_" + k);
    run("wipe_" + k);
    expect(run("water_" + k).moistureDust[k]).toEqual([100, 0]);
    expect(w.dwelling.pots[k]).toMatchObject({ wet: now, checked: now, dose });
    expect(view().allowed).not.toContain("water_" + k);
    expect(view().allowed).not.toContain("wipe_" + k);
  }
  expect(used).toEqual(new Set(Object.keys(residentDurations)));
});

it("reads older empty-shelf saves without inventing books, food or a visitor", () => {
  const w = newResident(epoch);
  delete w.habitat.bins.sofa;
  delete w.habitat.layout;
  w.dwelling.kitchen = "dirty";
  w.dwelling.tea = 1;
  const { home, allowed } = residentView(w, epoch);
  expect(home).toMatchObject({ myPlate: 2, otherPlate: 2, myCupMl: 150, otherCupMl: 0 });
  expect(allowed).toContain("clear");
  expect(allowed).toContain("drink");
  expect(allowed).not.toContain("meal");
  expect(allowed).not.toContain("refill");
  expect(w.dwelling.sips).toBeUndefined();
  const old = JSON.parse(JSON.stringify(w));
  old.dwelling.current = { id: "drink", start: epoch, end: epoch + 12, origin: "timer", key: 7 };
  expect(finishResident(old, epoch + 20)).toBe(true);
  expect(old.dwelling.sips).toEqual([0, epoch + 12]);
  expect(old.dwelling.last).toMatchObject({ id: "drink", key: 7, at: epoch + 12 });
  for (const bad of [{ hand: 0 }, { mounted: 1 }, { bins: { ...w.habitat.bins, tray: [0] } }]) {
    expect(() => residentView({ ...w, habitat: Object.assign({}, w.habitat, bad) }, epoch)).toThrow();
  }
});

it("guards the original cool-down and plant thresholds independent of ticks", () => {
  const w = newResident(epoch);
  const d = w.dwelling;
  d.washAt = d.water = d.showerAt = d.pots.living.dust = epoch;
  const offers = (elapsed: number) => residentView(w, epoch + elapsed).allowed;
  for (const [action, threshold] of [["water_break", 300], ["wash", 1801], ["shower", 3601],
    ["wipe_living", 94 * 36 * 49.5]] as const) {
    expect(offers(threshold - 1)).not.toContain(action);
    expect(offers(threshold)).toContain(action);
  }
  expect(offers(82 * 36 * 55)).not.toContain("water_desk");
  expect(offers(82 * 36 * 56)).toContain("water_desk");
});

it("keeps the visitor's cup separate, permits one timely top-up and records only delivered tea", () => {
  const world = newResident(epoch), dwelling = world.dwelling;
  const command = (op: string, seconds: number, skill?: string, cancel = false) =>
    residentCommand({ op, now: epoch + seconds, dwelling, held: false, skill, cancel, seconds: 90 });
  command("serve", 0, "brew");
  const previous = structuredClone(dwelling);
  command("serve", 1, "drink");
  expect(residentCommand({ op: "deltas", previous, dwelling, now: epoch + 500 }))
    .toEqual([{ fixture: "tea", field: "otherCupMl", before: 150, after: 100, consumable: true }]);
  expect(command("choices", 1200.99)).toContain("refill");
  expect(command("choices", 1201)).not.toContain("refill");
  expect(residentView(world, epoch + 2).allowed).not.toContain("refill");
  command("begin", 2, "refill");
  expect(command("serve", 4, "drink")).toBeNull();
  expect(command("finish", 4, undefined, true)).toMatchObject({ landing: null });
  expect(dwelling.last).toMatchObject({ at: epoch + 4, status: "cancelled" });
  expect(dwelling.handoffs).toBeUndefined();
  expect(dwelling.cups).toEqual([100, 0]);
  command("begin", 5, "refill");
  expect(command("finish", 13)).toBeNull();
  expect(command("finish", 14)).toMatchObject({ landing: "table" });
  expect(dwelling.handoffs?.tea).toEqual({ at: epoch + 14, rev: dwelling.rev });
  command("serve", 15, "drink");
  expect(dwelling.handoffs?.tea).toBeUndefined();
  command("begin", 16, "brew");
  command("finish", 64);
  command("begin", 65, "drink");
  expect(command("serve", 66, "refill")).toMatchObject({ pulse: true });
  expect(command("serve", 67, "refill")).toBeNull();
  command("finish", 77);
  expect(dwelling.cups).toEqual([100, 150]);
  expect(dwelling.sips).toEqual([epoch + 15, epoch + 77]);
});

it("allows two diners but never withdraws a partial meal or counts a bite as a handoff", () => {
  const { dwelling } = newResident(epoch);
  let now = epoch;
  const serve = (skill: string, bite?: number) =>
    residentCommand({ op: "serve", dwelling, skill, bite, now });
  const begin = (skill: string) =>
    residentCommand({ op: "begin", dwelling, now, held: false, skill, seconds: 100 });
  serve("cook");
  expect(serve("clear")).toMatchObject({ dwelling: { plates: [0, 0] } });
  begin("cook");
  expect(serve("cook")).toBeNull();
  now += 54;
  residentCommand({ op: "finish", dwelling, now });
  begin("meal");
  expect(serve("meal", 1)).toMatchObject({ pulse: false });
  expect(serve("meal", 1)).toBeNull();
  expect(serve("meal")).toBeNull();
  expect(serve("clear")).toBeNull();
  for (const bite of [2, 3]) expect(serve("meal", bite)).toMatchObject({ pulse: false });
  expect(dwelling.handoffs?.dishes).toMatchObject({ at: now });
  expect(serve("meal", 4)).toMatchObject({ pulse: true });
  expect(dwelling.handoffs?.dishes).toBeUndefined();
  expect(dwelling.plates).toEqual([2, 1]);
  residentCommand({ op: "finish", dwelling, now: now + 38 });
  expect(dwelling.plates).toEqual([2, 2]);
});

it("keeps the installed owner's hand, attention and studio gates without imposing solo library checks", () => {
  const { dwelling } = newResident(epoch);
  dwelling.cups = [100, 0];
  dwelling.sips = [epoch, 0];
  const frame = { dwelling, now: epoch + 1.5, held: true, resting: true, changed: ["tea", "dishes"] };
  expect(residentCommand({ ...frame, op: "project" })).toMatchObject({ available: [] });
  expect(residentCommand({ ...frame, op: "responses" })).toEqual([]);
  frame.held = false;
  expect(residentCommand({ ...frame, op: "responses", resting: false })).toEqual([]);
  expect(residentCommand({ ...frame, op: "responses" })).toEqual(["refill"]);
  const studio = { ...frame, op: "studio", skill: "game", next: epoch + 61 };
  expect(residentCommand({ ...studio, next: epoch + 60 })).toBe("busy");
  expect(residentCommand({ ...studio, stale: true })).toBe("stale");
  expect(residentCommand(studio)).toBeNull();
  residentCommand({ ...studio, op: "begin", origin: "studio", next: epoch + 900, key: 42 });
  expect(dwelling.current).toEqual({ id: "game", start: epoch + 1, end: epoch + 601, origin: "studio", key: 42 });
  expect(residentCommand({ ...studio, skill: "break_activity" })).toBeNull();
  expect(residentCommand({ ...studio, now: epoch + 601, next: epoch + 900, skill: "break_activity" })).toBe("stale");
});
