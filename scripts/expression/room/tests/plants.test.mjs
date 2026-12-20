import * as T from "three";
import { pickHome } from "../scene/home-bar.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  plantSnapshot,
  plantRequest,
  nightSnapshot,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
import { agePlants } from "../scene/plant-state.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function make() {
  const s = initial(),
    snap = () => plantSnapshot(s),
    send = (cmd) => perform(s, cmd);
  const wait = (test, check = () => {}) => {
    for (let i = 0; i < 4500; i++) {
      step(s, { x: 0, z: 0 }, cfg, 1 / 30);
      check();
      if (test()) return;
    }
    assert.fail(JSON.stringify([snap(), s.plantNote]));
  };
  const finish = () => wait(() => !s.plants.job);
  const pot = (id) => snap().pots.find((p) => p.id === id);
  return { s, snap, send, wait, finish, pot };
}
const dryRun = "walk/test/wipe/fetch/lift/tap/fill/carry/pour/return/park/away";
for (const j of [0, 1]) {
  for (const [id, dose] of Object.entries({ living: 180, balcony: 150, desk: 22, shelf: 45 })) {
    test("plant: " + j + " tends " + id + " once, the other person checks the same pot", () => {
      const { s, snap, send, wait, pot } = make();
      snap();
      s.plants.pots[id].wet = 0;
      const run = (actor, phases) => {
        send("plant:care:" + actor + ":" + id);
        const seen = new Set();
        let ml = s.plants.ml;
        wait(
          () => !s.plants.job,
          () => {
            const v = s.plants.job;
            if (v) {
              seen.add(v.phase);
              assert.equal(v.maker, actor);
              if (s.plants.ml > ml) assert(v.held && v.tap && !v.pouring);
              if (s.plants.ml < ml) assert(v.held && v.pouring && !v.tap);
            }
            ml = s.plants.ml;
          },
        );
        assert.equal([...seen].join("/"), phases);
        assert.equal(snap().last.cancelled, false);
        assert.equal(snap().canMl, 420 - dose);
        assert.equal(pot(id).checkedBy, actor);
        assert.equal(pot(id).wipedBy, j);
        assert.equal(pot(id).wateredBy, j);
        assert(pot(id).moist && pot(id).clean);
      };
      run(j, dryRun);
      assert.equal(snap().last.ml, dose);
      run(1 - j, "walk/test/away");
      assert.equal(snap().last.ml, 0);
      assert.equal(snap().last.wiped, false);
    });
  }
  test("plant: sleeping partner is not pulled out of bed " + j, () => {
    const { s, send, wait, finish, snap } = make();
    const sleeper = () => nightSnapshot(s)?.people[1 - j];
    send("activity:task:" + (1 - j) + ":sleep");
    wait(() => sleeper()?.asleep);
    const serial = sleeper().serial;
    send("plant:care:" + j + ":living");
    assert(snap().job);
    finish();
    assert.equal(snap().last.ml, 180);
    assert(sleeper().asleep);
    assert.equal(sleeper().serial, serial);
  });
  test("plant: reader turns pages while partner gets water " + j, () => {
    const { s, send, wait, finish, snap } = make(),
      peer = 1 - j;
    send("activity:task:" + peer + ":read");
    wait(() => s.activities.actors[peer].book?.open === 1);
    let book = s.activities.actors[peer].book;
    send("plant:water:" + j + ":living");
    wait(() => s.plants?.job?.tap);
    send("plant:water:" + peer + ":balcony");
    assert.equal(snap().job.actor, j);
    send("activity:next:" + peer);
    finish();
    assert.equal(snap().last.ml, 180);
    assert.equal(s.activities.actors[peer].book, book);
    assert.equal(book.page, 1);
  });
}
test("plant: inspect, wipe and skip watering a damp succulent independently", () => {
  const { snap, send, pot, finish } = make();
  for (const op of ["check", "water", "wipe", "care"]) {
    send("plant:" + op + ":1:desk");
    finish();
    assert.equal(snap().last.action, op);
    assert.equal(snap().last.wiped, op === "wipe");
    assert.equal(pot("desk").wateredBy, null);
    assert.equal(snap().canMl, 0);
  }
  assert.equal(pot("desk").wipedBy, 1);
  assert.equal(pot("living").checkedBy, null);
});
for (const phase of ["walk", "lift", "fill", "carry", "pour"]) {
  test("plant: stop during " + phase + " freezes the jet and retains actual work", () => {
    const { s, snap, send, wait, finish, pot } = make();
    send("plant:care:0:living");
    wait(() => {
      const v = s.plants.job;
      return (
        v?.phase === phase && (phase === "pour" ? v.ml > 30 : phase === "fill" ? v.tap : v.t > 0.1)
      );
    });
    const a = snap();
    send("plant:stop");
    assert(!snap().job?.tap && !snap().job?.pouring);
    finish();
    const b = snap();
    assert.equal(b.last.cancelled, true);
    assert.equal(b.canMl, a.canMl);
    assert.equal(b.last.ml, a.job.ml);
    assert.equal(b.last.wiped, phase !== "walk");
    assert.equal(pot("living").wateredBy, phase === "pour" ? 0 : null);
    if (phase === "pour") {
      send("plant:care:1:living");
      finish();
      assert(Math.abs(b.last.ml + snap().last.ml - 180) <= 1);
      assert(pot("living").moist);
    }
  });
}
test("plant: storage restores observations, not a task; rehearsal never persists", () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    cache = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => cache.get(k), setItem: (k, v) => cache.set(k, v) },
  });
  try {
    const { s, send, finish, snap } = make();
    send("plant:care:0:living");
    finish();
    const a = snap();
    const data = cache.get("hd0.plants.v1");
    assert(data);
    assert(startRehearsal(s, "plant"));
    assert.equal(snap().canMl, 0);
    for (let i = 0; i < 4000 && s.rehearsal.status === "running"; i++)
      step(s, { x: 0, z: 0 }, cfg, 1 / 30);
    assert.equal(cache.get("hd0.plants.v1"), data);
    assert(exitRehearsal(s));
    assert.deepEqual(snap(), a);
    const b = make();
    assert.deepEqual(b.snap().pots, a.pots);
    assert.equal(b.snap().canMl, 240);
    assert.equal(b.snap().job, null);
    agePlants(b.s, 3600 * 52);
    assert(!b.pot("living").moist && !b.pot("living").clean);
    assert.equal(b.snap().job, null);
    cache.set("hd0.plants.v1", "{");
    const c = make();
    assert(c.snap().volatile);
    assert.equal(c.snap().canMl, 0);
  } finally {
    if (desc) Object.defineProperty(globalThis, "localStorage", desc);
    else delete globalThis.localStorage;
  }
});
test("plant: explicit place/actor and matching species only", () => {
  assert.equal(plantRequest("你去照顾阳台的植物。"), "plant:care:1:balcony");
  assert.equal(plantRequest("我给书架的绿萝浇水"), "plant:water:0:shelf");
  assert.equal(plantRequest("给书桌的多肉擦叶子"), "plant:wipe:0:desk");
  for (const text of ["去看看", "她给客厅的绿萝浇水", "我不想给阳台的花浇水", "植物"])
    assert.equal(plantRequest(text), "");
  const { send, snap } = make();
  for (const cmd of [
    "plant:care:1",
    "plant:care:2:shelf",
    "plant:check:0:desk:1",
    "plant:water:0:bad",
  ])
    send(cmd);
  assert.equal(snap().job, null);
});

