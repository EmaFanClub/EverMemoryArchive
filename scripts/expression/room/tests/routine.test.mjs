import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { perform, step, initial, objectSnapshot } from "../scene/entry.mjs";
import { retireRoutine } from "../scene/routine.mjs";
const c = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const idle = (s, seconds) => {
  for (let k = 0; k < seconds * 30; k++) step(s, { x: 0, z: 0 }, c, 1 / 30);
};
test("no elapsed time, stored plan or retired cue chooses a new destination", () => {
  const s = initial();
  const place = [s.a.x, s.a.z, s.p.x, s.p.z];
  s.routine = { enabled: true, phase: "ready", activity: "book", elapsed: 49 };
  s.soloLeaf = { open: 1 };
  perform(s, "routine:on");
  idle(s, 600);
  assert.equal(s.mode, "game");
  assert.equal(s.routine, undefined);
  assert.equal(s.soloLeaf, undefined);
  assert.deepEqual([s.a.x, s.a.z, s.p.x, s.p.z], place);
  assert.equal(objectSnapshot(s).owner, -1);
  assert.equal(s.daily ?? null, null);
  perform(s, "come");
  idle(s, 17);
  assert.equal(s.mode, "talk");
});
test("hot migration abandons only the rehearsal trip, not manual input", () => {
  const s = initial();
  s.routine = { phase: "going", activity: "rain" };
  s.placeQueue = ["herBalcony", "mySofa"];
  retireRoutine(s);
  assert.deepEqual(s.placeQueue, ["mySofa"]);
  const a = { seat: "", want: "sofa", phase: "walk" };
  s.places = { roles: [{}, a] };
  s.routine = { phase: "going", activity: "rest" };
  retireRoutine(s);
  assert.equal(a.want, "");
  assert.equal(a.reroute, true);
  a.want = "sofa";
  a.reroute = false;
  s.routine = { phase: "going", activity: "rest", manual: true };
  retireRoutine(s);
  assert.equal(a.want, "sofa");
  assert.equal(a.reroute, false);
});
test("a user-selected sofa stay is not commandeered, even after a long idle", () => {
  const s = initial();
  perform(s, "togetherSofa");
  idle(s, 180);
  assert.deepEqual(
    s.places.roles.map((r) => r.seat),
    ["sofa", "sofa"],
  );
  assert.equal(s.routine, undefined);
});
