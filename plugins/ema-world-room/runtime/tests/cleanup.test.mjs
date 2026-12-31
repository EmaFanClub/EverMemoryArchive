import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  initial,
  perform,
  step,
  mealSnapshot,
  objectSnapshot,
  rhythmSnapshot,
  requestMemo,
  setRoomRate,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal, rehearsalView } from "../scene/rehearsal.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const run = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 30);
function until(s, ok) {
  const end = s.now + 145;
  while (!ok() && s.now < end) run(s);
  assert(ok(), JSON.stringify([s.meal?.cleanup, s.meal?.phase, s.places?.active, s.mealNotice]));
}
const st = (s) => s.meal?.cleanup;
const book = (s, j) => s.activities?.actors[j].book;
const done = (s) => st(s)?.phase === "clean";
const round = (h = 1) => {
  const s = initial();
  perform(s, "meal:cook:" + h);
  until(s, () => s.meal.phase === "done");
  return s;
};
for (const h of [0, 1])
  for (const both of [false, true])
    test("from serving to sink, two sets and two wiped surfaces / " + h + "/" + both, () => {
      let s = round(h);
      const worker = both ? 1 - h : h;
      const original = s.meal.bowls.map((b) => b.owner);
      const order = [[], []];
      let overlap = false,
        cleanAt = 0,
        water = 0;
      const seen = new Set(),
        cmd = "meal:" + (both ? "team:" : "wash:") + worker;
      perform(s, cmd);
      assert(st(s));
      perform(s, cmd);
      for (let k = 0; k < 3200 && !done(s); k++) {
        run(s);
        const c = st(s);
        if (k === 185 || k === 807) s = structuredClone(s);
        seen.add(c.phase);
        assert.equal(s.meal.maker, h);
        assert(!c.stopped, c.stopped);
        assert.equal(c.maker, worker);
        assert.deepEqual(
          s.meal.bowls.map((b) => b.owner),
          original,
        );
        assert(!s.meal.heating && !s.meal.pot);
        for (const b of s.meal.bowls) {
          if (order[b.slot].at(-1) !== b.at) order[b.slot].push(b.at);
          if (!b.dirty) assert(b.at === "sink" || b.at === "rack");
          if (b.at === "rack") assert(!b.dirty && !b.spoonDirty);
          assert.equal(b.eaten, 4);
        }
        if (["ascend", "down"].includes(c.phase))
          assert(s.meal.bowls.every((b) => b.at === (c.phase === "ascend" ? "rest" : "rack")));
        if (c.flow) {
          water++;
          assert.equal(c.stool.stage, "stand");
          assert.equal(c.phase, "rinse");
          assert(s.meal.bowls[c.slot].dirty && s.meal.bowls[c.slot].at === "sink");
          assert.equal(rhythmSnapshot(s).people[worker].id, "dishes");
        }
        if (c.wipe?.phase === "wipe" && c.stool.u === 2) {
          assert.equal(rhythmSnapshot(s).people[h].id, "dishes");
          overlap = true;
        }
        const n = s.meal.bowls.filter((b) => !b.dirty).length;
        assert(n >= cleanAt);
        cleanAt = n;
      }
      assert(done(s));
      assert.equal(overlap, both);
      assert.equal(cleanAt, 2);
      for (const route of order)
        assert.deepEqual(route, ["tray", "carried", "rest", "sink", "rack"]);
      assert(seen.has("stow") && st(s).wiped.every(Boolean) && water >= 100 && !st(s).flow);
      assert.equal(s.objects.sips, 4);
      assert.equal(st(s).drawer, 0);
      const prior = structuredClone(st(s));
      perform(s, cmd);
      run(s);
      assert.deepEqual(st(s), prior);
      perform(s, "meal:cook:" + (1 - h));
      until(s, () => s.meal.phase === "done" && !st(s));
      assert(s.meal.bowls.every((b) => b.dirty && b.eaten === 4));
    });
