import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  teaSnapshot,
  rhythmSnapshot,
  objectSnapshot,
  requestMemo,
  personalSnapshot,
  setRoomRate,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 30);
function until(s, b, limit = 110) {
  const check = typeof b === "string" ? () => s.tea?.phase === b : b;
  const end = s.now + limit;
  while (!check() && s.now < end) frame(s);
  assert.ok(check(), JSON.stringify(teaSnapshot(s)));
}
function brew(h = 1, book = true) {
  const s = initial();
  perform(s, "tea:" + (book ? "read" : "brew") + ":" + h);
  return s;
}
const total = (v) => v.ml + v.cups.reduce((n, c) => n + c.ml + c.drank, 0);
const cup = (s, j) => s.tea.cups.find((c) => c.owner === j);
for (const maker of [1, 0]) {
  const j = 1 - maker;
  test("Two real pours and a seated handoff, maker " + maker, () => {
    let s = brew(maker);
    let tandem = false;
    until(s, () => {
      if (s.places?.roles.every((r) => r.phase === "walk")) tandem = true;
      return s.tea.phase === "fill";
    });
    assert(tandem);
    if (maker === 0) assert.notEqual(s.places.roles[j].seat, "sofa");
    let id;
    const visits = new Set(),
      ml = [false, false];
    let turned = false,
      flow = false;
    for (let i = 0; i < 3200; i++) {
      frame(s);
      const v = s.tea,
        r = s.activities.actors[j];
      visits.add(v.phase);
      if (r.book?.open === 1) id ??= r.book.id;
      if (id != null) {
        assert.equal(r.book.id, id);
        assert.equal(r.book.open, 1);
        assert.equal(s.places.roles[j].seat, "sofa");
      }
      if (v.flow) {
        flow = true;
        assert(!v.onBase);
        assert.equal(v.phase, "fill");
      }
      if (v.phase !== "fill") assert.equal(total(v), 300);
      if (v.heating) {
        assert.equal(v.ml, 300);
        assert(v.onBase);
        if (id != null && !turned) {
          assert.equal(rhythmSnapshot(s).people[j].id, "read");
          perform(s, "activity:next:" + j);
          turned = true;
        }
      }
      for (const c of v.cups) {
        assert(c.ml >= 0 && c.ml <= 150);
        if (c.ml > 0) assert(c.bag);
        if (c.ml > 0 && c.ml < 150 && c.drank === 0) {
          ml[c.slot] = true;
          assert.equal(v.phase, c.slot ? "second" : "first");
          assert(!v.heating && !v.onBase);
        }
        if (c.drank > 0) assert(v.delivered && s.places.roles.every((r) => r.seat === "sofa"));
      }
      if (v.phase === "carry") {
        assert(v.cups.every((c) => c.ml === 150 && c.celsius < 59 && c.at === "maker"));
        assert(!v.delivered);
      }
      if (v.phase === "offer") {
        assert.equal(v.delivered, v.t >= 1.43);
        assert.equal(cup(s, j).at, v.delivered ? "hand" : "maker");
      }
      if (i === 416 || i === 999) s = structuredClone(s);
      if (v.phase === "served") break;
    }
    assert.equal(s.tea.phase, "served");
    assert(flow && turned && ml.every(Boolean));
    assert.deepEqual(
      [...visits],
      [
        "fill",
        "heat",
        "bench",
        "leaves",
        "first",
        "second",
        "steep",
        "lift",
        "carry",
        "offer",
        "sit",
        "sip",
        "served",
      ],
    );
    assert.equal(s.activities.actors[j].book.page, 1);
    assert(s.tea.cups.every((c) => c.drank === 50 && c.ml === 100 && c.at === "rest"));
    assert.equal(s.objects.sips, 4);
  });
  test("maker " + maker + " can serve a reader already sitting on the opposite cushion", () => {
    const s = initial();
    perform(s, (j ? "her" : "my") + "Sofa" + maker);
    until(s, () => s.places?.roles[j].seat === "sofa");
    perform(s, "activity:task:" + j + ":read");
    until(s, () => s.activities.actors[j].book?.open === 1);
    const original = s.activities.actors[j].book;
    perform(s, "tea:brew:" + maker);
    until(s, "served");
    assert.equal(cup(s, j).slot, maker);
    assert.equal(s.places.roles[maker].slot, j);
    assert.equal(s.activities.actors[j].book, original);
    assert.equal(s.activities.actors[j].book.page, 0);
  });
}
test("cancel before either arrival retires both routes and the pending book", () => {
  for (const moving of [false, true]) {
    const s = brew();
    if (moving) until(s, () => s.places?.roles.every((r) => r.phase === "walk"));
    perform(s, "release");
    assert(!s.tea && !s.placeQueue?.length);
    for (let i = 0; i < 400; i++) frame(s);
    assert(!s.tea && !s.activities.actors[0].book);
    assert(!s.places?.roles.some((r) => r.want === "sofa" || r.want === "TeaTap"));
  }
});
test("a cancelled handoff freezes full cups, even through a later command", () => {
  const s = brew();
  until(s, () => s.tea.phase === "carry" && s.tea.t > 1);
  const book = s.activities.actors[0].book;
  perform(s, "release");
  perform(s, "meal:cook:1");
  for (let i = 0; i < 440; i++) frame(s);
  assert(!s.meal && s.tea.stopped && !s.tea.delivered);
  assert(s.tea.cups.every((c) => c.ml === 150 && c.at === "maker"));
  assert.equal(s.activities.actors[0].book, book);
  perform(s, "tea:resume");
  until(s, "served");
  assert.equal(total(s.tea), 300);
});
test("pausing two live approaches needs a fresh journey before either can arrive", () => {
  const s = brew(0);
  until(s, () => s.places?.roles.every((r) => r.phase === "walk"));
  const first = s.tea.travelId;
  perform(s, "tea:pause");
  for (let i = 0; i < 380; i++) frame(s);
  assert(s.tea.stopped && !s.tea.flow && !s.tea.heating);
  assert(!s.tea.travelId && !s.activities.actors[1].book);
  assert(!s.places?.roles.some((r) => r.want === "sofa" || r.want === "TeaTap"));
  perform(s, "tea:resume");
  assert(s.tea.travelId && s.tea.travelId !== first);
  until(s, "served");
  assert.equal(total(s.tea), 300);
  assert.equal(s.activities.actors[1].book.open, 1);
});
test("an ordinary pot does not require a book or become a daily schedule", () => {
  const s = initial();
  setRoomRate(s, 8);
  for (const bad of ["tea:brew:4", "tea:sip:0", "tea:brew:01", "tea:read:1:later", "tea:resume"])
    perform(s, bad);
  for (let f = 0; f < 300; f++) frame(s);
  assert.equal(teaSnapshot(s), null);
  perform(s, "tea:brew:1");
  until(s, "served");
  assert(s.activities.actors.every((a) => !a.book));
  const a = teaSnapshot(s);
  a.cups[0].ml = 17;
  assert.equal(s.tea.cups[0].ml, 100);
  for (let f = 0; f < 400; f++) frame(s);
  assert(s.tea.cups[0].celsius < a.cups[0].celsius);
  assert(s.tea.cups.every((c) => c.ml === 100));
  assert.equal(s.tea.phase, "served");
});
test("paused tap, base and stream stop without creating or losing water on resume", () => {
  const s = brew();
  until(s, () => s.tea.flow && s.tea.ml > 90);
  for (const stage of ["fill", "heat", "first", "second"]) {
    until(s, () => s.tea.phase === stage && s.tea.t > 1.55);
    perform(s, "tea:pause");
    const { flow, heating, ml, temp, t } = s.tea;
    assert(!flow && !heating);
    const n = total(s.tea);
    for (let i = 0; i < 150; i++) frame(s);
    assert.deepEqual([s.tea.t, s.tea.temp, s.tea.ml, total(s.tea)], [t, temp, ml, n]);
    perform(s, "tea:resume");
  }
  until(s, "served");
  assert.equal(total(s.tea), 300);
});
test("a kettle off its base or empty cannot heat; leaving the tap closes it", () => {
  for (const fault of ["off", "empty", "away"]) {
    const s = brew();
    if (fault === "away") {
      until(s, () => s.tea.flow);
      s.a.x += 0.24;
    } else {
      until(s, () => s.tea.heating);
      if (fault === "off") s.tea.onBase = false;
      else s.tea.ml = 0;
    }
    const { temp, ml } = s.tea;
    frame(s);
    assert(s.tea.stopped && !s.tea.heating && !s.tea.flow);
    assert.equal(s.tea.ml, ml);
    assert.equal(s.tea.temp, temp);
  }
});
test("a single sip does not touch the other cup; neither can drink from empty", () => {
  const s = brew();
  until(s, "served");
  perform(s, "tea:sip:0");
  until(s, "served");
  assert.equal(cup(s, 0).ml, 50);
  assert.equal(cup(s, 1).ml, 100);
  perform(s, "tea:sip:both");
  until(s, "served");
  assert.equal(cup(s, 0).ml, 0);
  assert.equal(cup(s, 1).ml, 50);
  for (const k of ["0", "both"]) {
    perform(s, "tea:sip:" + k);
    assert.equal(s.tea.phase, "served");
  }
  perform(s, "tea:sip:1");
  until(s, "served");
  assert.equal(cup(s, 1).drank, 150);
  assert.equal(total(s.tea), 300);
});
test("kitchen reservation excludes other prop trips but not lights or reading", () => {
  const s = brew();
  until(s, "heat");
  perform(s, "prop:take:0");
  perform(s, "activity:go:0:bed");
  perform(s, "tea:brew:0");
  perform(s, "prop:lamp:0");
  perform(s, "activity:next:0");
  assert(!requestMemo(s, { actor: 1, op: "post", slot: 1, text: "等我" }));
  assert.equal(s.objects.job, null);
  assert.equal(s.tea.maker, 1);
  assert.equal(objectSnapshot(s).lights[0], false);
  until(s, "served");
  assert.equal(personalSnapshot(s).people[0].page, 1);
  assert.equal(s.places.roles[0].seat, "sofa");
});
test("manual cancellation during heating frees the room without losing the reader", () => {
  const s = brew();
  until(s, () => s.tea.heating);
  const book = s.activities.actors[0].book;
  perform(s, "tea:clear");
  frame(s);
  assert.equal(teaSnapshot(s), null);
  assert.equal(s.activities.actors[0].book, book);
  assert.equal(s.objects.owner, -1);
  assert.equal(s.objects.sips, 4);
  perform(s, "tea:brew:1");
  until(s, "served");
});
test("a rehearsal restores a half-full kettle and the exact loose page", () => {
  const s = brew();
  until(s, () => s.tea.flow && s.tea.ml > 150);
  const old = structuredClone(s);
  assert(startRehearsal(s, "tea", true));
  until(s, () => s.rehearsal.status === "done");
  assert.equal(s.tea.maker, 0);
  assert(exitRehearsal(s));
  assert.deepEqual(s, old);
  until(s, "served");
  assert.equal(s.tea.maker, 1);
});
test("a reader can decline being assigned to make tea, without returning the volume", () => {
  const s = initial();
  perform(s, "activity:task:0:read");
  until(s, () => s.activities.actors[0].book?.open === 1);
  perform(s, "tea:brew:0");
  assert.equal(teaSnapshot(s), null);
  assert.equal(s.activities.actors[0].book.open, 1);
});
