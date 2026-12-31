import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  initial,
  perform,
  step,
  nightSnapshot,
  rhythmSnapshot,
  setRoomRate,
  seekRhythm,
  setRhythmIntent,
} from "../scene/entry.mjs";
import { recordState } from "../scene/vinyl.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 60);
function run(s, seconds, x = 0) {
  for (let i = 0; i < seconds * 60; i++) frame(s, x);
}
const who = (s, j) => rhythmSnapshot(s).people[j];
function resident(h) {
  const s = initial();
  perform(s, "activity:task:" + h + ":sleep");
  run(s, 22);
  assert.equal(nightSnapshot(s).people[h].asleep, true);
  return s;
}
function queue(s, j) {
  perform(s, "activity:task:" + j + ":wash");
  perform(s, "activity:join:" + j + ":sleep:hug");
}

test("the room clock is opt-in, local to a room and bounded; vinyl transport stays on the outer clock", () => {
  const regular = initial(),
    fast = initial();
  assert.equal(rhythmSnapshot(regular).speed, 1);
  for (const rate of [0, -1, 16, 1.5, NaN, Infinity, "8", null])
    assert.equal(setRoomRate(fast, rate), false);
  assert.equal(rhythmSnapshot(fast).speed, 1);
  for (const rate of [1, 2, 4, 8]) assert.equal(setRoomRate(fast, rate), true);
  for (const s of [regular, fast]) {
    recordState(s).raised = true;
    run(s, 0.25);
  }
  assert.ok(regular.vinyl.lid > 0 && regular.vinyl.lid < 1);
  assert.equal(fast.vinyl.lid, regular.vinyl.lid);
  assert.equal(rhythmSnapshot(regular).roomSeconds, 0.25);
  assert.equal(rhythmSnapshot(fast).roomSeconds, 2);
});

for (const h of [0, 1])
  test(
    "8x and 1x visit the same night and water states; sleeper " + h + " keeps their clock",
    () => {
      const j = 1 - h;
      const s = resident(h),
        control = structuredClone(s),
        start = who(s, h).elapsed;
      const serial = nightSnapshot(s).people[h].serial;
      queue(s, j);
      queue(control, j);
      setRoomRate(s, 8);
      run(s, 1);
      assert.deepEqual(who(s, j).next, { id: "sleep", label: "抱着睡", kind: "requested" });
      assert.equal(who(s, h).elapsed, start + 8);
      run(s, 8);
      run(control, 72);
      assert.deepEqual(nightSnapshot(s), nightSnapshot(control));
      assert.equal(nightSnapshot(s).embrace, "hold");
      assert.equal(who(s, j).next, null);
      for (const t of [s, control]) perform(t, "activity:break:" + j);
      run(s, 5);
      run(control, 40);
      assert.deepEqual(nightSnapshot(s), nightSnapshot(control));
      assert.deepEqual(rhythmSnapshot(s).people, rhythmSnapshot(control).people);
      assert.equal(s.objects.waterDone, 1);
      assert.equal(nightSnapshot(s).embrace, "hold");
      assert.equal(nightSnapshot(s).people[h].serial, serial);
      assert.equal(who(s, h).elapsed, start + 112);
      assert(who(s, j).recent.some((r) => r.id === "wash"));
      assert(who(s, j).recent.some((r) => r.id === "water"));
      for (const a of ["a", "p"]) assert.deepEqual([s[a].x, s[a].z], [control[a].x, control[a].z]);
    },
  );

test("next stops on the exact transition without the rest of a fast frame", () => {
  const s = resident(1);
  queue(s, 0);
  while (who(s, 0).phase !== "test" && s.now < 55) frame(s);
  assert.equal(who(s, 0).phase, "test");
  const ref = structuredClone(s);
  seekRhythm(s);
  for (let i = 0; i < 61 && s.debugClock.seek; i++) frame(s);
  while (who(ref, 0).phase === "test" && ref.now < 65) frame(ref);
  assert.equal(who(s, 0).phase, "lather");
  assert.equal(s.now, ref.now);
  assert.equal(rhythmSnapshot(s).speed, 1);
  assert.equal(rhythmSnapshot(s).seeking, false);
  assert.equal(who(s, 1).phase, "doing");
});

