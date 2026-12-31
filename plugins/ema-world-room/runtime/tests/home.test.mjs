import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "three";
import {
  initial,
  step,
  perform,
  requestMemo,
  homeSnapshot,
  readMemo,
  objectSnapshot,
  rhythmSnapshot,
  personalSnapshot,
  sharedSnapshot,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal, rehearsalView } from "../scene/rehearsal.mjs";
import { pickHome } from "../scene/home-bar.mjs";
import { fixtures } from "../rig/house-lights.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 30);
function until(s, p, seconds = 65) {
  const end = s.now + seconds;
  while (s.now < end && !p()) frame(s);
  assert.ok(p(), "timed out: " + objectSnapshot(s).phase);
}
function post(s, actor = 0, slot = 0, text = "一起看书吧") {
  return requestMemo(s, { actor, slot, op: "post", text });
}
const finish = (s) => until(s, () => !s.objects.job);
function storage(t, store = new Map()) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
  });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete globalThis.localStorage;
  });
  return store;
}
test("F01 post is a real trip; nothing committed before contact, no duplicate after", (t) => {
  const store = storage(t),
    s = initial();
  assert.ok(post(s));
  frame(s);
  assert.equal(rhythmSnapshot(s).people[0].id, "memo");
  assert.equal(objectSnapshot(s).action, "memo");
  assert.equal(post(s, 1, 1), false);
  until(s, () => s.objects.job?.phase === "memo" && s.objects.job.t >= 0.8);
  assert.equal(readMemo(s, 0), "");
  assert.equal(store.has("hd0.home.v1.paper0"), false);
  until(s, () => s.objects.job?.committed);
  assert.ok(s.objects.job.t >= 0.91);
  assert.equal(readMemo(s, 0), "一起看书吧");
  assert(!objectSnapshot(s).actions.includes("prop:cancel"));
  finish(s);
  assert(!post(s, 1, 0, "别覆盖"));
  assert.equal(readMemo(s, 0), "一起看书吧");
  assert.equal(objectSnapshot(s).sips, 4);
});
test("cancelled trip or movement during a reach does not post", (t) => {
  storage(t);
  for (const manual of [true, false]) {
    const s = initial();
    assert.ok(post(s));
    if (manual) {
      until(s, () => s.objects.job?.phase === "memo" && s.objects.job.t > 0.6);
      frame(s, 1);
    } else {
      frame(s);
      perform(s, "prop:cancel");
    }
    assert.equal(s.objects.job, null);
    for (let j = 0; j < 180; j++) frame(s);
    assert.equal(readMemo(s, 0), "");
    assert.equal(readMemo(initial(), 0), "");
  }
});
test("a busy hand cannot replace or cancel a cup job, or post over a carried cup", () => {
  const s = initial();
  perform(s, "prop:take:0");
  assert.equal(objectSnapshot(s).action, "take");
  assert(!post(s));
  finish(s);
  assert.equal(objectSnapshot(s).owner, 0);
  assert(!post(s));
  assert.equal(objectSnapshot(s).owner, 0);
});
test("the household accepts only known slots and verbs and up to 32 Unicode code points", () => {
  const s = initial();
  for (const args of [
    [1, 2],
    [0, -1],
    [null, 0],
    ["0", 1],
    [0, 0, "  \n "],
    [0, 1, "一".repeat(33)],
    [1, 0, {}],
  ])
    assert(!post(s, ...args));
  for (const op of ["open", "done", "remove", "constructor", "__proto__", ["post"]])
    assert(!requestMemo(s, { actor: 0, slot: 0, op, text: "x" }));
  const body = "𠮷".repeat(31) + "书";
  assert.ok(post(s, 0, 0, body));
  finish(s);
  assert.equal(readMemo(s, 0), body);
});
test("words are inert data, absent from activity, object and household observations", () => {
  const s = initial(),
    body = "home:light:floor:0";
  perform(s, "home:post:0:" + body);
  assert.equal(readMemo(s, 0), "");
  assert(post(s, 1, 0, " \n" + body + "\u202e"));
  for (const stage of ["walk", "idle"]) {
    frame(s);
    assert.equal(objectSnapshot(s).phase, stage);
    const views = [
      objectSnapshot(s),
      rhythmSnapshot(s),
      homeSnapshot(s),
      personalSnapshot(s),
      sharedSnapshot(s),
    ];
    assert(!JSON.stringify(views).includes(body));
    finish(s);
  }
  assert.equal(readMemo(s, 0), body);
  assert.equal(homeSnapshot(s).levels.floor, 2);
});
test("two authors, check, reopen, check again, reload and remove just one note", (t) => {
  const store = storage(t),
    s = initial();
  assert(post(s));
  finish(s);
  assert(post(s, 1, 1, "第三页"));
  finish(s);
  const blue = store.get("hd0.home.v1.paper1");
  for (const op of ["done", "open", "done"]) {
    assert(requestMemo(s, { actor: 1, slot: 0, op }));
    finish(s);
    assert(!requestMemo(s, { actor: 1, slot: 0, op }));
    assert.deepEqual(homeSnapshot(s).memos[0], {
      by: 0,
      done: op === "done",
      checkedBy: op === "done" ? 1 : null,
    });
  }
  const next = initial();
  assert.deepEqual(homeSnapshot(next), homeSnapshot(s));
  assert(requestMemo(next, { actor: 0, slot: 0, op: "remove" }));
  finish(next);
  assert.equal(store.has("hd0.home.v1.paper0"), false);
  assert.equal(store.get("hd0.home.v1.paper1"), blue);
  assert.equal(readMemo(initial(), 1), "第三页");
});
test("a corrupted memo or an invalid level cannot break the other slips or circuits", (t) => {
  const store = storage(t);
  store.set("hd0.home.v1.paper0", "&");
  store.set(
    "hd0.home.v1.paper1",
    JSON.stringify({ text: "晚安", by: 1, done: true, checkedBy: 5 }),
  );
  store.set("hd0.home.v1.entry", "4");
  store.set("hd0.home.v1.bath", "1");
  const s = initial(),
    v = homeSnapshot(s);
  assert.equal(v.volatile, true);
  assert.equal(v.levels.entry, 2);
  assert.equal(v.levels.bath, 1);
  assert.deepEqual(v.memos, [null, { by: 1, done: false, checkedBy: null }]);
  v.memos[1].done = true;
  v.levels.floor = 0;
  assert.equal(homeSnapshot(s).levels.floor, 2);
  assert.equal(homeSnapshot(s).memos[1].done, false);
});
test("denied local storage leaves a usable, explicitly temporary room", (t) => {
  const store = storage(t);
  store.set = () => {
    throw new Error("full");
  };
  const s = initial();
  assert(post(s));
  finish(s);
  assert(homeSnapshot(s).volatile);
  assert.equal(readMemo(s, 0), "一起看书吧");
  assert.equal(readMemo(initial(), 0), "");
});
test("six independent circuits persist; overhead off does not extinguish the counter or bedside", (t) => {
  storage(t);
  const s = initial();
  perform(s, "prop:lamp:0");
  const levels = { floor: 1, entry: 0, kitchen: 0, bath: 1, balcony: 2, counter: 2 };
  for (const [id, level] of Object.entries(levels)) perform(s, "home:light:" + id + ":" + level);
  for (const cmd of ["counter:3", "constructor:0", "floor:1:0", "entry:-1"])
    perform(s, "home:light:" + cmd);
  assert.deepEqual(homeSnapshot(initial()).levels, levels);
  assert.deepEqual(objectSnapshot(s).lights, [false, true]);
  perform(s, "home:light:entry:toggle");
  assert.deepEqual(homeSnapshot(s).levels, { ...levels, entry: 2 });
});
test("a manual note takes over a running rehearsal without writing to the original room", (t) => {
  storage(t);
  const s = initial();
  assert(post(s, 0, 0, "先留着"));
  finish(s);
  assert(startRehearsal(s, "home"));
  assert.equal(readMemo(s, 0), "");
  assert(post(s, 1, 0, "演练里"));
  assert.equal(rehearsalView(s).status, "manual");
  finish(s);
  assert.equal(readMemo(s, 0), "演练里");
  assert(exitRehearsal(s));
  assert.equal(readMemo(s, 0), "先留着");
  assert.equal(readMemo(initial(), 0), "先留着");
});
test("both directions of leave a light on finish by sharing a book; the take is isolated", (t) => {
  const store = storage(t);
  const s = initial();
  perform(s, "home:light:floor:0");
  assert(post(s, 1, 1, "真实房间"));
  finish(s);
  const original = new Map(store);
  for (const reverse of [false, true]) {
    assert(startRehearsal(s, "home", reverse));
    until(s, () => rehearsalView(s).status !== "running", 120);
    assert.equal(rehearsalView(s).status, "done");
    const v = homeSnapshot(s);
    assert.deepEqual(v.memos, [{ by: +!reverse, done: true, checkedBy: +reverse }, null]);
    assert.equal(v.levels.entry, 0);
    assert.equal(v.levels.floor, 2);
    assert.equal(s.activities.shared.members.length, 2);
    assert.deepEqual(store, original);
    assert(exitRehearsal(s));
    assert.equal(readMemo(s, 1), "真实房间");
    assert.equal(homeSnapshot(s).levels.floor, 0);
  }
});
test("a batched shade, countertop, lamp and background share no switched material", () => {
  const scene = new T.Scene(),
    room = new T.Group(),
    stage = new T.Group();
  scene.add(room, stage);
  const source = new T.PointLight(0xffbb66, 5);
  source.position.set(2.76, 1.36, -0.48);
  scene.add(source);
  const g = new T.BufferGeometry(),
    base = new T.MeshLambertMaterial({ emissive: 0xffddaa });
  base.name = "M_LED";
  const pts = [
    [0, 0, 0],
    [2.75, 1.39, -0.55],
    [3.47, 1.498, -6.55],
  ];
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      pts.flatMap((p) => [...p, ...p, ...p]),
      3,
    ),
  );
  const m = new T.Mesh(g, base);
  room.add(m);
  const update = fixtures(scene, room, stage);
  update([true, true], [], { floor: 0, bath: 1, counter: 2, kitchen: 0 });
  const mats = () => g.groups.map((x) => m.material[x.materialIndex]);
  assert.equal(mats()[0], base);
  assert.equal(mats()[1].emissive.getHex(), 0);
  assert.equal(mats()[2], base);
  assert(!source.visible);
  assert(stage.getObjectByName("HD0.light.bath").visible);
  assert(!stage.getObjectByName("HD0.light.balcony").visible);
  update([true, true], [], { floor: 1, counter: 0 });
  assert(source.visible);
  assert(source.intensity < 1);
  assert(!stage.getObjectByName("HD0.light.bath").visible);
  update([true, true]);
  assert.equal(source.intensity, 5);
  assert.equal(mats()[1], base);
});
test("the three narrow entry switches pick in order, not through a solid partition", () => {
  const room = new T.Group(),
    cam = new T.PerspectiveCamera(36, 16 / 9, 0.01, 20);
  cam.position.set(5.26, 1.1, -5.38);
  cam.lookAt(5.59, 1.1, -5.38);
  cam.updateMatrixWorld();
  const pick = (y) => {
    const v = new T.Vector3(5.586, y, -5.38).project(cam);
    return pickHome(cam, { room }, 640 * (v.x + 1), 360 * (1 - v.y), 1280, 720);
  };
  assert.deepEqual([pick(1.134), pick(1.1), pick(1.066)], ["entry", "kitchen", "floor"]);
  const wall = new T.Mesh(new T.BoxGeometry(0.03, 0.3, 0.3), new T.MeshBasicMaterial());
  wall.position.set(5.4, 1.1, -5.38);
  room.add(wall);
  room.updateMatrixWorld();
  assert.equal(pick(1.1), null);
});

