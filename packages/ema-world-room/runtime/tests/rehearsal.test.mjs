import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  initial,
  step,
  perform,
  setRoomRate,
  seekRhythm,
  rhythmSnapshot,
  nightSnapshot,
  personalSnapshot,
  sofaSnapshot,
  sharedSnapshot,
} from "../scene/entry.mjs";
import { choices, startRehearsal, exitRehearsal, rehearsalView } from "../scene/rehearsal.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, x = 0) => step(s, { x, z: 0 }, cfg, 1 / 60);
function run(s, n) {
  for (let i = 0; i < n * 60; i++) frame(s);
}
function until(s, ok, seconds = 160) {
  const by = s.now + seconds;
  while (s.now < by && !ok()) frame(s);
  assert.ok(ok(), JSON.stringify(rehearsalView(s)));
}

test("a rehearsal is not a chat command, a clock setting, a timer, or a new default", () => {
  const s = initial();
  setRoomRate(s, 8);
  perform(s, "rehearsal:night");
  assert.equal(startRehearsal(s, "__proto__"), false);
  run(s, 75);
  assert.equal(rhythmSnapshot(s).people[1].id, "game");
  assert.equal(rehearsalView(s), null);
  assert(!s.atlas);
  assert.equal(exitRehearsal(s), false);
});

for (const { id } of choices)
  for (const reverse of id === "round" ? [false] : [false, true]) {
    test(
      id +
        " / " +
        (reverse ? "reverse" : "original") +
        " uses real events then stops, replay is reversible",
      () => {
        let s = initial();
        const h = +!reverse,
          j = 1 - h;
        setRoomRate(s, reverse ? 8 : 4);
        run(s, 1);
        const home = structuredClone(s);
        assert(startRehearsal(s, id, reverse));
        const visits = new Set(),
          lights = new Set();
        let serial = null,
          pour = false,
          turnedAway = false;
        for (let i = 0; i < 60 * 45; i++) {
          frame(s);
          const v = rehearsalView(s);
          visits.add(v.number);
          if (s.atlas) lights.add(s.atlas.tokens[0]);
          if (s.objects.job?.phase === "pour") pour = true;
          if (id === "night") {
            const a = nightSnapshot(s)?.people[h];
            if (a?.asleep) serial ??= a.serial;
            if (serial != null) {
              assert.equal(a?.asleep, true);
              assert.equal(a.serial, serial);
            }
          }
          if (
            id === "read" &&
            s.activities.shared?.away === j &&
            s.activities.actors[h].book?.page === 1
          )
            turnedAway = true;
          if (i === 100) s = structuredClone(s);
          if (v.status !== "running") break;
        }
        const v = rehearsalView(s);
        assert.equal(v.status, "done", JSON.stringify(v));
        assert.equal(visits.size, v.total);
        assert.equal(pour, ["night", "read"].includes(id));
        if (id === "round") {
          assert.deepEqual([...lights], [0, 1, 3, 7, 15, 31]);
          const reader = personalSnapshot(s).people[1];
          assert.equal(reader.place, "sofa");
          assert.equal(reader.task, "read");
          assert.equal(reader.page, 1);
        }
        if (id === "read") {
          assert(turnedAway);
          assert.equal(s.objects.waterDone, 1);
          assert.equal(sharedSnapshot(s).phase, "together");
          assert.deepEqual(
            personalSnapshot(s).people.map((a) => a.page),
            [1, 1],
          );
        }
        if (id === "pillow") {
          const p = sofaSnapshot(s).pillow;
          assert.equal(p.phase, "resting");
          assert.equal(p.guest, h);
          assert.equal(s.pat.weight, 1);
          assert.equal(s.activities.actors[j].book.page, 1);
        }
        if (id === "night") {
          assert.equal(s.objects.waterDone, 1);
          assert.equal(s.objects.owner, -1);
          assert.equal(nightSnapshot(s).embrace, "hold");
        }
        run(s, 4);
        assert.deepEqual(rehearsalView(s), v);
        assert(exitRehearsal(s));
        assert.deepEqual(s, home);
      },
    );
  }

test("leaving mid-pour or switching scenes restores the suspended state, not an earlier preview", () => {
  const s = initial();
  perform(s, "activity:task:1:sleep");
  run(s, 20);
  assert(nightSnapshot(s).people[1].asleep);
  const home = structuredClone(s);
  for (const key of ["night", "read"]) {
    assert(startRehearsal(s, key));
    until(s, () => s.objects?.job?.phase === "pour");
    if (key === "read") assert(startRehearsal(s, "pillow", true));
    assert(exitRehearsal(s));
    assert.deepEqual(s, home);
  }
});

test("manual commands and steering hand control back without queuing another beat", () => {
  for (const direct of [false, true]) {
    const s = initial();
    setRoomRate(s, 4);
    startRehearsal(s, "round");
    run(s, 0.5);
    if (direct) perform(s, "come");
    else frame(s, 1);
    run(s, 25);
    assert.equal(rehearsalView(s).status, "manual");
    assert.equal(rhythmSnapshot(s).speed, 1);
    assert(!s.activities.actors[1].book);
    assert(exitRehearsal(s));
  }
});

test("when a result never arrives there is a stop, not a timed transition", () => {
  const s = initial();
  startRehearsal(s, "round");
  run(s, 1);
  s.places.attend = 1;
  run(s, 93);
  assert.equal(rehearsalView(s).status, "blocked");
  assert.equal(rehearsalView(s).number, 1);
  assert(!s.activities.actors[1].book);
});

test("no saved shelf, cup or interruptions leak into or out of the preview", () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const writes = [],
    reads = [];
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => {
        reads.push(k);
        return null;
      },
      setItem: (k) => writes.push(k),
    },
  });
  try {
    const s = initial();
    run(s, 1);
    reads.length = writes.length = 0;
    for (const { id } of choices) {
      startRehearsal(s, id);
      until(s, () => rehearsalView(s).status !== "running");
      assert.equal(rehearsalView(s).status, "done");
      exitRehearsal(s);
    }
    assert.deepEqual(writes, []);
    assert.deepEqual(reads, []);
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  }
});

test("a pending conversation or TV session is not replaced", () => {
  for (const state of [
    { thinking: true },
    { speaking: true },
    { pending: "nod" },
    { daily: { id: "tv" } },
    { daily: { id: "web" } },
  ]) {
    const s = Object.assign(initial(), state),
      before = structuredClone(s);
    assert.equal(startRehearsal(s, "round"), false);
    assert.deepEqual(s, before);
  }
});

test("advance to the next beat stops there and does not leave an accelerated clock on exit", () => {
  const s = initial();
  startRehearsal(s, "round");
  run(s, 1);
  seekRhythm(s);
  until(s, () => !s.debugClock.seek, 15);
  assert.equal(rehearsalView(s).number, 2);
  assert.equal(rhythmSnapshot(s).speed, 1);
  exitRehearsal(s);
  assert(!s.debugClock);
});
