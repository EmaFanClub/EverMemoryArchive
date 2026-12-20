import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  perform,
  step,
  laundrySnapshot,
  laundryRequest,
  nightSnapshot,
  rhythmSnapshot,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
import { dry, linens } from "../scene/laundry-model.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function room() {
  const s = initial(),
    snap = () => laundrySnapshot(s),
    send = (cmd) => perform(s, cmd);
  const item = (id) => snap().items.find((a) => a.id === id);
  const frame = () => step(s, { x: 0, z: 0 }, cfg, 1 / 30);
  const until = (ok, check = () => {}) => {
    for (let n = 0; n < 4500; n++) {
      frame();
      check();
      if (ok()) return;
    }
    assert.fail(
      JSON.stringify([snap(), s.laundryNote, s.places?.roles.map((a) => [a.phase, a.want])]),
    );
  };
  const doIt = (op, j = 0, id = "towel") => send("laundry:" + op + ":" + j + ":" + id);
  const finish = () => until(() => !snap().job);
  const play = (op, j = 0, id = "towel") => {
    doIt(op, j, id);
    assert(snap().job);
    finish();
    assert(!snap().last.cancelled);
  };
  return { s, snap, send, item, until, frame, doIt, finish, play };
}
for (const j of [0, 1]) {
  for (const { id } of linens) {
    test("linen: " + id + " washed by " + j + ", handed off only after drying", () => {
      const { s, snap, doIt, item, until, play } = room();
      const seen = new Set();
      let flow = 0;
      doIt("wash", j, id);
      until(
        () => !snap().job,
        () => {
          const v = snap().job;
          if (!v) return;
          seen.add(v.phase);
          assert.equal(v.actor, j);
          assert.equal(v.held, item(id).at === "hand");
          if (v.tap) {
            assert.equal(v.phase, "scrub");
            assert(v.held);
            flow++;
          }
        },
      );
      assert.equal([...seen].join("/"), "walk/lift/sink/scrub/wring/carry/lower/clip/raise/away");
      assert(flow > 120);
      const a = item(id);
      assert.equal(a.at, "line");
      assert.equal(a.hungBy, j);
      assert.equal(a.washedBy, j);
      assert(!a.dry);
      assert(!a.dirty);
      doIt("collect", 1 - j, id);
      assert(!snap().job);
      doIt("wash", j, id);
      assert(!snap().job);
      dry(s.laundry, 300);
      assert(item(id).dry);
      assert.equal(item(id).at, "line");
      assert(!snap().job);
      play("collect", 1 - j, id);
      assert.equal(item(id).at, "home");
      assert.equal(item(id).returnedBy, 1 - j);
      assert(item(id).dry);
    });
  }
  test("linen: worker does not wake sleeping partner " + j, () => {
    const { s, send, until, play } = room();
    const sleeper = () => nightSnapshot(s)?.people[1 - j];
    send("activity:task:" + (1 - j) + ":sleep");
    until(() => sleeper()?.asleep);
    const serial = sleeper().serial;
    play("wash", j, "kitchen");
    assert.equal(sleeper().serial, serial);
    assert(sleeper().asleep);
  });
  test("linen: partner turns a page during laundry " + j, () => {
    const { s, send, until, doIt, finish, snap } = room();
    send("activity:task:" + (1 - j) + ":read");
    until(() => s.activities.actors[1 - j].book?.open === 1);
    const original = s.activities.actors[1 - j].book;
    doIt("wash", j, "towel");
    until(() => snap().job?.tap);
    assert.equal(rhythmSnapshot(s).people[j].id, "laundry");
    send("activity:next:" + (1 - j));
    finish();
    assert.equal(original, s.activities.actors[1 - j].book);
    assert.equal(original.page, 1);
  });
}
test("linen: all four clips stay occupied; no duplicate jobs and no timer starts a return", () => {
  const { s, play, item, snap, send, doIt } = room();
  for (const [n, p] of linens.entries()) play("wash", n % 2, p.id);
  assert.equal(snap().items.filter((a) => a.at === "line").length, 4);
  assert.equal(new Set(linens.map((p) => p.slot)).size, 4);
  const before = item("mat").remaining;
  send("laundry:air");
  assert(item("mat").remaining < before);
  doIt("hang", 1, "mat");
  assert(!snap().job);
  dry(s.laundry, 380);
  assert(!snap().job);
  assert(snap().items.every((a) => a.dry && a.at === "line"));
  play("collect", 1, "towel");
  assert.equal(item("towel").at, "home");
  assert.equal(item("kitchen").at, "line");
  assert.equal(item("mat").at, "line");
});
test("linen: wiping and drying alone do not clean, unlike actual washing", () => {
  const { s, snap, item, play, doIt } = room();
  play("use", 1, "kitchen");
  assert(item("kitchen").dirty && !item("kitchen").dry);
  assert(!item("towel").dirty);
  doIt("use", 0, "kitchen");
  assert(!snap().job);
  play("hang", 1, "kitchen");
  dry(s.laundry, 210);
  play("collect", 0, "kitchen");
  assert(item("kitchen").dry && item("kitchen").dirty);
  play("wash", 1, "kitchen");
  assert(!item("kitchen").dirty);
});
for (const removed of [false, true])
  test("linen: real shower leaves water on the floor; mat away = " + removed, () => {
    const { s, play, item, send, until, snap } = room();
    if (removed) play("hang", 1, "mat");
    send("activity:task:0:wash");
    until(() => nightSnapshot(s)?.people[0]?.phase === "doing");
    until(() => !nightSnapshot(s)?.people[0]);
    assert(snap().floor > 0);
    if (removed) {
      assert(snap().floor > 50);
      assert(item("mat").dry && item("mat").at === "line");
      play("collect", 0, "mat");
    }
    assert(item("mat").wet > 0 && item("mat").at === "home");
    play("use", 0, "mat");
    assert.equal(snap().floor, 0);
    assert(item("mat").dirty);
  });
