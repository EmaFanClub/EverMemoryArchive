import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initial, liveStage, perform, step, mergeHome, homePose, residentPose } from "../scene/entry.mjs";
import { createActivities } from "../rig/activities.mjs";
import { bedSeat } from "../rig/bed-seat.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const { dayPose } = createActivities({});
const idle = { x: 0, z: 0 };
function animate(s, seconds, input = idle) {
  for (let i = 0; i < seconds * 30; i++) step(s, input, cfg, 1 / 30);
}
function sleepingResident() {
  const s = initial(), t = 1797696200;
  liveStage(s);
  const frame = {
    status: "ready", activity: "resting", age: 0, timing: { at: t, seq: 10 },
    habitat: {
      v: 1, at: "night", hand: null, revision: 2, layout: 0, vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] }, version: null, page: null,
    },
    home: {
      v: 1, night: true, rev: 1, active: ["sleep", t - 100, t + 12000], available: [],
      cups: [0, 0], plates: [0, 0], visitor: [], state: [0, 0, 0, 0, 2, 0],
      plants: [[0, 87], [5, 3], [80, 50], [15, 31]],
    },
  };
  assert.ok(mergeHome(s, frame, residentPose));
  return s;
}
const sleepingX = s => dayPose({ arms: [{}, {}] }, homePose(s), 1).hip.x;
const sittingX = s => bedSeat({ arms: [{}, {}], feet: [{}, {}] }, s.p, 1, s.now, 0).hip.x;

test("myBedSeat reaches the unoccupied half without stepping over the rendered sleeper", () => {
  for (const [x, z] of [
    [3.47, 3.17], [4.06, 2.97], [5.3, 3], [4.7, 2.52], [5.25, 4.06],
    [5.07, 5.1], [3.5, 1.47], [4.98, 3.44], [4.55, 2.23], [4.88, 2.6],
    // A resident can also settle while a visitor is already on the mattress.
    [4.82, 3.65], [4.26, 3.11], [4.8, 2.74],
  ]) {
    const s = sleepingResident(), hip = sleepingX(s);
    Object.assign(s.p, { x, z });
    const gap = () => Math.hypot(s.p.x - hip, Math.max(3.07 - s.p.z, s.p.z - 3.84, 0));
    const start = gap();
    let min = start;
    perform(s, "myBedSeat");
    for (let i = 0; i < 17 * 30; i++) {
      step(s, idle, cfg, 1 / 30);
      min = Math.min(min, gap());
    }
    assert.equal(s.places.roles[0].seat, "bed", `start ${x},${z}`);
    assert.ok(min >= Math.min(start, .34) - 1e-6, `start ${x},${z} gap ${min}`);
    assert.ok(sittingX(s) - hip >= .445);
    assert.equal(sleepingX(s), hip);
    assert.equal(s.house.dwelling.active[0], "sleep");
  }
});

test("a seat retained from the old build reanchors without moving the sleeper, including a phone glance", () => {
  const s = sleepingResident(), h = s.house, hip = sleepingX(s);
  Object.assign(s.places.roles[0], { seat: "bed", want: "bed", site: "bed", down: 1, phase: "idle", slot: 1 });
  Object.assign(s.p, { x: 4.4, z: 3.62 });
  s.a.x = 5.04;
  h.dwelling.glance = [(h.recordedAt - 3) * 1000, (h.recordedAt + 6) * 1000, 0];
  animate(s, 1);
  assert.equal(homePose(s).night.slots[1].glance.lift, 1);
  assert.equal(sleepingX(s), hip);
  assert.ok(sittingX(s) - hip >= .445);
  const right = sittingX(s);
  animate(s, 7);
  assert.equal(homePose(s).night.slots[1].glance, undefined);
  assert.equal(sleepingX(s), hip);
  assert.equal(sittingX(s), right);
  assert.equal(s.places.active, -1);
});

test("manual movement cannot walk through a sleeping body or snap a standing visitor into a seat", () => {
  const s = sleepingResident(), hip = sleepingX(s);
  Object.assign(s.p, { x: hip, z: 2.4 });
  animate(s, .3);
  assert.equal(s.p.x, hip);
  animate(s, 1, { x: 0, z: 1 });
  assert.ok(s.p.z > 2.4 && s.p.z < 2.72, String(s.p.z));
  assert.equal(s.places.roles[0].seat, "");
  assert.equal(sleepingX(s), hip);
});

test("either actor can sit beside a local sleep without cancelling it", () => {
  for (const j of [0, 1]) {
    const s = initial();
    animate(s, .4);
    perform(s, "activity:task:" + j + ":sleep");
    animate(s, 24);
    const sleeper = j ? s.a : s.p, x = sleeper.x;
    assert.equal(s.night.slots[j].phase, "doing");
    perform(s, (j ? "my" : "her") + "BedSeat");
    animate(s, 21);
    assert.equal(s.night.slots[j].phase, "doing");
    assert.equal(sleeper.x, x);
    assert.equal(s.places.roles[1 - j].seat, "bed");
    assert.ok(s.p.x - s.a.x >= .6);
  }
});