test("plant: small pottery and large planters are selectable, not through walls", () => {
  for (const [id, name, x, y, z] of [
    ["desk", "M_Ceramic", 3.4, 0.749, -0.42],
    ["shelf", "M_Ceramic", 0.17, 1.606, -3.6],
    ["living", "M_ConcreteDark", 0.5, 0.22, -0.48],
    ["balcony", "M_ConcreteDark", 6.8, 0.11, -0.35],
  ]) {
    const cam = new T.PerspectiveCamera(50, 1, 0.01, 10);
    cam.position.set(x, y, z + 0.8);
    cam.updateMatrixWorld();
    const room = new T.Group();
    const add = (n, d) => {
      const mesh = new T.Mesh(new T.BoxGeometry(0.044, 0.044, 0.044), new T.MeshBasicMaterial());
      mesh.material.name = n;
      mesh.position.set(x, y, z + d);
      room.add(mesh);
      room.updateMatrixWorld(true);
      return mesh;
    };
    const pick = () => pickHome(cam, { room }, 200, 200, 400, 400);
    add(name, 0);
    assert.equal(pick(), "plant:" + id);
    const wall = add("Wall", 0.27);
    assert.notEqual(pick(), "plant:" + id);
    wall.visible = false;
    assert.equal(pick(), "plant:" + id);
  }
});
