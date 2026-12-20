import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initial, perform, step, sofaSnapshot, shelfSnapshot } from "../scene/entry.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const tick = (s, duration, input = { x: 0, z: 0 }) => {
  for (let i = 0; i < Math.round(duration * 30); i++) step(s, input, cfg, 1 / 30);
};
const act = (s, cmd, n = 2) => {
  perform(s, cmd);
  tick(s, n);
  return sofaSnapshot(s);
};
const seated = (cmd = "togetherSofa") => {
  const s = initial();
  assert.ok(act(s, cmd, 27).both);
  return s;
};
const gap = (s) => Math.round(1000 * Math.abs(s.p.z - s.a.z));

test("sitting close eases both ways while the same people keep reading and napping", () => {
  const s = seated();
  assert.equal(gap(s), 618);
  act(s, "sofa:task:0:read");
  act(s, "sofa:lap:1:1");
  act(s, "sofa:task:1:nap");
  act(s, "sofa:share");
  const first = s.activities.actors[0].book;
  act(s, "sofa:lean", 0.5);
  assert.ok(gap(s) < 618 && gap(s) > 264);
  assert.equal(s.sofa.lean, 0);
  tick(s, 2);
  assert.equal(gap(s), 264);
  assert.equal(s.sofa.lean, 1);
  act(s, "sofa:next:0");
  const view = act(s, "sofa:space");
  assert.equal(gap(s), 618);
  assert.equal(s.sofa.lean, 0);
  assert.equal(s.activities.actors[0].book, first);
  assert.equal(first.page, 1);
  assert.deepEqual(
    view.people.map((p) => [p.task, p.pad, p.cover]),
    [
      ["read", "", true],
      ["nap", "陶红抱枕", true],
    ],
  );
  assert.ok(view.both);
  assert.ok(act(s, "sofa:fold").people.every((p) => !p.cover));
});

test("reserve one side during approach and let the companion take the free seat", () => {
  for (const first of [0, 1])
    for (const slot of [0, 1]) {
      const s = initial();
      act(s, "sofa:seat:" + first + ":" + slot, 0.6);
      const v = act(s, "sofa:seat:" + (1 - first) + ":" + slot, 30);
      assert.ok(v.both, JSON.stringify(s.places?.roles));
      assert.equal(v.people[first].slot, slot);
      assert.equal(v.people[1 - first].slot, 1 - slot);
      assert.equal(Math.sign(s.a.z - s.p.z), slot === first ? 1 : -1);
      assert.equal(act(s, "sofa:lean").near, true);
      assert.equal(gap(s), 264);
      assert.equal(act(s, "sofa:up:" + first, 12).people[1 - first].seated, true);
      assert.ok(act(s, "sofa:pair", 25).both);
      assert.equal(gap(s), 618);
    }
});

test("personal loans are distinct, protect the shelf copies and retain separate ribbons", () => {
  const s = seated("sofa:lean");
  assert.equal(gap(s), 264);
  act(s, "sofa:task:0:read");
  act(s, "sofa:back:1:1");
  const v = act(s, "sofa:task:1:read");
  assert.deepEqual(
    v.people.map((a) => a.index),
    [8, 9],
  );
  assert.notEqual(s.activities.actors[0].book.color, s.activities.actors[1].book.color);
  assert.equal(v.people[1].at, "back");
  act(s, "folio:select:8");
  const shelf = shelfSnapshot(s);
  assert.equal(shelf.place, "沙发上");
  assert.ok(!shelf.actions.includes("read") && !shelf.actions.includes("night"));
  act(s, "sofa:next:0");
  act(s, "sofa:pin:0");
  act(s, "sofa:prev:0");
  assert.deepEqual(
    sofaSnapshot(s).people.map((a) => [a.page, a.pin]),
    [
      [0, 1],
      [0, null],
    ],
  );
  act(s, "sofa:ribbon:0");
  act(s, "sofa:task:0:idle");
  assert.deepEqual(s.library.loans, [null, 9]);
  assert.equal(shelfSnapshot(s).place, "茶几");
  assert.equal(s.library.bins.table.at(-1), 8);
  const b = act(s, "sofa:task:0:read").people[0];
  assert.deepEqual([b.index, b.page, b.pin], [8, 1, 1]);
  assert.deepEqual(new Set(s.library.bins.table), new Set([8, 9, 10]));
});

