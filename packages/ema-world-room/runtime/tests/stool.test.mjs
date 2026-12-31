import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initial, perform, step, mealSnapshot, setRoomRate } from "../scene/entry.mjs";
import { obstruction, clear } from "../scene/floor.mjs";
import { ob } from "../scene/coordinates.mjs";
import { footstool as stool, support } from "../scene/stool.mjs";
import { walks } from "../scene/goals.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 30);
function until(s, ok, limit = 105) {
  const end = s.now + limit;
  while (!ok() && s.now < end) frame(s);
  assert(ok(), JSON.stringify(mealSnapshot(s)));
}
const dinner = (j) => {
  const s = initial();
  perform(s, "meal:cook:" + j);
  return s;
};
test("solid wooden stool: only an assigned cook crosses the front of the top step", () => {
  const mark = [stool.x, stool.approach];
  assert.equal(obstruction([stool.x, stool.first], ob), "厨房脚凳");
  assert.equal(obstruction(mark, ob), "");
  assert(!clear([3.5, 5.87], [4.49, 5.87], ob));
  assert(clear([3.5, 5.4], [4.49, 5.4], ob));
  assert(walks.MealBench.internal);
  for (const key of ["TeaTap", "TeaBench", "MealBench", "Water", "Entry", "Fridge"])
    for (const q of walks[key].p) assert(!obstruction(q, ob), key);
});
for (const h of [0, 1]) {
  test("both contacts precede heat, parked bowls precede descent and pickup / " + h, () => {
    let s = dinner(h);
    const phases = new Set();
    let previous = 0,
      up = 0,
      down = 0,
      hot = 0;
    for (let i = 0; i < 3300; i++) {
      frame(s);
      const v = s.meal,
        q = v.stool;
      assert(!v.stopped);
      phases.add(q.stage);
      assert.equal(q.height, support(q).height);
      assert(Math.abs(q.height - previous) < 0.022);
      previous = q.height;
      if (v.heating) {
        assert(q.stage === "stand" && q.u === 2);
        hot++;
      }
      if (q.stage === "up") {
        up++;
        assert(!v.heating && v.lid === "pot" && !v.tomatoes);
      }
      if (q.stage === "rest") assert(v.cooked && !v.heating && !v.pot);
      if (q.stage === "down") {
        down++;
        assert(!v.heating && v.bowls.every((b) => b.left === 4 && b.at === "rest"));
      }
      if (v.phase === "carry") {
        assert.equal(q.u, 0);
        assert(v.bowls.every((b) => b.at === "maker"));
        break;
      }
      if (up === 17 || down === 42) s = structuredClone(s);
    }
    assert.deepEqual([...phases], ["approach", "up", "stand", "rest", "down", "floor"]);
    assert(up > 60 && down > 60 && hot > 340);
    const copy = mealSnapshot(s);
    copy.stool.height = 20;
    assert.equal(s.meal.stool.height, 0);
  });
  test(
    "cancel immediately stops heat; walking waits until both feet are off the stool / " + h,
    () => {
      const s = dinner(h);
      until(s, () => s.meal.heating);
      const old = s.meal,
        w = h ? s.a : s.p,
        here = [w.x, w.z];
      frame(s, 0.26);
      assert(!s.meal && !old.heating && s.stoolReturn);
      perform(s, "meal:cook:1");
      perform(s, "tea:brew:0");
      assert(!s.tea && !s.meal);
      let prev = s.stoolReturn.stool.u;
      assert(prev < 2 && prev > 1.96);
      for (let i = 0; i < 100 && s.stoolReturn; i++) {
        frame(s, 0.26);
        assert.deepEqual([w.x, w.z], here);
        const u = s.stoolReturn?.stool.u ?? 0;
        assert(u < prev && prev - u < 0.032);
        prev = u;
      }
      assert(!s.stoolReturn);
      perform(s, "tea:brew:" + h);
      assert(s.tea);
    },
  );
}
test("an interrupted climb reverses from the current footfall, not the top", () => {
  const s = dinner(1);
  until(s, () => s.meal.stool.u > 0.48);
  const before = s.meal.stool.u;
  perform(s, "prop:cancel");
  assert.equal(s.stoolReturn.stool.u, before);
  frame(s);
  assert(s.stoolReturn.stool.u < before);
  until(s, () => !s.stoolReturn, 1);
});
test("paused tray transfer and rehearsal restore exact step, ownership and remaining food", () => {
  const s = dinner(1);
  until(s, () => s.meal.stool.park > 0.85);
  perform(s, "meal:pause");
  const stop = mealSnapshot(s);
  for (let i = 0; i < 50; i++) frame(s);
  assert.deepEqual(mealSnapshot(s), stop);
  assert(startRehearsal(s, "meal", true));
  setRoomRate(s, 8);
  until(s, () => s.meal?.stool?.stage === "down");
  exitRehearsal(s);
  assert.deepEqual(mealSnapshot(s), stop);
  perform(s, "meal:resume");
  until(s, () => s.meal.phase === "done");
  assert(s.meal.bowls.every((b) => b.eaten === 4));
});
test("live upgrade adopts the former counter action without refilling the pot", () => {
  const s = dinner(0);
  until(s, () => s.meal.pot === 4);
  delete s.meal.stool;
  s.p.z = 5.843;
  frame(s);
  assert.equal(s.meal.stool.stage, "stand");
  assert.equal(s.meal.pot, 4);
  assert.equal(s.p.z, stool.approach);
  until(s, () => s.meal.phase === "done");
});
