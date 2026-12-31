import test from "node:test";
import assert from "node:assert/strict";
import { duration, renderSide } from "../scene/score.mjs";
import { pianoSides } from "../scene/pianist.mjs";
import { recordState, rememberDisc } from "../scene/vinyl.mjs";

test("both handwritten parts have playable key releases, pedal changes and room for decay", () => {
  for (const [i, { notes, bars, pedals, seconds }] of pianoSides.entries()) {
    assert.equal(duration(i), seconds);
    assert.equal(bars.length, i ? 30 : 49);
    assert.ok(pedals.length >= bars.length);
    const keys = new Map();
    for (const { at, pitch, v, off, lift } of notes) {
      assert.ok(at > (keys.get(pitch) ?? 0));
      assert.ok(pitch >= 33 && pitch <= 87 && v > 0 && v < 128);
      assert.ok(at < off && off <= lift && lift < seconds - 2);
      keys.set(pitch, lift);
    }
    assert.ok(notes.some((n) => n.lift - n.off > 1.5));
    assert.ok(notes.some((n) => n.voice === 2));
    assert.ok(notes.some((n) => n.at > seconds - 10));
  }
  const pitches = (i, bar) =>
    pianoSides[i].notes.filter((n) => n.bar === bar && n.voice === 1).map((n) => n.pitch);
  assert.deepEqual(pitches(0, 1), [69, 71]);
  assert.deepEqual(pitches(0, 2).slice(0, 1), [78]);
  assert.deepEqual(pitches(1, 27).concat(pitches(1, 28)).slice(0, 3), [69, 71, 78]);
});

test("new pressing discards obsolete offsets on reload and hot swap, then resumes paused", (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() =>
    old ? Object.defineProperty(globalThis, "localStorage", old) : delete globalThis.localStorage,
  );
  let data = JSON.stringify({ selected: 0, side: 1, where: "deck", seconds: 49, volume: 0.24 });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => data,
      setItem: (_, v) => {
        data = v;
      },
    },
  });
  const v = recordState({});
  assert.equal(v.seconds, 0);
  assert.equal(v.volume, 0.24);
  const hot = {
    vinyl: { ...v, pressing: undefined, phase: "playing", seconds: 42, request: true },
  };
  assert.equal(recordState(hot).phase, "idle");
  assert.equal(hot.vinyl.seconds, 0);
  assert.equal(hot.vinyl.request, false);
  v.seconds = 12.42;
  rememberDisc(v);
  const restored = recordState({});
  assert.equal(restored.side, 1);
  assert.equal(restored.seconds, 12.42);
  assert.equal(restored.phase, "paused");
});

test("cancelling during piano decoding never starts rendering the notes", async () => {
  let calls = 0;
  await assert.rejects(
    renderSide(
      0,
      () => {
        throw Error("cancelled");
      },
      async () => {
        calls++;
        return null;
      },
    ),
    /cancelled/,
  );
  assert.equal(calls, 1);
});
