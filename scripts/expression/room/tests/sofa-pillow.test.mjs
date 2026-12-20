import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  perform,
  step,
  sofaSnapshot,
  activityDefinitions,
  activeActivities,
} from "../scene/entry.mjs";
import { holdTouch, switchInteractionMode } from "../scene/touch.mjs";
import { primaryAction, vinylSnapshot } from "../scene/vinyl.mjs";
const config = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function run(s, cmd, n = 2, inp = { x: 0, z: 0 }) {
  if (cmd) perform(s, cmd);
  for (let i = 0; i < Math.round(30 * n); i++) step(s, inp, config, 1 / 30);
  return sofaSnapshot(s);
}
const start = (k = 1) => {
  const s = initial();
  const v = run(s, "sofa:pillow:" + k, 33);
  assert.ok(v.both);
  assert.equal(v.pillow?.phase, "resting");
  return s;
};
const find = (s, id) => activeActivities(s).active.find((a) => a.id === id);

test("lap pillow works from either seat with either host, and does not swap the actors", () => {
  for (const slot of [0, 1])
    for (const guest of [1, 0]) {
      const s = initial(),
        host = 1 - guest;
      run(s, "sofa:seat:0:" + slot, 0.2);
      run(s, "sofa:seat:1:" + (1 - slot), 30);
      run(s, "sofa:task:" + host + ":read");
      const book = s.activities.actors[host].book;
      run(s, "sofa:lean");
      const v = run(s, "sofa:pillow:" + guest, 7);
      assert.equal(v.people[0].slot, slot);
      assert.equal(v.pillow.guest, guest);
      assert.equal(v.pillow.host, host);
      assert.equal(v.pillow.phase, "resting");
      assert.equal(v.people[guest].task, "nap");
      assert.equal(s.activities.actors[host].book, book);
      assert.equal(s.sofa.near, 0);
      assert.deepEqual(find(s, "pillow").roles, { host, guest });
      assert.deepEqual(find(s, "throw").roles.occupants, [guest]);
      run(s, "sofa:pat:" + guest + ":stay");
      assert.equal(find(s, "stroke").roles.host, host);
    }
});

test("stroke, hold, turn pages, resume, stop, without either a second reach or a lost ribbon", () => {
  const s = start();
  run(s, "sofa:task:0:read");
  run(s, "sofa:pat:1:stay");
  const h = s.pat;
  assert.equal(h.context, "pillow");
  assert.equal(h.weight, 1);
  const t = h.time;
  run(s, "sofa:pat:1:still");
  run(s, "sofa:next:0");
  run(s, "sofa:pin:0");
  assert.equal(s.pat, h);
  assert.equal(h.time, t);
  assert.equal(s.library.marks[8].pin, 1);
  assert.equal(sofaSnapshot(s).pillow.stroke, "still");
  run(s, "sofa:pat:1:stay", 0.2);
  assert.equal(s.pat, h);
  assert.ok(h.time > t);
  assert.equal(h.weight, 1);
  run(s, "sofa:pat:1:stop");
  assert.ok(!s.pat);
  assert.equal(s.sofa.pillow.k, 1);
  run(s, "sofa:pat:1:once", 5);
  assert.ok(!s.pat);
  assert.equal(s.activities.actors[0].book.page, 1);
});

test("the normal gesture dock and physical key releases share the same live hand", () => {
  const s = start(0);
  run(s, "patHer");
  assert.ok(!s.pat);
  holdTouch(s, "patMe", true, "device", "stay");
  run(s, null, 1.2);
  assert.equal(s.pat.giver, 1);
  assert.equal(s.pat.context, "pillow");
  assert.ok(switchInteractionMode(s, "still", "patMe"));
  assert.equal(sofaSnapshot(s).pillow.stroke, "still");
  holdTouch(s, "patMe", false, "device");
  run(s, null);
  assert.ok(!s.pat);
  assert.equal(find(s, "pillow").phase, "resting");
});

test("swapping mid-stroke clears the hand, sits up, puts the book down and changes roles in order", () => {
  const s = start();
  run(s, "sofa:task:0:read");
  run(s, "sofa:next:0");
  run(s, "sofa:pat:1:stay");
  run(s, "sofa:pillow:0", 0.2);
  assert.equal(s.sofa.pillow.guest, 1);
  assert.equal(s.sofa.pillow.k, 1);
  assert.ok(s.pat.cancelled);
  let upright = false;
  for (let i = 0; i < 240; i++) {
    const v = run(s, null, 1 / 30);
    if (s.sofa.pillow.k === 0) upright = true;
    if (v.pillow.guest === 0) assert.ok(upright && !s.pat);
    if (v.pillow.guest === 0 && s.sofa.pillow.k > 0)
      assert.equal(s.activities.actors[0].book, null);
  }
  assert.equal(s.sofa.pillow.k, 1);
  const view = run(s, "sofa:task:1:read");
  assert.deepEqual([view.people[1].index, view.people[1].page], [8, 1]);
  assert.equal(view.people[0].task, "nap");
  assert.equal(run(s, "sofa:pat:0:stay").pillow.stroke, "stay");
});

