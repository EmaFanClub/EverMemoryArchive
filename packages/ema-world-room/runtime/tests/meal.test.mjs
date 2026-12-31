import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  mealSnapshot,
  setRoomRate,
  rhythmSnapshot,
  requestMemo,
  objectSnapshot,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
import { placesAction } from "../scene/places.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 30);
const bowl = (s, j) => s.meal.bowls.find((b) => b.owner === j);
const book = (s, j) => s.activities?.actors[j].book;
const mass = (v) => v.pot + v.bowls.reduce((n, b) => n + b.left + b.eaten, 0);
function until(s, condition, seconds = 104) {
  const ready = typeof condition === "string" ? () => s.meal?.phase === condition : condition;
  const end = s.now + seconds;
  while (!ready() && s.now < end) frame(s);
  assert.ok(ready(), JSON.stringify(mealSnapshot(s)));
}
function cook(h = 1, manual = false) {
  const s = initial();
  perform(s, "meal:" + (manual ? "manual" : "cook") + ":" + h);
  return s;
}
for (const h of [0, 1]) {
  const j = 1 - h;
  test("pot, two bowls and independent spoon contacts conserve eight bites / cook " + h, () => {
    let s = cook(h);
    const seen = new Set(),
      inPot = new Set();
    let asynchronous = false,
      tandem = false,
      cookingBeforeSeated = false;
    for (let n = 0; n < 3600; n++) {
      frame(s);
      const v = s.meal,
        p = v.phase;
      seen.add(p);
      if (p === "kitchen" && s.places?.roles.every((r) => r.phase === "walk")) tandem = true;
      if (p === "prep" && s.places.roles[j].seat !== "sofa") cookingBeforeSeated = true;
      inPot.add(v.tomatoes);
      assert(!v.stopped);
      assert.equal(mass(v), 8);
      if (v.heating) {
        assert(v.onHob && v.pot === 8 && v.tomatoes === 3);
        assert(["simmer", "stir"].includes(p));
        assert.equal(rhythmSnapshot(s).people[h].id, "cook");
      }
      if (v.bowls.some((b) => b.dirty)) assert(v.cooked && !v.heating && v.lid === "rack");
      if (p === "offer") assert.equal(v.delivered, v.t >= 2.24);
      if (p === "eat") {
        assert(v.delivered && s.places.roles.every((r) => r.seat === "sofa"));
        if (bowl(s, j).eaten !== bowl(s, h).eaten) asynchronous = true;
      }
      if (n === 630 || n === 1555) s = structuredClone(s);
      if (p === "done") break;
    }
    assert.deepEqual(
      [...seen],
      "kitchen prep stir simmer serve lift carry offer sit eat done".split(" "),
    );
    assert.deepEqual([...inPot], [0, 1, 2, 3]);
    assert(asynchronous);
    assert(tandem);
    if (h === 0) assert(cookingBeforeSeated);
    assert(s.meal.bowls.every((b) => b.at === "tray" && b.dirty && b.eaten === 4 && !b.left));
    assert.equal(s.objects.sips, 4);
    const v = mealSnapshot(s);
    v.bowls[0].left = 2;
    assert.equal(s.meal.bowls[0].left, 0);
    perform(s, "meal:cook:" + j);
    assert.equal(s.meal.phase, "done");
    perform(s, "meal:clear");
    assert.equal(mealSnapshot(s), null);
  });
  test(
    "guest reads through cooking; only closes for handoff, can reopen the same spread / " + h,
    () => {
      const s = initial();
      perform(s, "activity:go:" + j + ":sofa");
      until(s, () => s.places?.roles[j].seat === "sofa");
      perform(s, "activity:task:" + j + ":read");
      until(s, () => book(s, j)?.open === 1);
      const id = book(s, j).id;
      perform(s, "meal:cook:" + h);
      until(s, "stir");
      perform(s, "activity:next:" + j);
      until(s, "simmer");
      assert.equal(book(s, j).page, 1);
      perform(s, "activity:pin:" + j);
      assert.equal(rhythmSnapshot(s).people[j].id, "read");
      until(s, "carry");
      assert.equal(book(s, j).id, id);
      until(s, "sit");
      assert(!book(s, j));
      until(s, "done");
      assert.equal(s.library.marks[id].pin, 1);
      perform(s, "meal:read");
      until(s, () => book(s, j)?.open === 1);
      assert.equal(book(s, j).id, id);
      assert.equal(book(s, j).page, 1);
    },
  );
}
test("a replacement leg stops the round, not the new destination", () => {
  const s = cook();
  until(s, () => s.places?.roles.every((r) => r.phase === "walk"));
  placesAction(s, "myDeskSeat");
  frame(s);
  assert(s.meal.stopped && !s.meal.heating);
  perform(s, "release");
  until(s, () => s.places?.roles[0].seat === "desk");
  assert(!s.meal && !s.places.roles[1].want);
});
test("cancel while carrying preserves both portions; only resume can deliver them", () => {
  const s = cook(0);
  until(s, () => s.meal.phase === "carry" && s.meal.t > 1);
  perform(s, "prop:cancel");
  const before = mealSnapshot(s);
  assert(before.stopped && before.bowls.every((b) => b.at === "maker" && b.left === 4));
  for (let i = 0; i < 400; i++) frame(s);
  assert.deepEqual(mealSnapshot(s), before);
  perform(s, "meal:resume");
  until(s, "done");
  assert.equal(mass(s.meal), 8);
});
test("a pause while the guest is still walking resumes the seat, not the cook's work", () => {
  const s = cook(0);
  until(s, "prep");
  assert.notEqual(s.places.roles[1].seat, "sofa");
  perform(s, "meal:pause");
  const parked = mealSnapshot(s);
  for (let i = 0; i < 180; i++) frame(s);
  assert.deepEqual(mealSnapshot(s), parked);
  assert(!s.meal.travelId && !s.meal.heating);
  perform(s, "meal:resume");
  assert.equal(s.meal.phase, "prep");
  until(s, "done");
  assert.equal(mass(s.meal), 8);
});
test("manual bites stay independent, never underflow or double-charge, switch to shared meal in place", () => {
  const s = cook(1, true);
  until(s, "eat");
  for (let i = 0; i < 135; i++) frame(s);
  assert.equal(bowl(s, 0).eaten, 0);
  for (let i = 1; i <= 4; i++) {
    perform(s, "meal:bite:0");
    perform(s, "meal:bite:0");
    until(s, () => bowl(s, 0).bite == null);
    assert.equal(bowl(s, 0).eaten, i);
    assert.equal(bowl(s, 1).left, 4);
  }
  until(s, () => bowl(s, 0).at === "tray");
  assert.equal(bowl(s, 1).at, "hand");
  assert.equal(bowl(s, 1).left, 4);
  perform(s, "meal:bite:0");
  assert.equal(bowl(s, 0).bite, null);
  perform(s, "meal:auto");
  until(s, () => bowl(s, 1).eaten === 1);
  perform(s, "meal:slow");
  until(s, () => bowl(s, 1).bite == null);
  assert.equal(s.meal.phase, "eat");
  assert.equal(bowl(s, 1).left, 3);
  perform(s, "meal:auto");
  until(s, "done");
  assert.equal(mass(s.meal), 8);
});
test("pause is off-heat, guards each transfer and bite, and continues without refilling", () => {
  const s = cook();
  for (const ready of [
    () => s.meal.heating && s.meal.lid === "pot",
    () => s.meal.pot === 4,
    () => s.meal.bowls.some((b) => b.eaten === 1),
  ]) {
    until(s, ready);
    perform(s, "meal:pause");
    const copy = structuredClone(s.meal);
    for (let i = 0; i < 90; i++) frame(s);
    assert.deepEqual(s.meal, copy);
    assert.equal(copy.heating, false);
    perform(s, "meal:resume");
  }
  until(s, "done");
  assert.equal(mass(s.meal), 8);
});
test("heat interlock cuts out if pot, food or cook is missing", () => {
  for (const condition of ["off", "empty", "away"]) {
    const s = cook();
    until(s, () => s.meal.heating);
    if (condition === "off") s.meal.onHob = false;
    if (condition === "away") s.a.x -= 0.06;
    if (condition === "empty") s.meal.pot = 0;
    frame(s);
    assert(s.meal.stopped);
    assert.equal(s.meal.heat, 0);
    perform(s, "meal:resume");
    frame(s);
    assert(!s.meal.heating);
  }
});
test("memo, tea and other jobs cannot claim the cook's hands, manual steering cancels heat", () => {
  const s = cook();
  until(s, () => s.meal.heating);
  assert(!requestMemo(s, { actor: 1, slot: 0, op: "post", text: "later" }));
  assert(objectSnapshot(s).actions.includes("prop:cancel"));
  perform(s, "tea:brew:0");
  assert(!s.tea);
  perform(s, "activity:task:1:read");
  assert(!book(s, 1));
  const pot = s.meal;
  frame(s, 0.3);
  assert(!s.meal && !pot.heating);
  const other = initial();
  perform(other, "tea:brew:1");
  perform(other, "meal:cook:0");
  assert(!other.meal);
});
test("neither an idle room nor malformed commands starts a meal", () => {
  const s = initial();
  for (const k of [
    "meal:cook:2",
    "meal:manual:0:later",
    "meal:cook:00",
    "meal:bite:0",
    "meal:auto",
  ])
    perform(s, k);
  for (let i = 0; i < 450; i++) frame(s);
  assert.equal(mealSnapshot(s), null);
});
test("a debug take cannot eat or restart an existing meal", () => {
  const s = cook(0, true);
  until(s, "eat");
  perform(s, "meal:bite:1");
  until(s, () => bowl(s, 1).eaten === 1);
  const before = structuredClone(s.meal);
  assert(startRehearsal(s, "meal", false));
  setRoomRate(s, 8);
  until(s, () => s.rehearsal.status === "done");
  assert(exitRehearsal(s));
  assert.deepEqual(s.meal, before);
});

test("two meals back to back can swap the cook; the second uses the existing two seats", () => {
  const s = cook(1);
  until(s, "done");
  const seats = s.places.roles.map((r) => r.slot);
  perform(s, "meal:clear");
  perform(s, "meal:cook:0");
  until(s, "done");
  assert.equal(s.meal.maker, 0);
  assert.deepEqual(
    s.places.roles.map((r) => r.slot),
    seats,
  );
  assert(s.meal.bowls.every((b) => b.eaten === 4 && b.at === "tray"));
});
test("serve a meal after tea and preserve the earlier cups and page", () => {
  const s = initial();
  perform(s, "tea:read:1");
  until(s, () => s.tea?.phase === "served");
  const id = book(s, 0).id;
  perform(s, "meal:cook:1");
  until(s, "done");
  assert.deepEqual(
    s.tea.cups.map((c) => c.ml),
    [100, 100],
  );
  perform(s, "meal:read");
  until(s, () => book(s, 0)?.open === 1);
  assert.equal(book(s, 0).id, id);
  perform(s, "tea:sip:both");
  until(s, () => s.tea.phase === "served");
  assert.deepEqual(
    s.tea.cups.map((c) => c.ml),
    [50, 50],
  );
});
