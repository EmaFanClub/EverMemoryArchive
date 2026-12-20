import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PerspectiveCamera, Group, Mesh, BoxGeometry } from "three";
import { initial, perform, step, objectSnapshot } from "../scene/entry.mjs";
import { stand, capacity } from "../scene/prop-layout.mjs";
import { pickObject } from "../scene/object-bar.mjs";
const c = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function room(hz = 30) {
  const s = initial();
  const wait = (seconds, inp = { x: 0, z: 0 }) => {
    for (let i = 0; i < seconds * hz; i++) step(s, inp, c, 1 / hz);
  };
  function act(cmd, secs = 0) {
    perform(s, "prop:" + cmd);
    wait(secs);
  }
  return { s, wait, act, status: () => objectSnapshot(s) };
}
test("a click hits the projected part, but not through a wall or behind the viewer", () => {
  const cam = new PerspectiveCamera(60, 1, 0.01, 30),
    scene = { room: new Group(), cup: new Group() };
  scene.cup.position.set(0, 0, -2);
  cam.updateMatrixWorld();
  assert.equal(pickObject(cam, scene, 250, 250, 500, 500), "glass");
  const wall = new Mesh(new BoxGeometry(1, 1, 0.1));
  wall.position.z = -1;
  scene.room.add(wall);
  wall.updateMatrixWorld();
  assert.equal(pickObject(cam, scene, 250, 250, 500, 500), "");
  scene.cup.position.z = 2;
  assert.equal(pickObject(cam, scene, 250, 250, 500, 500), "");
});
test("one cup, two simultaneous requests; only take it after arriving; do not auto-accept", () => {
  const { s, wait, act, status } = room();
  act("take:0");
  act("take:1");
  wait(0.5);
  assert.equal(status().owner, -1);
  wait(6);
  assert.equal(status().owner, 0);
  assert.ok(Math.hypot(s.p.x - stand.x, s.p.z - stand.z) < 0.28);
  act("give", 28);
  assert.equal(status().phase, "waiting");
  assert.equal(status().owner, 0);
  assert.ok(Math.abs(Math.hypot(s.p.x - s.a.x, s.p.z - s.a.z) - 0.52) < 0.02);
  act("sip", 55);
  assert.equal(status().sips, capacity);
  assert.equal(status().phase, "waiting");
  act("decline", 1.1);
  assert.equal(status().owner, 0);
  act("give", 3);
  act("accept", 0.4);
  assert.equal(status().owner, 0);
  wait(0.45);
  assert.equal(status().owner, 1);
  wait(1);
  act("sip", 0.68);
  assert.equal(status().sips, capacity);
  act("sip", 3);
  assert.equal(status().sips, capacity - 1);
  act("put", 12);
  assert.equal(status().owner, -1);
});
test("reverse direction, withdrawal on movement, empty glass and explicit refill", () => {
  const { wait, act, status } = room(60);
  act("take:1", 16);
  assert.equal(status().owner, 1);
  act("give", 17);
  assert.equal(status().phase, "waiting");
  wait(0.04, { x: 0, z: 0.4 });
  wait(2);
  assert.equal(status().owner, 1);
  act("give", 5);
  act("accept", 2);
  assert.equal(status().owner, 0);
  for (let i = 0; i < capacity; i++) act("sip", 2.5);
  assert.equal(status().sips, 0);
  assert(!status().actions.includes("prop:sip"));
  act("refill", 1);
  assert.equal(status().sips, 0);
  act("put", 12);
  act("refill", 0.25);
  assert.equal(status().sips, 0);
  wait(33);
  assert.equal(status().sips, capacity);
  assert.equal(status().owner, -1);
});
test("cancelled route does not claim the glass; a held cup survives a cancelled offer", () => {
  const { s, act, status } = room();
  act("take:1", 0.4);
  act("cancel", 10);
  assert.equal(status().owner, -1);
  act("take:0", 12);
  act("give", 0.24);
  act("cancel", 6);
  assert.equal(status().owner, 0);
  perform(s, "read");
  perform(s, "hug");
  assert(!s.wantBook && !s.wantHug);
  assert.equal(status().owner, 0);
  act("lamp:0");
  assert.deepEqual(status().lights, [false, true]);
});
test("restores light levels and half a glass, never a handoff or chat, on refresh", (t) => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (desc) Object.defineProperty(globalThis, "localStorage", desc);
    else delete globalThis.localStorage;
  });
  let raw = '{"sips":-1,"lights":[true,99]}';
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => raw, setItem: (_, value) => (raw = value) },
  });
  const { act, status } = room();
  assert.equal(status().sips, capacity);
  act("night:0");
  act("lamp:1");
  act("take:0", 6);
  act("sip", 3);
  act("sip", 3);
  act("put", 8);
  assert.deepEqual(JSON.parse(raw), { lights: [true, false], night: [true, false], sips: 2 });
  const copy = room();
  assert.equal(copy.status().sips, 2);
  assert.equal(copy.status().owner, -1);
  assert.deepEqual(copy.status().night, [true, false]);
  assert.deepEqual(copy.status().lights, [true, false]);
  copy.act("take:0", 6);
  copy.act("give", 22);
  assert.equal(copy.status().phase, "waiting");
  const reopened = room();
  assert.equal(reopened.status().phase, "idle");
  assert.equal(reopened.status().owner, -1);
  assert.equal(reopened.status().sips, 2);
});
test("the marked landing spot is on the nightstand and clear of book and phone", () => {
  const r = 0.034;
  assert(stand.x - r > 3.49 && stand.x + r < 3.87 && stand.z - r > 3.955 && stand.z + r < 4.36);
  assert(stand.z + r < 4.099 && stand.x + r < 3.731);
  assert(Math.abs(stand.y - 0.05 - 0.42) < 1e-6);
});
