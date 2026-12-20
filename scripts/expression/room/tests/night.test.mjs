import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as T from "three";
import {
  initial,
  step,
  perform,
  activitySnapshot,
  activityRequest,
  nightSnapshot,
  activeActivities,
} from "../scene/entry.mjs";
import { deckAt, hdZone } from "../scene/floor.mjs";
import { nightStage } from "../rig/night.mjs";
import { createQuilt } from "../rig/quilt.mjs";
import { nightControls } from "../scene/night-bar.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function room() {
  const s = initial();
  let check = () => {};
  const frame = (x = 0) => {
    step(s, { x, z: 0 }, cfg, 1 / 30);
    check();
  };
  const run = (cmd, t = 0) => {
    if (cmd) perform(s, cmd);
    for (let n = 0; n < 30 * t; n++) frame();
  };
  const until = (fn) => {
    for (let n = 0; n < 75 * 30; n++) {
      frame();
      if (fn()) return;
    }
    assert.fail(
      JSON.stringify([nightSnapshot(s), s.activities?.note, s.places?.roles.map((r) => r.phase)]),
    );
  };
  const a = (j) => nightSnapshot(s)?.people[j];
  const w = (j) => (j ? s.a : s.p);
  const sleeping = (j) => a(j)?.asleep;
  const hugged = () => s.daily?.embrace?.phase === "hold";
  const guard = (j) => {
    const start = a(j);
    const pos = [w(j).x, w(j).z];
    assert.ok(start.asleep);
    let age = start.elapsed;
    check = () => {
      const r = a(j);
      assert.equal(r?.serial, start.serial);
      assert.equal(r?.asleep, true);
      assert(r.elapsed >= age);
      age = r.elapsed;
      assert.deepEqual([w(j).x, w(j).z], pos);
      assert.equal(nightStage(s).cover[j], 1);
      assert.equal(nightStage(s).bath[j], null);
    };
    return () => {
      check = () => {};
      return age - start.elapsed;
    };
  };
  return { s, run, frame, until, a, w, sleeping, hugged, guard };
}