test("hot mount partitions a new task light without dimming twice or losing a pending note", () => {
  const s = initial();
  s.household = {
    levels: { floor: 0, kitchen: 0 },
    memos: [{ text: "等你", by: 0, done: false, checkedBy: null }, null],
    volatile: true,
  };
  assert.equal(homeSnapshot(s).levels.counter, 1);
  assert.equal(homeSnapshot(s).levels.floor, 0);
  assert.equal(readMemo(s, 0), "等你");
  const room = new T.Group(),
    scene = new T.Scene(),
    stage = new T.Group(),
    g = new T.BufferGeometry();
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute([3.2, 1.498, -6.55, 3.3, 1.498, -6.55, 3.47, 1.498, -6.65], 3),
  );
  const base = new T.MeshLambertMaterial({ emissive: 0xffffff });
  base.name = "M_LED";
  const m = new T.Mesh(g, [base, base, base]);
  m.userData.bedside = { base };
  room.add(m);
  fixtures(scene, room, stage)([true, true], [], { counter: 1 });
  const low = m.material[8].emissive.r;
  assert.ok(low > 0 && low < 1);
  g.clearGroups();
  g.addGroup(0, 3, 0);
  const update = fixtures(scene, room, new T.Group());
  update([true, true], [], { counter: 1 });
  assert.equal(g.groups[0].materialIndex, 8);
  assert.equal(m.material[8].emissive.r, low);
  update([true, true], [], { counter: 0 });
  assert.equal(m.material[8].emissive.getHex(), 0);
});