test("next cannot invent an event or wake somebody when there is no next step", () => {
  const s = resident(1);
  seekRhythm(s);
  run(s, 7.5);
  assert.equal(rhythmSnapshot(s).roomSeconds, 82);
  assert.equal(rhythmSnapshot(s).speed, 1);
  assert.equal(who(s, 1).phase, "doing");
  assert.equal(who(s, 1).next, null);
});

test("manual movement is real time, resumes the selected rate on release and cancels a seek", () => {
  const s = initial(),
    other = initial();
  setRoomRate(s, 8);
  run(s, 0.5, 1);
  run(other, 0.5, 1);
  assert.equal(rhythmSnapshot(s).manual, true);
  assert.equal(s.now, other.now);
  assert.deepEqual([s.p.x, s.p.z], [other.p.x, other.p.z]);
  run(s, 0.5);
  assert.equal(rhythmSnapshot(s).roomSeconds, 4.5);
  seekRhythm(s);
  frame(s, 1);
  assert.equal(rhythmSnapshot(s).seeking, false);
  assert.equal(rhythmSnapshot(s).speed, 1);
});

test("tentative windows can be replaced and expire without interrupting, waking or enqueuing", () => {
  const s = resident(1),
    ref = structuredClone(s);
  for (const [j, plan] of [
    [-1, null],
    [0, { id: "unknown" }],
    [1, { id: "read", earliestIn: -1 }],
    [0, { id: "wash", earliestIn: 2, latestIn: 2 }],
    [1, { id: "game", latestIn: Infinity }],
  ])
    assert.equal(setRhythmIntent(s, j, plan), false);
  assert(setRhythmIntent(s, 1, { id: "read", earliestIn: 2, latestIn: 9 }));
  assert.equal(who(s, 1).tentative.kind, "tentative");
  assert.equal(who(s, 1).next, null);
  assert(setRhythmIntent(s, 1, { id: "water", latestIn: 6 }));
  assert.equal(who(s, 1).tentative.id, "water");
  setRoomRate(s, 4);
  run(s, 1.5);
  run(ref, 6);
  assert.equal(who(s, 1).tentative, null);
  assert.deepEqual(nightSnapshot(s), nightSnapshot(ref));
  assert.deepEqual(rhythmSnapshot(s).people, rhythmSnapshot(ref).people);
  assert(!s.objects?.job);
});

test("cancelling a queue, reaching a tentative wash and clearing a hint are independent", () => {
  const s = resident(1);
  setRhythmIntent(s, 0, { id: "wash" });
  setRhythmIntent(s, 1, { id: "listen" });
  queue(s, 0);
  assert(who(s, 0).tentative);
  assert.equal(who(s, 0).next.id, "sleep");
  perform(s, "activity:unqueue:0");
  assert.equal(who(s, 0).next, null);
  run(s, 18);
  assert.equal(who(s, 0).id, "wash");
  assert.equal(who(s, 0).tentative, null);
  assert.equal(who(s, 1).tentative.id, "listen");
  assert(setRhythmIntent(s, 1, null));
  assert.equal(who(s, 1).tentative, null);
});

test("history is bounded and detached; it records observed activities, never text or proposed actions", () => {
  const s = initial();
  for (let i = 0; i < 12; i++) {
    perform(s, "activity:task:0:" + (i % 2 ? "idle" : "read"));
    run(s, 2);
  }
  setRhythmIntent(s, 0, { id: "listen", text: "private" });
  const before = who(s, 0);
  assert.equal(before.recent.length, 8);
  assert(
    before.recent.every(
      (r) => r.to >= r.from + 0.25 && !Object.hasOwn(r, "text") && r.id !== "listen",
    ),
  );
  assert(!JSON.stringify(before).includes("private"));
  before.recent[0].label = "changed";
  before.tentative.id = "game";
  assert.notEqual(who(s, 0).recent[0].label, "changed");
  assert.equal(who(s, 0).tentative.id, "listen");
});

test("hot-loading the observer during sleep preserves elapsed room time and needs no saved plans", () => {
  const s = resident(0),
    elapsed = who(s, 0).elapsed;
  delete s.rhythm;
  delete s.debugClock;
  assert.equal(who(s, 0).elapsed, elapsed);
  assert.equal(who(s, 0).next, null);
  assert.deepEqual(who(s, 0).recent, []);
  run(s, 1);
  assert.equal(who(s, 0).elapsed, elapsed + 1);
});
