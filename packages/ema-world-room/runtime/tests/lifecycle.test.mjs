import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initial, perform, step, activeActivities, lifecycleSnapshot } from "../scene/entry.mjs";
import { levelAt, capacity } from "../scene/prop-layout.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function room() {
  const s = initial();
  const frame = () => step(s, { x: 0, z: 0 }, cfg, 1 / 30);
  const run = (cmd, seconds = 1.6) => {
    if (cmd) perform(s, cmd);
    for (let t = 0; t < 30 * seconds; t++) frame();
  };
  const until = (when) => {
    for (let t = 0; t < 70 * 30; t++) {
      frame();
      if (when()) return;
    }
    assert.fail([s.activities?.note, s.objects?.notice, s.activities?.flow?.phase].join("/"));
  };
  const actor = (j = 0) => s.activities.actors[j];
  run(null, 0.2);
  return { s, actor, run, until };
}
test("pause commits on contact, hands are free for a real trip; resume is explicit", () => {
  const { s, run, until, actor } = room();
  run("activity:go:0:bed", 24);
  run("activity:task:0:read");
  run("activity:next:0");
  run("activity:pin:0");
  run("activity:listen:0");
  run("activity:prev:0", 0.2);
  const i = actor().book.id;
  assert(actor().book.newLines);
  run("activity:pause:0:night", 0.1);
  assert.equal(s.library.loans[0], i);
  assert.equal(activeActivities(s).suspended.length, 0);
  until(() => s.activities.flow?.phase === "lowering");
  assert.equal(s.library.bins.night.length, 0);
  until(() => !s.activities.flow);
  assert.deepEqual(s.library.bins.night, [i]);
  assert.equal(s.library.loans[0], null);
  assert.equal(actor().book, null);
  const { suspended, active } = activeActivities(s);
  assert(!active.some((e) => e.resources.includes("book:" + i)));
  assert.deepEqual(suspended[0].resources, []);
  assert.equal(suspended[0].spread, 0);
  assert.equal(suspended[0].place, "bed");
  run("prop:water:0", 0);
  until(() => s.objects.owner === 0);
  until(() => s.objects.job?.phase === "pour" && levelAt(s.objects) > capacity - 1);
  assert(s.p.z > 5.7 && s.p.x > 3 && s.p.x < 3.65);
  assert(levelAt(s.objects) < capacity);
  assert.equal(s.objects.sips, capacity - 1);
  assert.equal(actor().task, "idle");
  until(() => s.objects.waterDone);
  assert.equal(s.objects.owner, -1);
  assert.equal(s.objects.sips, capacity);
  run(null, 6);
  assert.equal(actor().paused.length, 1);
  assert.equal(actor().book, null);
  run("activity:resume:0:read", 0);
  until(() => s.activities.flow?.phase === "lifting");
  assert.equal(s.library.loans[0], i);
  assert.equal(s.library.bins.night.length, 0);
  assert(!activeActivities(s).suspended.length);
  until(() => !s.activities.flow && actor().book.open === 1);
  assert.equal(actor().book.page, 0);
  assert.equal(s.library.marks[i].pin, 1);
  assert.equal(s.places.roles[0].seat, "bed");
  assert(actor().listening);
});

test("a requested interlude works for both people, shared games, private focus and attention", () => {
  for (const j of [0, 1]) {
    for (const [task, place] of [
      ["read", "bed"],
      ["read", "desk"],
      ["read", "sofa"],
      ["game", "desk"],
      ["nap", "sofa"],
      ["window", "sofa"],
      ["listen", "sofa"],
    ]) {
      const { s, run, actor, until } = room();
      run("activity:go:" + j + ":" + place, 26);
      run(task === "listen" ? "activity:listen:" + j : "activity:task:" + j + ":" + task);
      if (task === "read") run("activity:next:" + j, 0.23);
      const other = actor(1 - j).task,
        world = s.atlas?.index;
      run("activity:break:" + j, 0);
      until(() => s.objects.waterDone);
      until(() => !s.activities.flow);
      run(null, 1.3);
      assert.equal(actor(j).paused.length, 0);
      assert.equal(s.places.roles[j].seat, place);
      if (task === "listen") assert(actor(j).listening);
      else assert.equal(actor(j).task, task);
      assert.equal(actor(1 - j).task, other);
      if (task === "read") assert.equal(actor(j).book.page, 1);
      if (task === "game") assert.equal(s.atlas.index, world);
    }
  }
});

test("a moved book follows its identity; no substitution on a full stand or a competing loan", () => {
  const { s, run, actor } = room();
  run("myBedSeat", 25);
  run("activity:task:0:read");
  run("folio:select:9");
  run("folio:night");
  assert.deepEqual(s.library.bins.night, [9]);
  run("activity:pause:0:night");
  assert.equal(actor().book.id, 8);
  assert(!s.activities.flow);
  run("folio:table");
  run("activity:pause:0:night", 22);
  assert.deepEqual(s.library.bins.night, [8]);
  run("folio:select:8");
  run("folio:table");
  assert.equal(s.library.bins.table.at(-1), 8);
  run("activity:task:1:read", 4);
  assert.equal(actor(1).book.id, 8);
  run("activity:resume:0");
  assert.equal(actor().paused.length, 1);
  assert(!actor().book);
  assert.equal(s.library.loans[1], 8);
  run("activity:task:1:idle");
  run("activity:resume:0", 36);
  assert.equal(actor().book.id, 8);
  assert.equal(s.places.roles[0].seat, "bed");
});

