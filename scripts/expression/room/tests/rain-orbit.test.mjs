import test from "node:test";
import assert from "node:assert/strict";
import { Mesh, BoxGeometry, MeshBasicMaterial, Group, PerspectiveCamera } from "three";
import { readFileSync } from "node:fs";
import { initial, step, liveStage, pointRain, expandRain, chooseRain, perform } from "../scene/entry.mjs";
import { actionsFor } from "../scene/action-map.mjs";
import { stationAt } from "../scene/rain-stations.ts";
import { rainOptions, fingerprint } from "../scene/rain-policy.ts";
import { patInputs } from "../scene/touch.mjs";
import { tripCommands } from "../scene/places.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const tick = (s, n = 1) => {
  for (let i = 0; i < n; i++) step(s, { x: 0, z: 0 }, cfg, 1 / 30);
};
// This suite exhausts the 36 director controls. Normal routes: visit-actions.test.mjs.
test.before(() => { globalThis.location = {hash:"#debug"}; });
test.after(() => { delete globalThis.location; });
const setup = () => {
  const s = initial();
  liveStage(s);
  tick(s);
  return s;
};
const run = (s, path, id, ports = { perform: (c) => perform(s, c) }, card = pointRain(s)) => {
  const menu = expandRain(s, card, path);
  assert(menu, path.join("/"));
  assert(chooseRain(s, card, path, id, menu.token, ports), path.join("/") + " -> " + id);
};
function visit(s, card, sources, trail = []) {
  const page = expandRain(s, card, trail);
  assert(page, trail.join("."));
  const ids = page.choices.map((v) => v.id);
  assert.equal(ids.length, 4, trail.join("."));
  assert.equal(new Set(ids).size, 4, trail.join(".") + ":" + ids);
  for (const v of page.choices) {
    assert(v.label && v.id);
    if (v.source) sources.add(v.source);
    if (v.branch) visit(s, card, sources, [...trail, v.id]);
  }
}
test("orbit: no outer menu needed for any of the 36 legacy routes; browsing never performs one", () => {
  const s = setup(),
    before = structuredClone(s),
    sources = new Set();
  visit(s, pointRain(s), sources);
  const expected = ["me", "fish", "pair", "room", "chores", "space"].flatMap((group) =>
    actionsFor(group).map((x) => group + "." + x.id),
  );
  assert.equal(expected.length, 36);
  assert.deepEqual(
    expected.filter((k) => !sources.has(k)),
    [],
  );
  assert.deepEqual(s, before);
  assert.deepEqual([tripCommands.length, patInputs.length], [0, 0]);
});
test("orbit: physical surfaces, props and active tasks keep four different available directions", () => {
  const s = setup();
  const hits = [
    "room",
    "me",
    "book",
    "resident",
    "myBook",
    "cup",
    "lamp",
    "deck",
    "bed",
    "bedside",
    "sofa",
    "table",
    "screen",
    "desk",
    "television",
    "kitchen",
    "shower",
    "window",
    "linen",
    "balcony",
    "fridge",
    "basin",
    "shelf",
    "pillow",
  ].map((kind) => ({ kind, key: 0, slot: 1 }));
  hits.push(
    ...["plant:living", "laundry:line", "laundry:mat", "climate:unit"].map((key) => ({
      kind: "home",
      key,
    })),
  );
  for (const live of [false, true]) {
    if (live) {
      s.tea = { phase: "served" };
      s.meal = { phase: "done" };
      s.sofa = {};
      s.sofa.pillow = { guest: 1, phase: "resting" };
      s.house.local = true;
    }
    for (const hit of hits) {
      const ctx = { reading: true, local: live };
      const card = { ...rainOptions(hit, ctx), hit, token: fingerprint(hit, ctx) };
      visit(s, card, new Set());
    }
  }
});
test("orbit: world-space fixtures do not turn a partition, sky or floor into a switch", () => {
  const hit = (x, y, z, m) => stationAt({ x, y, z }, m);
  assert.equal(hit(4.42, 0.71, -0.41), "desk");
  assert.equal(hit(4.16, 1.01, -0.42), "screen");
  assert.equal(hit(4.4, 0.45, -3.37), "bed");
  assert.equal(hit(4.4, 0, -3.37), undefined);
  assert.equal(hit(1.32, 0.41, -2, "M_Wall"), undefined);
  assert.equal(hit(3.7, 1, -6.4), "kitchen");
  assert.equal(hit(3.7, 2, -6.8, "M_Plaster"), undefined);
  assert.equal(hit(1, 3, -0.03), undefined);
});
test("orbit: asking leaves a draft only; no replayed motion or unlisted command even on forged input", () => {
  const s = setup(),
    before = structuredClone(s),
    drafts = [];
  const path = ["people", "hug"],
    ports = { compose: (t) => drafts.push(t) },
    root = pointRain(s);
  run(s, path, "invite", ports);
  assert.deepEqual(drafts, ["可以抱抱我吗？"]);
  assert.deepEqual(s, before);
  const token = expandRain(s, root, path).token;
  for (const key of ["myBedSeat", "__proto__", "constructor", "contact", "auto", "kissBoth"])
    assert(!chooseRain(s, root, path, key, token, ports));
  assert(!chooseRain(s, root, ["people", "pat", "Her"], "once", token, ports));
  assert.equal(expandRain(s, root, ["people", "nonexistent"]), undefined);
  assert.equal(patInputs.length, 0);
  assert.deepEqual(s, before);
});
test("orbit: advance from brew to heating, resume same pot, never reroute a stale click", () => {
  const s = setup(),
    path = ["things", "living", "tea"],
    root = pointRain(s);
  const token = expandRain(s, root, path).token;
  run(s, path, "brew");
  assert.equal(s.tea.maker, 0);
  assert.equal(s.house.local, true);
  const prior = s.tea;
  assert.equal(chooseRain(s, root, path, "brew", token, {}), false);
  for (let i = 0; i < 30 * 43 && !s.tea.heating; i++) tick(s);
  assert(s.tea.heating);
  run(s, path, "pause");
  assert(s.tea.stopped);
  run(s, path, "resume");
  assert(!s.tea.stopped);
  assert.strictEqual(s.tea, prior);
});
test("orbit: food, care, laundry, thermostat and curtain use the existing activity handlers", () => {
  for (const [path, id, predicate] of [
    [["things", "living", "meal"], "cook", (s) => s.meal?.maker === 0],
    [["things", "living", "plants", "living"], "water", (s) => s.plants?.job],
    [["things", "living", "linen", "towel"], "wash", (s) => s.laundry?.job],
    [["things", "space", "air"], "on", (s) => s.climate?.job],
    [["things", "space", "drape"], "half", (s) => s.curtains === 0.5],
    [["personal", "carry", "rest"], "alone", (s) => s.night?.slots?.[0]?.id === "sleep"],
    [["personal", "carry", "rest", "wash"], "wake", (s) => s.night?.slots?.[0]?.groom],
  ]) {
    const s = setup();
    run(s, path, id);
    tick(s);
    assert(predicate(s), path.join("/") + ":" + id);
  }
});
test("orbit: let Snow go to the desk without sending the resident along", () => {
  const s = setup(),
    before = s.a.x;
  run(s, ["personal", "seats"], "desk");
  tick(s, 660);
  assert.equal(s.places.roles[0].seat, "desk");
  assert.equal(s.house.local, false);
  assert.equal(s.places.roles[1].seat, "desk");
  assert(Math.hypot(s.p.x - s.a.x, s.p.z - s.a.z) > 0.4);
  assert(Math.abs(s.a.x - before) < 0.003);
});
test("orbit: independently start, retime and stop the exact live gesture without restarting", () => {
  const s = setup();
  s.mode = "talk";
  const hug = ["people", "hug"];
  run(s, hug, "once");
  assert.deepEqual(patInputs, [{ cmd: "hug", mode: "once" }]);
  tick(s);
  assert.equal(s.house.local, true);
  run(s, hug, "still");
  assert.deepEqual(patInputs, [{ retime: "hug", mode: "still" }]);
  tick(s);
  run(s, hug, "stay");
  assert.deepEqual(patInputs, [{ retime: "hug", mode: "stay" }]);
  tick(s);
  run(s, hug, "end");
  assert.deepEqual(patInputs, [{ end: "hug" }]);
  tick(s);
  assert.equal(patInputs.length, 0);
});
test("orbit: moving an idle physical book uses the shared gateway only, never a loan or a silent local fallback", () => {
  const s = setup(),
    cam = new PerspectiveCamera(50, 1, 0.01, 7),
    room = new Group(),
    library = new Group();
  const mesh = new Mesh(new BoxGeometry(0.5, 0.5, 0.5), new MeshBasicMaterial());
  mesh.userData.shelf = 0;
  mesh.position.z = -1;
  library.add(mesh);
  library.updateMatrixWorld();
  const card = pointRain(s, { cam, world: { room, library }, actors: [], x: 50, y: 50, w: 100, h: 100 });
  assert.equal(card.hit.kind, "shelf");
  const key = Symbol.for("HD0.shared.books"),
    old = globalThis[key],
    calls = [];
  globalThis[key] = Object.assign((...args) => calls.push(args), {writable: page => page===s});
  try {
    s.library.loans = [null, null];
    const path = ["bedside"],
      menu = expandRain(s, card, path);
    assert(menu.choices.every((o) => o.scope === "shared"));
    s.library.loans[1] = 0;
    assert(!expandRain(s, card, path).choices.some((o) => o.scope === "shared"));
    assert(!chooseRain(s, card, path, menu.choices[0].id, menu.token, {}));
    assert.deepEqual(calls, []);
    s.library.loans[1] = null;
    assert(chooseRain(s, card, path, menu.choices[0].id, menu.token, {}));
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 0);
    assert.equal(calls[0][2], menu.choices[0].id);
    assert.notEqual(calls[0][1], calls[0][2]);
  } finally {
    if (old) globalThis[key] = old;
    else delete globalThis[key];
  }
});
