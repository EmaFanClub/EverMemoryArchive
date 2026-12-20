import test from "node:test";
import assert from "node:assert/strict";
import { createFrameRuntime } from "../client/frame-runtime.mjs";

function harness(fail) {
  const boundary = createFrameRuntime(() => {
    throw Error("diagnostic failure");
  });
  const s = { p: { x: 2, z: 3 }, a: { x: 0, z: 0 }, now: 0, task: "read", book: { page: 8 } };
  const events = [],
    receipts = [];
  let fault = fail;
  const trip = (name) => {
    events.push(name);
    if (name === fault) throw Error("private failure body");
  };
  const ops = {
    sync: () => trip("sync"),
    hud: () => trip("hud"),
    advance() {
      s.now++;
      if (fault === "simulation") {
        delete s.task;
        s.book.page = 22;
        s.extra = true;
        s.p.x = NaN;
      }
      trip("simulation");
    },
    project() {
      trip("projection");
      return { ...s };
    },
    pose() {
      trip("pose");
      return { attention: 7 };
    },
    scenery: () => trip("scenery"),
    weather: () => trip("weather"),
    camera: () => trip("camera"),
    paint() {
      trip("render");
      return true;
    },
    receipt(id) {
      trip("receipt");
      receipts.push(id);
    },
    ui: () => trip("ui"),
    fallback: () => trip("fallback"),
  };
  return {
    s,
    ops,
    events,
    receipts,
    boundary,
    recover() {
      fault = null;
    },
    run: () => boundary.run(s, ops),
  };
}

for (const name of [
  "sync",
  "hud",
  "projection",
  "scenery",
  "weather",
  "camera",
  "ui",
  "receipt",
  "pose",
  "render",
  "simulation",
]) {
  test(name + " fault does not kill the next frame, duplicate a tick or leak payloads", () => {
    const h = harness(name);
    h.run();
    assert.equal(h.s.now, name === "simulation" ? 0 : 1);
    assert.equal(h.s.task, "read");
    assert.equal(h.s.book.page, 8);
    assert(!("extra" in h.s));
    assert.equal(h.s.p.x, 2);
    assert.equal(h.events.filter((x) => x === "render").length, 1);
    assert.equal(h.events.at(-1), "ui");
    const invalid = ["sync", "projection", "receipt", "pose", "render", "simulation"].includes(
      name,
    );
    assert.deepEqual(h.receipts, invalid ? [] : [7]);
    assert.deepEqual(h.boundary.status(), { [name]: 1 });
    h.recover();
    assert(h.run());
    assert.equal(h.receipts.length, invalid ? 1 : 2);
    assert(!h.events.includes("fallback"));
  });
}

test("only repeated simulation/rig faults trigger fallback, never UI, network or context loss", () => {
  for (const k of ["ui", "render", "sync", "pose", "simulation"]) {
    const h = harness(k);
    for (let i = 0; i < 6; i++) h.run();
    assert.equal(
      h.events.filter((e) => e === "fallback").length,
      +["pose", "simulation"].includes(k),
    );
    assert.equal(h.events.filter((e) => e === "render").length, 6);
    h.recover();
    assert(h.run());
  }
  const h = harness();
  h.ops.paint = () => false;
  h.run();
  assert.equal(h.s.now, 1);
  assert.deepEqual(h.receipts, []);
});
test("failed resident merge cannot partially move an actor or overwrite the book", () => {
  const { boundary, s } = harness();
  const prev = structuredClone(s),
    { p, a } = s;
  assert.equal(
    boundary.transaction("merge", s, () => {
      s.book.page = 19;
      s.a.z = Infinity;
    }),
    false,
  );
  assert.deepEqual(s, prev);
  assert.equal(
    boundary.transaction("merge", s, () => {
      s.a.x = 8;
      throw Error("late failure");
    }),
    false,
  );
  assert.deepEqual(s, prev);
  assert.equal(s.p, p);
  assert.equal(s.a, a);
});
