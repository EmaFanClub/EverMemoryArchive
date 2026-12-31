import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { initial, perform, step, shelfSnapshot } from "../scene/entry.mjs";
import { editions } from "../scene/editions.mjs";
import { locationOf } from "../scene/book-layout.mjs";
import { canOpenVolume } from "../scene/library.mjs";
import { beginRead } from "../scene/reading.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const cmd = (s, ...args) => args.forEach((k) => perform(s, "folio:" + k));
const has = (s, k) => shelfSnapshot(s).actions.includes(k);
function wait(s, condition, label) {
  for (let i = 0; i < 1200; i++) {
    step(s, { x: 0, z: 0 }, cfg, 1 / 30);
    if (condition()) return;
  }
  assert.fail(label + ": " + JSON.stringify(shelfSnapshot(s)));
}
const ready = (s) => wait(s, () => s.reading?.phase === "read", "opening book");
test("a narrow shared approach reserves only the swept lane, never the entire journey",()=>{
  for(const hz of [15,30,60]){
    const s=initial();
    s.mode="talk";
    Object.assign(s.p,{x:1.93,z:2.75});
    Object.assign(s.a,{x:1.91,z:3.30});
    beginRead(s);
    assert(s.reading.lead!=null);
    let overlap=0;
    for(let n=0;n<hz*20&&s.reading?.phase!=="read";n++){
      const before=[s.p,s.a].map(w=>[w.x,w.z]);
      step(s,{x:0,z:0},cfg,1/hz);
      const moved=[s.p,s.a].map((w,j)=>Math.hypot(w.x-before[j][0],w.z-before[j][1]));
      if(moved.every(v=>v>.07/hz))overlap++;
      assert(Math.hypot(s.p.x-s.a.x,s.p.z-s.a.z)>.41);
      assert(moved.every(v=>v<1/hz));
    }
    assert(overlap>hz);
    assert.equal(s.reading?.phase,"read");
  }
});
function close(s) {
  perform(s, "closeRead");
  wait(s, () => !s.reading && !s.library.job && !s.wantBook, "closing book");
}
function memory(t) {
  const data = new Map(),
    prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
  });
  t.after(() => {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete globalThis.localStorage;
  });
  return data;
}

test("the case, tray, drawer, bedside and tea table all lead to an actual shared spread", () => {
  assert.equal(editions.length, 11);
  assert.equal(new Set(editions.map((e) => e.version)).size, 11);
  const routes = [
    [],
    [],
    [],
    ["vase"],
    ["vase", "unstack"],
    ["vase", "unstack"],
    ["lower"],
    ["lower"],
    [],
    ["unstack"],
    ["unstack"],
  ];
  for (const [id, steps] of [
    ...routes.entries(),
    [0, ["night"]],
    [1, ["drawer", "bin"]],
    [2, ["table"]],
  ]) {
    const s = initial();
    cmd(s, "select:" + id, ...steps, "read");
    assert.equal(s.library.job?.id, id);
    const phases = new Set();
    wait(
      s,
      () => {
        phases.add(s.library.job?.phase);
        return s.reading?.phase === "read";
      },
      "book " + id,
    );
    for (const k of ["walk", "turn", "take", "carry"])
      assert.ok(phases.has(k), k + " missing for " + id);
    assert.equal(s.reading.volume, id);
    assert.deepEqual(s.reading.lines[0], editions[id].paper[0]);
    assert.ok(s.reading.down.every((k) => k > 0.99));
    assert.equal(s.vinyl.phase, "idle");
    assert.equal(has(s, "select"), false);
    close(s);
    assert.equal(s.library.bins.table.at(-1), id);
    assert.equal(s.library.bins.table.filter((i) => i === id).length, 1);
  }
});

test("a vase, the top volume, height and closed storage gate both physical and shortcut reads", () => {
  const s = initial();
  cmd(s, "select:5", "read");
  assert.equal(canOpenVolume(s), false);
  assert.equal(s.library.job, null);
  cmd(s, "vase");
  assert.deepEqual(shelfSnapshot(s).above, [4, 3]);
  cmd(s, "unstack");
  assert.deepEqual(s.library.bins.table, [10, 9, 8, 3, 4]);
  assert.ok(has(s, "read"));
  cmd(s, "select:6");
  assert.equal(canOpenVolume(s), false);
  cmd(s, "lower", "night");
  assert.equal(locationOf(s.library, 6), "night");
  cmd(s, "select:7", "lower");
  assert.ok(!has(s, "night"));
  cmd(s, "drawer", "bin", "drawer");
  assert.ok(!has(s, "read"));
  assert.equal(canOpenVolume(s), false);
  cmd(s, "drawer", "home");
  assert.equal(locationOf(s.library, 7), "shelf");
});