test("existing covers, cushion ownership and in-flight page turns unwind before the head descends", () => {
  const s = initial();
  run(s, "togetherSofa", 28);
  run(s, "sofa:task:1:read");
  run(s, "sofa:lap:0:0");
  run(s, "sofa:back:1:1");
  run(s, "sofa:cover:0");
  run(s, "sofa:next:1", 0.1);
  run(s, "sofa:pillow:1", 0.25);
  assert.equal(s.sofa.pillow.k, 0);
  run(s, null, 6);
  assert.equal(s.library.marks[8].page, 1);
  assert.deepEqual(s.library.loans, [null, null]);
  assert.ok(sofaSnapshot(s).available.every(Boolean));
  run(s, "sofa:lap:0:0");
  run(s, "sofa:cover:0");
  assert.deepEqual(find(s, "throw").roles.occupants, [1]);
  assert.ok(sofaSnapshot(s).available.every(Boolean));
  assert.equal(run(s, "sofa:task:1:read").people[1].task, "nap");
  const v = run(s, "sofa:rise", 4);
  assert.ok(v.both && !v.pillow);
  assert.deepEqual(
    v.people.map((a) => a.cover),
    [true, false],
  );
});

test("the activity projection distinguishes music, attention, reading, contact, posture and items", () => {
  const s = start();
  run(s, "sofa:task:0:read");
  run(s, "sofa:listen:0");
  run(s, "sofa:pat:1:stay");
  const v = vinylSnapshot(s);
  assert.equal(primaryAction(v), "listen");
  assert.equal(s.vinyl.phase, "idle");
  assert.ok(!find(s, "record") && !find(s, "listen"));
  // Project the state of an already live transport. No device access.
  s.vinyl.phase = "playing";
  assert.equal(primaryAction(vinylSnapshot(s)), "pause");
  const summary = activeActivities(s);
  assert.equal(summary.version, 2);
  assert.deepEqual(summary.active.map((a) => a.id).sort(), [
    "listen",
    "nap",
    "pillow",
    "read",
    "record",
    "stroke",
    "throw",
  ]);
  const keys = summary.active.flatMap((a) => a.resources);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("actor:0.innerHand") && keys.includes("actor:0.outerHand"));
  assert.deepEqual(
    new Set(summary.active.map((a) => a.category)),
    new Set(["company", "rest", "reading", "music", "furnishing"]),
  );
  for (const item of summary.active)
    assert.deepEqual(Object.keys(item.roles), activityDefinitions[item.id].roles);
  assert.equal(JSON.stringify(summary).includes("lines"), false);
  s.vinyl.phase = "paused";
  assert.ok(!find(s, "listen") && find(s, "stroke") && find(s, "read"));
});

test("interruptions, walking and the desk wait for a safe return and do not strand a seat", () => {
  for (const guest of [0, 1]) {
    const s = start(guest);
    run(s, "sofa:pat:" + guest + ":stay");
    run(s, null, 0.12, { x: -1, z: 0 });
    assert.equal(s.places.roles[0].seat, "sofa");
    const v = run(s, null, 13);
    assert.ok(!v.pillow && !s.pat);
    assert.deepEqual(
      v.people.map((a) => a.seated),
      [false, true],
    );
    run(s, "sofa:pillow:" + guest, 26);
    assert.equal(s.sofa.pillow.k, 1);
    const out = run(s, "herDesk", 26);
    assert.ok(out.people[0].seated && !out.pillow);
    assert.equal(s.places.roles[1].seat, "desk");
  }
});

test("cancel mid-lowering or switch back to shoulder lean without snapping, phantom touch or blocked movement", () => {
  const s = initial();
  run(s, "togetherSofa", 26);
  run(s, "sofa:pillow:0", 1.6);
  const old = s.sofa.pillow.k;
  assert.ok(old > 0 && old < 1);
  run(s, "sofa:pat:0:stay", 1 / 30);
  assert.ok(!s.pat);
  run(s, "sofa:lean", 0.1);
  assert.ok(s.sofa.pillow.k > 0 && s.sofa.pillow.k < old);
  const v = run(s, null, 5);
  assert.ok(!v.pillow && v.both && v.near);
  assert.equal(s.sofa.lean, 1);
  run(s, "bothUp", 22);
  assert.equal(s.places, null);
});