for (const h of [1, 0]) {
  const j = 1 - h;
  test(
    "resident " +
      h +
      " stays asleep through the other person's entire shower, climb, embrace and water trip",
    () => {
      const { s, run, until, a, w, sleeping, hugged, guard } = room();
      run("activity:task:" + h + ":sleep");
      until(() => sleeping(h));
      assert(!a(j));
      assert.deepEqual(nightSnapshot(s).bed, [h]);
      assert(nightControls(s, j).items.some((k) => k.label === "抱着睡"));
      const held = guard(h);
      run("activity:task:" + j + ":wash");
      until(() => nightStage(s).wet[j]);
      assert.equal(hdZone([w(j).x, w(j).z]), "shower");
      const live = activeActivities(s);
      assert.equal(live.active.find((x) => x.id === "sleep").roles.actor, h);
      assert.equal(live.active.find((x) => x.id === "wash").roles.actor, j);
      assert.equal(live.locations[j], "shower");
      assert.deepEqual(activitySnapshot(s), activitySnapshot(structuredClone(s)));
      const btn = nightControls(s, j).items.find((x) => x.label === "洗完抱着睡");
      assert(btn);
      run("activity:" + btn.key);
      assert.equal(a(j).queued, "sleep");
      until(() => a(j)?.phase === "leaving");
      assert.equal(a(j).step, "dress");
      assert(!s.daily?.embrace);
      until(() => a(j)?.id === "sleep" && !!w(j).lift);
      assert.equal(nightStage(s).bath[j], null);
      until(() => sleeping(j));
      until(hugged);
      run(null, 8);
      assert(hugged());
      run("activity:break:" + j);
      assert.equal(s.daily.embrace.phase, "release");
      until(() => a(j)?.phase === "water");
      assert(!s.daily?.embrace);
      assert.equal(nightStage(s).cover[j], 0);
      until(() => s.objects.job?.phase === "pour");
      assert.equal(s.objects.owner, j);
      assert.deepEqual(nightSnapshot(s).bed, [h]);
      until(hugged);
      assert.equal(s.objects.waterDone, 1);
      assert.equal(s.objects.owner, -1);
      assert.deepEqual(nightSnapshot(s).bed, [0, 1]);
      assert(held() > 50);
      const swapped = guard(j);
      run("activity:leave:" + h);
      until(() => !a(h));
      assert.equal(deckAt(w(h).x, w(h).z), -1);
      assert(swapped() > 3);
    },
  );
  test("legacy paired sleep can split without replay, both roles: " + j, () => {
    const { s, run, until, a, sleeping, guard } = room();
    run("life:sleep");
    until(() => sleeping(j));
    const held = guard(h);
    run("prop:water:" + j);
    until(() => a(j)?.phase === "water");
    until(() => s.objects.waterDone && sleeping(j));
    assert(!s.daily.embrace);
    assert(held() > 15);
    run("life:end", 25);
    assert(!nightSnapshot(s));
  });
  test("late arriver " + j + " showers on a separate clock, either person can finish first", () => {
    const { s, run, until, a, w } = room();
    run("activity:task:" + h + ":wash");
    until(() => a(h)?.phase === "doing");
    run("activity:join:" + j + ":wash");
    until(() => a(j)?.phase === "doing");
    assert.deepEqual(nightSnapshot(s).shower, [0, 1]);
    assert(a(h).elapsed > a(j).elapsed);
    const serial = a(h).serial;
    run("activity:leave:" + j);
    until(() => !a(j));
    assert.equal(a(h).serial, serial);
    assert.equal(a(h).phase, "doing");
    assert.equal(hdZone([w(j).x, w(j).z]), "bath");
    until(() => !nightSnapshot(s));
    assert.equal(hdZone([w(h).x, w(h).z]), "bath");
  });
  test("cancelling a queued join during washing never wakes or recalls " + h, () => {
    const { s, run, until, a, guard, sleeping } = room();
    run("activity:task:" + h + ":sleep");
    until(() => sleeping(h));
    const held = guard(h);
    run("activity:task:" + j + ":wash");
    run("activity:join:" + j + ":sleep:hug");
    assert(a(j).snug);
    run("activity:unqueue:" + j);
    assert(!a(j).queued);
    until(() => !a(j));
    run(null, 6);
    assert(!a(j) && !s.daily?.embrace);
    assert(held() > 28);
  });
  test("manual wake / separate water / ordinary rejoin without an implied hug: " + j, () => {
    const { s, run, until, a, guard, sleeping } = room();
    run("activity:task:" + h + ":sleep");
    run("activity:task:" + j + ":sleep");
    until(() => sleeping(h) && sleeping(j));
    const held = guard(h);
    run("activity:leave:" + j);
    until(() => !a(j));
    run("prop:water:" + j, 56);
    assert.equal(s.objects.waterDone, 1);
    assert(!a(j));
    run("activity:rejoin:" + j);
    until(() => sleeping(j));
    assert(!s.daily.embrace);
    assert(held() > 56);
  });
}
test("cancel while pouring, put down the glass, no late callback or hug", () => {
  const { s, run, a, until, hugged, guard } = room();
  run("activity:task:1:sleep", 25);
  run("activity:join:0:sleep:hug");
  until(hugged);
  const held = guard(1);
  run("activity:break:0");
  until(() => s.objects.job?.phase === "pour");
  run("activity:cancel:0", 2);
  assert.equal(s.objects.owner, 0);
  assert(!a(0));
  run("activity:join:0:sleep:hug", 2);
  assert(!a(0));
  run("prop:put", 30);
  assert.equal(s.objects.owner, -1);
  assert(!a(0) && !s.daily?.embrace);
  assert(held() > 30);
});
test("WASD stands up only the player, and yields the camera to the moving player", () => {
  const { s, run, a, frame, until, hugged, guard } = room();
  run("activity:task:1:sleep", 25);
  run("activity:join:0:sleep:hug");
  until(hugged);
  const held = guard(1);
  frame(1);
  until(() => !a(0));
  frame(1);
  assert(s.night.freeView);
  assert(held() > 3);
});
test("a different sleep session is not a target for yesterday's planned embrace", () => {
  const { s, run, until, sleeping, a } = room();
  run("activity:task:1:sleep", 24);
  const first = a(1).serial;
  run("activity:task:0:wash");
  run("activity:join:0:sleep:hug");
  run("activity:leave:1");
  until(() => !a(1));
  run("activity:task:1:sleep");
  until(() => sleeping(0) && sleeping(1));
  run(null, 4);
  assert.notEqual(first, a(1).serial);
  assert(!s.daily?.embrace);
});
test("a synchronized shower can finish one at a time, keeping water and clothing local", () => {
  const { s, run, until, a } = room();
  run("life:wash");
  until(() => a(1)?.phase === "doing");
  run("activity:leave:1");
  until(() => !a(1));
  assert.equal(a(0).phase, "doing");
  assert(nightStage(s).bath[0]?.wash?.robe);
  assert(!nightStage(s).bath[1]);
  run(activityRequest("洗好了"), 24);
  assert(!nightSnapshot(s));
});
test("a sleeping partner does not stop the awake reader turning a page", () => {
  const { s, run, guard } = room();
  run("activity:task:1:sleep", 29);
  const held = guard(1);
  run("activity:go:0:sofa", 24);
  run("activity:task:0:read", 2);
  run("activity:next:0", 2);
  assert.equal(s.activities.actors[0].book.page, 1);
  assert(held() > 26);
});
test("personal commands name one actor, not a mention in a sentence", () => {
  assert.equal(activityRequest("我去洗澡"), "activity:task:0:wash");
  assert.equal(activityRequest("她先去睡觉"), "activity:task:1:sleep");
  assert.equal(activityRequest("我抱着她睡"), "activity:join:0:sleep:hug");
  assert.equal(activityRequest("我今天不想去睡觉"), "");
  assert.equal(activityRequest("一起睡觉"), "life:sleep");
});
test("an empty half of the quilt does not sample the kitchen or shower skeleton", () => {
  const q = createQuilt(new T.Group());
  for (const h of [0, 1]) {
    const cover = [0, 0];
    cover[h] = 1;
    const x = h ? 4.571 : 4.821;
    const poses = [null, null],
      rigs = [null, null];
    poses[h] = { hip: new T.Vector3(x, 0.59, -3.44), feet: [{ p: new T.Vector3(x, 0.55, -3.07) }] };
    rigs[h] = { pos: () => new T.Vector3(x, 0.7, -3.25) };
    q.drape(1, ...poses, rigs, null, cover);
    const pos = q.geometry.attributes.position;
    let occupied = 0,
      empty = 0;
    for (let k = 0; k < pos.count; k++) {
      if (Math.abs(pos.getX(k) - x) < 0.07) occupied = Math.max(occupied, pos.getY(k));
      if (Math.abs(pos.getX(k) - (h ? 5.05 : 4.33)) < 0.06) empty = Math.max(empty, pos.getY(k));
    }
    assert(occupied > 0.72 && empty < 0.6);
    assert(pos.array.every(Number.isFinite));
  }
});

test("a guest may leave a joint reading for bed without taking the remaining reader's book", () => {
  const { s, run, until, sleeping } = room();
  run("activity:go:1:sofa", 24);
  run("activity:task:1:read", 2);
  run("activity:join:0:read", 25);
  run("activity:leave:0", 12);
  const book = s.activities.actors[1].book;
  assert(nightControls(s, 0).items.some((i) => i.label === "去睡觉"));
  run("activity:task:0:sleep");
  until(() => sleeping(0));
  run("activity:next:1", 2);
  assert.equal(s.activities.actors[1].book, book);
  assert.equal(book.page, 1);
  run("activity:leave:0", 15);
  run("activity:rejoin:0", 26);
  assert.deepEqual(s.activities.shared.members, [0, 1]);
  assert.equal(s.activities.actors[1].book.page, 1);
});
test("one person can opt out on the way to a together-menu destination", () => {
  for (const id of ["sleep", "wash"])
    for (const j of [0, 1]) {
      const { s, run, a, until } = room();
      run("life:" + id, j ? 0 : 1);
      run("activity:leave:" + j);
      until(() => a(1 - j)?.phase === "doing");
      assert(!a(j));
      assert.equal(a(1 - j).id, id);
      assert(!s.daily?.embrace);
    }
});
