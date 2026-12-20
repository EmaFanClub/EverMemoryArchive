import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  interact,
  holdTouch,
  stopInteraction,
  switchInteractionMode,
} from "../scene/entry.mjs";
import { createActivities } from "../rig/activities.mjs";
import { nest } from "../rig/bed.mjs";
import { createQuilt } from "../rig/quilt.mjs";
import * as T from "three";
const config = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function run(s, frames, walk = 0) {
  for (let i = 0; i < frames; i++) step(s, { x: walk, z: 0 }, config, 1 / 60);
}
const sleeping = initial();
perform(sleeping, "life:sleep");
run(sleeping, 1800);
assert.equal(sleeping.daily.phase, "doing");
const commands = ["hug", "patHer", "kissMe"];
function pair() {
  const s = structuredClone(sleeping);
  for (const cmd of commands) interact(s, cmd, "stay");
  run(s, 114);
  return s;
}
test("sleep: three independent contacts; no wake, floor approach, or mode replay", () => {
  const s = pair();
  const slots = () => [s.daily.embrace, s.touches.pat, s.touches.kiss];
  assert.deepEqual(
    slots().map((v) => v.phase),
    ["hold", "stroke", "stroke"],
  );
  assert.ok(!s.hug && !s.wantHug && !s.nearPair);
  const preserved = slots();
  const clocks = () => [s.daily.embrace.clock, s.touches.pat.time, s.touches.kiss.time];
  for (const cmd of commands) assert.ok(switchInteractionMode(s, "still", cmd));
  const then = clocks();
  run(s, 500);
  assert.deepEqual(clocks(), then);
  assert.ok(slots().every((v, i) => v === preserved[i] && (v.wrap || v.weight) === 1));
  for (const [i, cmd] of commands.entries()) {
    assert.ok(switchInteractionMode(s, "stay", cmd));
    run(s, 8);
    assert.ok(clocks()[i] > then[i]);
  }
  stopInteraction(s, "hug");
  run(s, 60);
  assert.ok(!s.daily.embrace && s.touches.pat && s.touches.kiss);
  stopInteraction(s, "kissMe");
  run(s, 60);
  assert.ok(s.touches.pat && !s.touches.kiss);
  stopInteraction(s, "patHer");
  run(s, 60);
  assert.ok(!s.pat && !s.hugIntent);
  assert.equal(s.daily.phase, "doing");
  assert.equal(s.daily.serial, sleeping.daily.serial);
});
test("sleep: once, alternate turns, per-device release, wake and walk", () => {
  for (const cmd of ["hug", "patHer", "patMe", "kissHer", "kissMe", "kissBoth", "patBoth"]) {
    const s = structuredClone(sleeping);
    perform(s, cmd);
    run(s, 71);
    assert.equal(
      cmd === "hug" ? s.daily.embrace.phase : s.pat.context,
      cmd === "hug" ? "hold" : "bed",
    );
    run(s, 600);
    assert.ok(!s.pat && !s.daily.embrace && !s.hugIntent);
    holdTouch(s, cmd, true, "finger");
    run(s, 76);
    holdTouch(s, cmd, false, "another");
    assert.ok(s.pat || s.daily.embrace);
    holdTouch(s, cmd, false, "finger");
    run(s, 72);
    assert.ok(!s.pat && !s.daily.embrace && !s.hugIntent);
    assert.equal(s.daily.phase, "doing");
  }
  for (const how of ["end", "walk", "switch", "stop"]) {
    const s = structuredClone(pair());
    if (how === "stop") interact(s, "stop");
    if (how === "end") perform(s, "life:end");
    if (how === "switch") perform(s, "life:game");
    run(s, 316, how === "walk" ? 1 : 0);
    assert.ok(!s.pat && !s.hugIntent && !s.hug && !s.nearPair && !s.daily?.embrace);
    assert.equal(s.daily?.id, how === "switch" ? "game" : how === "stop" ? "sleep" : undefined);
  }
});
test("sleep: wait for the pillow before reaching; other activities keep their own gates", () => {
  const s = initial();
  perform(s, "life:sleep");
  for (let i = 0; i < 3600 && s.daily.phase === "going"; i++) run(s, 1);
  assert.equal(s.daily.phase, "settling");
  interact(s, "patBoth", "stay");
  interact(s, "hug", "still");
  run(s, 30);
  assert.equal(s.pat.weight, 0);
  assert.equal(s.daily.embrace.wrap, 0);
  run(s, 300);
  assert.equal(s.pat.context, "bed");
  assert.equal(s.daily.embrace.phase, "hold");
  const first = s.pat.giver;
  run(s, 235);
  assert.notEqual(s.pat.giver, first);
  const guarded = structuredClone(sleeping);
  guarded.daily.id = "wash";
  for (const cmd of commands) interact(guarded, cmd, "still");
  assert.ok(!guarded.pat && !guarded.hugIntent && !guarded.daily.embrace);
});
test("sleep: narrow neutral pose, one shared moving cover, no static valley", () => {
  const group = new T.Group(),
    quilt = createQuilt(group);
  const { dayPose } = createActivities({ stage: group, actors: [{}, {}] });
  function draw(s) {
    const poses = [0, 1].map((j) =>
      dayPose({ hip: new T.Vector3(), q: new T.Quaternion(), arms: [{}, {}] }, s, j),
    );
    nest(s, poses);
    const rigs = poses.map((f) => ({ pos: () => new T.Vector3(f.hip.x, 0.707, -3.24) }));
    quilt.drape(1, ...poses, rigs);
    const distance = poses[0].hip.distanceTo(poses[1].hip);
    const points = quilt.geometry.attributes.position.array.slice();
    assert.ok(points.every(Number.isFinite));
    return { distance, points };
  }
  const neutral = draw(sleeping);
  assert.ok(neutral.distance > 0.21 && neutral.distance < 0.28);
  for (const cmd of commands) {
    const s = structuredClone(sleeping);
    interact(s, cmd, "stay");
    run(s, 96);
    const active = draw(s);
    assert.ok(active.distance > 0.14 && active.distance < 0.21);
    const delta = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    assert.ok(delta(neutral.points, active.points) > 0.019);
    run(s, 48);
    assert.ok(delta(active.points, draw(s).points) > 0.001);
  }
});