test("no clearing the plates before the second guest is done; never start on a timer", () => {
  const s = initial();
  perform(s, "meal:wash:0");
  assert(!s.meal);
  perform(s, "meal:manual:0");
  until(s, () => s.meal.phase === "eat");
  for (let n = 0; n < 4; n++) {
    perform(s, "meal:bite:0");
    until(s, () => s.meal.bowls.find((b) => !b.owner).bite == null);
  }
  until(s, () => s.meal.bowls.some((b) => b.at === "tray"));
  perform(s, "meal:team:1");
  assert(!st(s));
  perform(s, "meal:auto");
  until(s, () => s.meal.phase === "done");
  for (let k = 0; k < 900; k++) run(s);
  assert(!st(s));
  assert(s.meal.bowls.every((b) => b.dirty && b.at === "tray"));
});
test("pause freezes both workers, closes water, preserves a partly washed set across preview and resumes exactly once", () => {
  const s = round(0);
  perform(s, "meal:team:1");
  for (const check of [
    () => st(s).phase === "collect" && s.places.active >= 0,
    () => st(s).stool.u > 0.5,
    () => st(s).flow,
    () => st(s).slot === 1 && st(s).flow,
    () => st(s).phase === "down",
  ]) {
    until(s, check);
    if (st(s).flow) run(s, 0.85);
    else perform(s, "meal:pause");
    assert(st(s).stopped && !st(s).flow);
    const old = mealSnapshot(s);
    const at = [s.p.x, s.p.z, s.a.x, s.a.z];
    for (let i = 0; i < 31; i++) run(s);
    assert.deepEqual(mealSnapshot(s), old);
    assert.deepEqual([s.p.x, s.p.z, s.a.x, s.a.z], at);
    const c = mealSnapshot(s).cleanup;
    c.wiped[0] = !c.wiped[0];
    c.stool.u = -1;
    if (c.wipe) c.wipe.t = 42;
    assert.deepEqual(mealSnapshot(s), old);
    if (st(s).phase === "rinse") {
      assert(startRehearsal(s, "dishes", true));
      run(s);
      assert(exitRehearsal(s));
      assert.deepEqual(mealSnapshot(s), old);
    }
    perform(s, "meal:resume");
    run(s);
  }
  until(s, () => done(s));
  assert(s.meal.bowls.every((b) => !b.dirty && b.eaten === 4));
});
test("independent reading resumes at the bookmark, turns during cleanup and does not borrow a hand", () => {
  const s = initial();
  perform(s, "activity:go:0:sofa");
  until(s, () => s.places?.roles[0].seat === "sofa");
  perform(s, "activity:task:0:read");
  until(s, () => book(s, 0)?.open === 1);
  perform(s, "meal:cook:1");
  until(s, () => s.meal.phase === "stir");
  perform(s, "activity:next:0");
  until(s, () => s.meal.phase === "done");
  const id = s.meal.book.id;
  assert.equal(s.meal.book.page, 1);
  perform(s, "meal:wash:1");
  until(s, () => st(s).phase === "take");
  perform(s, "meal:read");
  until(s, () => book(s, 0)?.open === 1);
  assert.equal(book(s, 0).id, id);
  assert.equal(book(s, 0).page, 1);
  until(s, () => st(s).flow);
  // The default short book has two spreads. Browse back, then forward again.
  perform(s, "activity:prev:0");
  until(s, () => book(s, 0).page === 0);
  assert(!done(s));
  perform(s, "activity:next:0");
  until(s, () => done(s));
  assert.equal(book(s, 0).page, 1);
  assert.equal(book(s, 0).id, id);
});
test("an occupied reader is not drafted into cleaning, no simultaneous kettle, water, or memo claims", () => {
  const s = round();
  perform(s, "activity:task:0:read");
  until(s, () => book(s, 0)?.open === 1);
  perform(s, "meal:team:1");
  assert(!st(s));
  perform(s, "meal:wash:0");
  assert(!st(s));
  perform(s, "meal:wash:1");
  until(s, () => st(s).flow);
  perform(s, "meal:clear");
  assert(st(s).flow);
  perform(s, "tea:brew:0");
  assert(!s.tea);
  assert(!requestMemo(s, { actor: 1, slot: 0, op: "post", text: "later" }));
  assert(objectSnapshot(s).actions.includes("prop:cancel"));
  perform(s, "prop:cancel");
  assert(!st(s).flow && st(s).stopped);
  perform(s, "meal:resume");
  until(s, () => done(s));
  assert(book(s, 0));
});
test("a paused full reset on the sink steps lowers the right person and leaves the kitchen usable", () => {
  const s = round(0);
  perform(s, "meal:team:1");
  until(s, () => st(s).flow);
  perform(s, "meal:pause");
  perform(s, "meal:clear");
  assert(!s.meal && s.stoolReturn?.sink && s.stoolReturn.maker === 1);
  until(s, () => !s.stoolReturn);
  assert(!s.objects.job);
});
test("rehearsal starts at the last bite, uses the same contacts, and does not clean the original table", () => {
  const s = round(1);
  const original = mealSnapshot(s);
  setRoomRate(s, 8);
  for (const reverse of [false, true]) {
    assert(startRehearsal(s, "dishes", reverse));
    until(s, () => rehearsalView(s).status === "done");
    assert(done(s));
    assert.equal(st(s).maker, +!reverse);
    assert(st(s).wiped.every(Boolean));
    assert(exitRehearsal(s));
    assert.deepEqual(mealSnapshot(s), original);
  }
});

test("washing and wiping need physical contact, and a lost contact cuts the water before any clean credit", () => {
  const s = round(1);
  perform(s, "meal:team:0");
  until(s, () => st(s).flow);
  const pos = s.p.x;
  s.p.x += 0.13;
  run(s);
  assert(st(s).stopped && !st(s).flow && s.meal.bowls[0].dirty);
  s.p.x = pos;
  perform(s, "meal:resume");
  until(s, () => st(s).flow && st(s).slot === 1);
  const b = s.meal.bowls[1];
  b.at = "rest";
  run(s);
  assert(st(s).stopped && !st(s).flow && b.dirty && b.spoonDirty);
  b.at = "sink";
  perform(s, "meal:resume");
  until(s, () => done(s));
});
test("queued dinner preview serves the same dirty sets on handover and restores its real table", () => {
  const s = round(0);
  setRoomRate(s, 4);
  const home = mealSnapshot(s);
  assert(startRehearsal(s, "meal"));
  until(s, () => rehearsalView(s).status === "done");
  const bowls = s.meal.bowls;
  perform(s, "meal:wash:1");
  until(s, () => done(s));
  assert.equal(s.meal.bowls, bowls);
  assert(!rehearsalView(s).text.includes("待洗"));
  assert(exitRehearsal(s));
  assert.deepEqual(home, mealSnapshot(s));
});