test("the two cushions are exclusive, passable and never occupy a reader's hands", () => {
  const s = seated();
  act(s, "sofa:lap:0:0", 0.1);
  act(s, "sofa:lap:1:0");
  assert.deepEqual(
    sofaSnapshot(s).people.map((p) => p.pad),
    ["雾蓝抱枕", ""],
  );
  assert.equal(act(s, "sofa:task:0:read").people[0].task, "idle");
  act(s, "sofa:give:0", 0.3);
  act(s, "sofa:give:1");
  assert.deepEqual(
    sofaSnapshot(s).people.map((p) => p.pad),
    ["", "雾蓝抱枕"],
  );
  act(s, "sofa:task:0:read");
  act(s, "sofa:give:1");
  act(s, "sofa:lap:0:0");
  assert.deepEqual(
    sofaSnapshot(s).people.map((p) => p.pad),
    ["雾蓝垫背", ""],
  );
  assert.equal(s.activities.actors[0].task, "read");
  act(s, "sofa:lap:1:1");
  act(s, "sofa:give:1");
  assert.deepEqual(
    sofaSnapshot(s).people.map((p) => p.pad),
    ["雾蓝垫背", "陶红抱枕"],
  );
  assert.deepEqual(act(s, "sofa:put:0").available, [true, false]);
});

test("WASD preserves a carried book but releases the local props; the last person folds the throw", () => {
  const s = seated("sofa:lean");
  act(s, "sofa:task:0:read");
  act(s, "sofa:task:1:nap");
  act(s, "sofa:back:0:0");
  act(s, "sofa:lap:1:1");
  act(s, "sofa:share");
  tick(s, 0.2, { x: -1, z: 0 });
  tick(s, 12);
  const v = sofaSnapshot(s);
  assert.equal(v.near, false);
  assert.deepEqual(
    v.people.map((p) => [p.seated, p.cover, p.task]),
    [
      [false, false, "read"],
      [true, true, "nap"],
    ],
  );
  assert.deepEqual(v.available, [true, false]);
  assert.deepEqual(s.library.loans, [8, null]);
  act(s, "activity:task:0:idle");
  assert.deepEqual(s.library.loans, [null, null]);
  const last = act(s, "herUp", 10);
  assert.deepEqual(last.available, [true, true]);
  assert.ok(s.sofa.people.every((a) => a.cloth === 0));
  assert.equal(s.places, null);
});

test("calling from a single aisle seat preserves the caller’s page, side and throw", () => {
  const s = initial();
  const alone = act(s, "sofa:seat:0:1", 18);
  assert.ok(alone.people[0].seated && !alone.people[1].seated);
  act(s, "sofa:task:0:read");
  act(s, "sofa:next:0");
  act(s, "sofa:cover:0");
  const v = act(s, "come", 22);
  assert.ok(v.both);
  assert.equal(v.people[0].page, 1);
  assert.deepEqual(
    v.people.map((p) => [p.slot, p.cover]),
    [
      [1, true],
      [0, false],
    ],
  );
  act(s, "sofa:task:1:window");
  act(s, "sofa:lean");
  assert.equal(s.sofa.people[1].window, 1);
  assert.equal(s.activities.actors[0].task, "read");
});

test("a move to the desk and back does not pull the other person off the sofa", () => {
  const s = seated("sofa:lean");
  act(s, "sofa:task:1:read");
  act(s, "sofa:next:1");
  act(s, "sofa:back:1:0");
  act(s, "sofa:share");
  const view = act(s, "myDesk", 28);
  assert.equal(s.places.roles[0].seat, "desk");
  assert.ok(!view.near && view.people[1].seated);
  assert.equal(view.people[1].page, 1);
  assert.equal(view.people[1].pad, "雾蓝垫背");
  assert.equal(view.people[1].cover, true);
  const together = act(s, "sofa:lean", 28);
  assert.ok(together.both && together.near);
  assert.equal(together.people[1].page, 1);
  assert.equal(gap(s), 264);
});

test("separation during a lean and exit during handoff release the aisle", () => {
  const s = seated();
  act(s, "sofa:lap:1:0");
  act(s, "sofa:lean", 1.1);
  assert.ok(s.sofa.lean > 0 && s.sofa.lean < 1);
  act(s, "sofa:pair");
  assert.equal(gap(s), 618);
  act(s, "sofa:give:1", 0.27);
  const v = act(s, "sofa:up:0", 18);
  assert.equal(s.places.roles[0].seat, "");
  assert.ok(v.people[1].seated);
  assert.ok(v.available.every(Boolean));
});