for (const phase of [
  "walk",
  "lift",
  "sink",
  "scrub",
  "wring",
  "carry",
  "lower",
  "clip",
  "raise",
  "unclip",
  "fold",
  "back",
  "put",
]) {
  test("linen: safe stop during " + phase, () => {
    const { s, snap, send, item, doIt, finish, until } = room();
    const collecting = ["unclip", "fold", "back", "put"].includes(phase);
    snap();
    if (collecting) Object.assign(s.laundry.items.towel, { at: "line", hungBy: 1 });
    doIt(collecting ? "collect" : "wash");
    until(
      () => s.laundry.job?.phase === phase && s.laundry.job.t > (phase === "scrub" ? 1.2 : 0.05),
    );
    doIt("wash", 1, "mat");
    assert.equal(snap().job.id, "towel");
    send("laundry:stop");
    assert(!snap().job?.tap);
    finish();
    assert(snap().last.cancelled);
    assert.equal(
      item("towel").at,
      ["unclip", "fold", "back", "clip", "raise"].includes(phase) ? "line" : "home",
    );
    assert(item("mat").at === "home" && item("mat").dry);
    if (phase === "scrub") assert(!item("towel").dry && item("towel").washedBy == null);
  });
}
test("linen: local storage restores a support rather than a hand and ages without a scheduler", () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    data = new Map(),
    key = "hd0.laundry.v1";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
  });
  try {
    const { s, doIt, until, snap, finish, frame } = room();
    doIt("wash");
    until(() => snap().job?.phase === "carry");
    const a = room();
    assert(!a.snap().job);
    assert.equal(a.item("towel").at, "home");
    assert(!a.item("towel").dry);
    finish();
    const orig = data.get(key);
    assert(orig);
    assert(startRehearsal(s, "laundry"));
    for (let i = 0; i < 4100 && s.rehearsal.status === "running"; i++) frame();
    assert.equal(s.rehearsal.status, "done");
    assert.equal(data.get(key), orig);
    exitRehearsal(s);
    const v = JSON.parse(orig);
    v.saved -= 500000;
    data.set(key, JSON.stringify(v));
    const restored = room();
    assert(restored.item("towel").dry);
    assert.equal(restored.item("towel").at, "line");
    assert(!restored.snap().job);
    data.set(key, "{");
    assert(room().snap().volatile);
  } finally {
    if (desc) Object.defineProperty(globalThis, "localStorage", desc);
    else delete globalThis.localStorage;
  }
});
test("linen: only explicit requests are accepted", () => {
  assert.equal(laundryRequest("你去晾晒白毛巾。"), "laundry:hang:1:towel");
  assert.equal(laundryRequest("我收回地垫"), "laundry:collect:0:mat");
  assert.equal(laundryRequest("擦台面"), "laundry:use:0:kitchen");
  assert.equal(laundryRequest("洗衣服"), "laundry:wash:0:shirt");
  assert.equal(laundryRequest("我去收回短袖上衣"), "laundry:collect:0:shirt");
  for (const x of ["能不能不要去洗毛巾", "晾晒与家务", "洗衣服了吗", "擦手厨房巾", "你今天收毛巾了吗"])
    assert.equal(laundryRequest(x), "");
  const { send, snap } = room();
  for (const x of [
    "laundry:collect:1",
    "laundry:wash:1:mat:extra",
    "laundry:wash:2:towel",
    "laundry:wash:0:shoes",
  ])
    send(x);
  assert(!snap().job);
});