test("interrupt before placement vs during water preserves the actual holder; no hidden retry", () => {
  const { s, run, until, actor } = room();
  run("myBedSeat", 24);
  run("activity:task:0:read");
  run("activity:break:0", 0);
  until(() => s.activities.flow?.phase === "lowering");
  run("activity:cancel:0", 2);
  assert.equal(actor().book.id, 8);
  assert(!actor().paused.length);
  run("activity:break:0:night", 0);
  until(() => s.objects.job?.kind === "pour" && s.objects.owner === 0);
  run("activity:cancel:0", 45);
  assert.equal(s.objects.owner, 0);
  assert(!s.objects.job);
  assert(!s.objects.waterDone);
  assert.equal(actor().paused[0].id, "read");
  assert(!actor().book);
  run("activity:resume:0");
  assert.equal(s.objects.owner, 0);
  run("prop:put", 24);
  run("activity:resume:0", 38);
  assert.equal(actor().book.id, 8);
});

test("outstanding activities are selectable; ending one does not move its item", () => {
  const { s, run, actor } = room();
  run("myBedSeat", 25);
  run("activity:task:0:read");
  run("activity:pause:0", 25);
  run("myDesk", 26);
  run("activity:pause:0");
  assert.deepEqual(
    lifecycleSnapshot(s, 0).paused.map((p) => p.id),
    ["read", "game"],
  );
  run("mySofa", 26);
  const world = s.atlas.index;
  s.atlas.index = (world + 1) % 3;
  run("activity:resume:0:game", 25);
  assert.notEqual(s.atlas.index, world);
  assert.equal(actor().task, "idle");
  assert.equal(actor().paused.length, 2);
  s.atlas.index = world;
  run("activity:resume:0:game", 26);
  assert.equal(actor().task, "game");
  run("activity:finish:0:read");
  assert.equal(actor().paused.length, 0);
  assert.equal(actor().task, "game");
  assert.deepEqual(s.library.bins.night, [8]);
});

test("standing activity returns to its original spot through the route planner", () => {
  const { s, run, actor } = room();
  run("myLounge", 24);
  const { x, z } = s.p;
  run("activity:task:0:read");
  run("activity:break:0:table:unknown", 0.1);
  assert(!s.activities.flow);
  run("activity:break:0:table:water", 82);
  assert(s.objects.waterDone);
  assert.equal(actor().task, "read");
  assert.equal(actor().paused.length, 0);
  assert(Math.hypot(s.p.x - x, s.p.z - z) < 0.04);
});
test("WASD during a pour cancels auto-return; picking up again is not implicit", () => {
  const { s, run, until, actor } = room();
  run("myBedSeat", 24);
  run("activity:task:0:read");
  run("activity:break:0", 0);
  until(() => s.objects.job?.phase === "pour" && s.objects.job.t > 1);
  step(s, { x: 1, z: 0 }, cfg, 1 / 30);
  run(null, 34);
  assert.equal(actor().paused.length, 1);
  assert.equal(s.objects.owner, 0);
  assert.equal(s.objects.sips, 3);
  assert(!s.objects.job);
  assert(!s.activities.flow);
});

test("reloading restores only completed checkpoints, not old routes or fabricated hands", (t) => {
  const store = new Map();
  const key = "hd0.activity.pauses.v1";
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (k, v) => store.set(k, v),
      getItem: (k) => store.get(k),
    },
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const { s, run, until } = room();
  run("myBedSeat", 24);
  run("activity:task:0:read");
  run("activity:next:0");
  run("activity:break:0", 0.4);
  assert(!store.has(key));
  until(() => s.objects.job?.kind === "pour");
  const records = JSON.parse(store.get(key));
  assert.deepEqual(Object.keys(records.actors[0][0].summary).sort(), [
    "spread",
    "version",
    "volume",
  ]);
  assert.doesNotMatch(store.get(key), /text|lines|water|rejoin|flow|job|title/);
  records.actors[0].push({ ...records.actors[0][0], id: "alien" });
  records.actors[1].push({
    ...records.actors[0][0],
    summary: { volume: 8, spread: 12, version: "bad" },
  });
  store.set(key, JSON.stringify(records));
  const next = room();
  next.run(null, 40);
  assert(!next.s.activities.flow);
  assert(!next.s.objects.job);
  assert.equal(next.s.objects.owner, -1);
  assert.equal(next.actor().paused.length, 1);
  assert.equal(next.actor(1).paused.length, 0);
  assert(!next.actor().book);
  next.run("activity:resume:0", 34);
  assert.equal(next.actor().book.page, 1);
  assert.equal(next.s.places.roles[0].seat, "bed");
  assert.deepEqual(JSON.parse(store.get(key)).actors, [[], []]);
});
test("returning to a shared sofa uses the free slot instead of moving the partner", () => {
  const { s, run, actor } = room();
  run("mySofa0", 25);
  run("activity:task:0:window");
  run("activity:pause:0");
  run("myBedSeat", 26);
  run("herSofa0", 26);
  run("activity:task:1:read");
  const i = actor(1).book.id;
  run("activity:resume:0:window", 26);
  assert.equal(actor().task, "window");
  assert.equal(actor(1).book.id, i);
  assert.equal(s.places.roles[1].slot, 0);
  assert.equal(s.places.roles[0].slot, 1);
});

test("one person's trip never borrows the other's book or blocks their page turn", () => {
  const { s, run, until, actor } = room();
  run("myBedSeat", 25);
  run("activity:task:0:read");
  run("activity:break:1", 0);
  until(() => s.objects.owner === 1);
  run("activity:next:0");
  assert.equal(actor().book.page, 1);
  run("activity:pin:0");
  until(() => !s.activities.flow);
  assert.equal(s.places.roles[0].seat, "bed");
  assert.equal(actor(1).task, "game");
  assert.equal(actor().book.page, 1);
  assert.equal(s.library.marks[8].pin, 1);
});
