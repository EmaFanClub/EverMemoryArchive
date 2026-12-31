import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ai from "../scene/entry.mjs";
import { motionSample, poseView } from "../scene/pose-frame.mjs";
import { createWalking } from "../rig/walking.mjs";
import { V } from "../rig/math.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function live() {
  const s = ai.initial();
  ai.liveStage(s);
  const frame = {
    status: "ready", age: 0, activity: "reading", timing: { at: 1000 },
    habitat: { v: 1, at: "desk", revision: 1, layout: 0, hand: null, version: null,
      page: null, vase: false, bins: { table: [10, 9, 8], night: [2], sofa: [], tray: [] } },
    home: { v: 1, rev: 1, active: null, available: [],
      state: [0, 0, 0, 0, 2, 0], plants: [[0, 87], [5, 3], [80, 50], [15, 31]] },
  };
  assert(ai.mergeHome(s, frame, ai.residentPose));
  return s;
}
function track() {
  const { moveFeet } = createWalking({ deckFoot() {} });
  return (view, slot = 0, deck = -1) => {
    const sample = motionSample(view, slot);
    const { x, z } = sample.actor;
    return moveFeet(sample, V(x, 0, -z), cfg.beat, () => 0, deck);
  };
}

test("presentation layers can replace a visual transform but not the lifetime of either actor", () => {
  const s = live(), v = ai.homePose(s);
  assert.notEqual(s, v);
  const nested = poseView(v);
  nested.a = { ...nested.a, yaw: 1.6 };
  assert.notEqual(nested.a, s.a);
  assert.equal(motionSample(nested, 1).actor, nested.a);
  assert.equal(motionSample({ ...nested }, 1).owner, s.a);
  assert.equal(motionSample(nested, 0).owner, s.p);
  assert.notEqual(motionSample(structuredClone(nested), 1).owner, s.a);
  assert.deepEqual(Object.getOwnPropertySymbols(s), []);
  assert.deepEqual(JSON.parse(JSON.stringify(v)), JSON.parse(JSON.stringify(structuredClone(v))));
  const prior = s.a;
  s.a = { ...s.a };
  assert.notEqual(motionSample(ai.homePose(s), 1).owner, prior);
  assert.equal(motionSample(ai.homePose(s), 0).owner, s.p);
});

for (const fps of [15, 30, 60]) test("live gait matches unprojected gait across sync gaps at " + fps + " fps", () => {
  const s = live(), raw = track(), liveTrack = track();
  let side = 0, swaps = 0, planted = 0, previous;
  for (let i = 0; i < 3 * fps; i++) {
    for (let n = 0; n < 60 / fps; n++) ai.step(s, { x: -1, z: 0 }, cfg, 1 / 60);
    // Simulate a stale then fresh projection without resetting either actor.
    if (i === fps) s.house.receivedAt = s.now - 33;
    if (i === fps + 4) s.house.receivedAt = s.now;
    const view = ai.homePose(s);
    const current = liveTrack(view), expected = raw(s);
    const feet = current.feet.map(foot => foot.p);
    assert.equal(current.run, expected.run);
    for (const j of [0, 1]) assert(feet[j].distanceTo(expected.feet[j].p) < 1e-8);
    const split = feet[0].x - feet[1].x;
    if (Math.abs(split) > .09) {
      if (side && Math.sign(split) !== side) swaps++;
      side = Math.sign(split);
    }
    if (previous && feet.some((p, j) => p.distanceTo(previous[j]) < .003)) planted++;
    previous = feet;
  }
  assert(swaps >= 4, "characters must actually alternate feet");
  assert(planted > fps, "one foot should stay on the floor, not slide with the root");
});

test("each solver resets only on its own discontinuities and releases a stopped step", () => {
  for (const reset of ["actor", "clock", "pause", "warp", "seat", "lift", "deck", "stop"]) {
    const s = live(), walk = track();
    let previous;
    for (let i = 0; i < 15; i++) {
      s.now += 1 / 30;
      s.p.x -= .024;
      previous = walk(ai.homePose(s));
    }
    assert(previous.run > .6);
    s.now += 1 / 30;
    if (reset === "actor") s.p = { ...s.p };
    if (reset === "clock") s.now = 0;
    if (reset === "pause") s.now += .5;
    if (reset === "warp") s.p.z += 1;
    if (reset === "seat") s.places.roles[0].down = .6;
    if (reset === "lift") s.p.lift = { up: true };
    if (reset === "stop") {
      for (let i = 0; i < 32; i++) { s.now += 1 / 30; walk(ai.homePose(s)); }
    }
    const result = walk(ai.homePose(s), 0, reset === "deck" ? 2 : -1);
    assert(result.run < .001, reset);
    assert(result.feet.every(f => Math.abs(f.p.y - .057) < .001), reset);
  }
});