test("a full stack is split in batches and the top of the tray can be put away", () => {
  const s = initial();
  cmd(s, "select:0", "table", "select:1", "table", "select:2", "table", "select:10");
  assert.equal(shelfSnapshot(s).shift, 3);
  cmd(s, "unstack");
  assert.deepEqual(s.library.bins.tray, [2, 1, 0]);
  assert.ok(!has(s, "unstack"));
  cmd(s, "select:0", "home", "select:1", "home", "select:10", "unstack");
  assert.deepEqual(s.library.bins.table, [10]);
  assert.ok(has(s, "read"));
});

test("WASD or cancel before finishing a pickup never duplicates or relocates a book", () => {
  for (const phase of ["walk", "take", "carry"]) {
    const s = initial();
    cmd(s, "select:1", "read");
    wait(s, () => s.library.job?.phase === phase, phase);
    if (phase === "take") step(s, { x: 1, z: 0 }, cfg, 1 / 30);
    else cmd(s, "cancel");
    for (let i = 0; i < 480; i++) step(s, { x: 0, z: 0 }, cfg, 1 / 30);
    assert.ok(!s.library.job && !s.reading && !s.wantBook);
    assert.equal(locationOf(s.library, 1), "shelf");
    assert.ok(has(s, "read"));
  }
});

test("mark, last spread and location survive independently: reread from the ribbon, not the last page", (t) => {
  const data = memory(t),
    s = initial();
  cmd(s, "select:1", "read");
  ready(s);
  perform(s, "nextPage");
  ready(s);
  assert.equal(s.reading.page, 1);
  cmd(s, "pin");
  perform(s, "prevPage");
  ready(s);
  close(s);
  cmd(s, "night", "select:0");
  assert.equal(shelfSnapshot(s).pin, null);
  cmd(s, "select:1");
  const raw = data.get("hd0.books.v1");
  assert.ok(!raw.includes(editions[1].paper[0][0]));
  const restored = initial();
  const snap = shelfSnapshot(restored);
  assert.deepEqual([snap.id, snap.page, snap.pin, snap.location], [1, 0, 1, "night"]);
  cmd(restored, "returnPin");
  ready(restored);
  assert.equal(restored.reading.page, 1);
  cmd(restored, "pin");
  close(restored);
  assert.equal(shelfSnapshot(restored).pin, null);
  cmd(restored, "read");
  ready(restored);
  assert.equal(restored.reading.page, 1);
});

test("a glass votive is manually lit only on the table; reloading never relights it", (t) => {
  memory(t);
  const s = initial();
  cmd(s, "light");
  assert.ok(!s.library.lit);
  cmd(s, "candle", "light");
  assert.ok(s.library.lit);
  assert.ok(!has(s, "candle"));
  const again = initial();
  assert.ok(has(again, "light") && !again.library.lit);
  cmd(s, "light", "candle");
  assert.ok(!s.library.lit && !s.library.candle);
});

test("discard duplicate IDs, stale page offsets, oversized labels and persist no user book text", (t) => {
  const data = memory(t),
    s = initial();
  data.set(
    "hd0.books.v1",
    JSON.stringify({
      selected: -1,
      bins: { table: [2, 2, 88], night: [2, 0, 1], tray: [3, 3], bin: [0] },
      marks: [{ version: -1, pin: 1, page: 1 }],
      label: "L".repeat(120),
    }),
  );
  const snap = shelfSnapshot(s);
  assert.deepEqual([snap.id, snap.pin, snap.page], [0, null, 0]);
  const every = Object.values(s.library.bins).flat();
  assert.equal(new Set(every).size, every.length);
  assert.equal(s.library.label.length, 12);
  cmd(s, "label: 桌边：九月 ");
  assert.equal(s.library.label, "桌边：九月");
});
