import { test } from "node:test";
import assert from "node:assert/strict";
import { initial, perform } from "../scene/entry.mjs";
import { recordState, tickVinyl, vinylIntent, vinylSnapshot } from "../scene/vinyl.mjs";
import { createStereo, soundField } from "../scene/stereo.mjs";
import { renderSide, duration } from "../scene/score.mjs";

// A controlled audio clock, intentionally independent of room frame time.
// The rendering test below and the real browser check exercise actual PCM.
function audioClock() {
  let t = 0,
    live = false,
    id = -1,
    limit = 60,
    ended = false;
  return {
    title: (i) => (i < 4 ? "test track" : ""),
    duration: (i) => (i < 4 ? limit : 0),
    prepare: (i) => {
      id = i;
      ended = false;
      live = false;
      t = 0;
    },
    play(i, from) {
      if (id !== i || live) return false;
      t = from;
      live = true;
      return true;
    },
    advance(dt) {
      if (!live) return;
      t += dt;
      if (t >= limit) {
        t = limit;
        live = false;
        ended = true;
      }
    },
    reset() {
      id = -1;
      ended = false;
      t = 0;
      live = false;
    },
    spatial() {},
    pause() {
      live = false;
      return t;
    },
    snapshot: () => ({ loaded: id, playing: live, seconds: t, ready: true, ended }),
  };
}
function setup() {
  const s = initial(),
    a = audioClock();
  const step = (t) => {
    for (let i = 0; i < Math.round(t * 60); i++) {
      s.now += 1 / 60;
      tickVinyl(s, 1 / 60, a);
    }
  };
  const cmd = (str, t = 0) => {
    vinylIntent(s, "vinyl:" + str, a);
    step(t);
  };
  return { s, v: recordState(s), a, step, cmd, view: () => vinylSnapshot(s, a) };
}
test("four independent stereo sides, non-silent music, no clipping and a silent tail", async () => {
  const checksums = new Set();
  for (let j = 0; j < 4; j++) {
    const {
      sampleRate,
      channels: [l, r],
    } = await renderSide(j);
    assert.equal(l.length, duration(j) * sampleRate);
    assert.equal(l.length, r.length);
    let peak = 0,
      energy = 0,
      width = 0;
    for (let n = 0; n < l.length; n++) {
      peak = Math.max(peak, Math.abs(l[n]), Math.abs(r[n]));
      energy += l[n] * l[n];
      width += Math.abs(l[n] - r[n]);
    }
    assert(peak < 0.98 && peak > 0.25);
    assert(energy / l.length > 0.002);
    assert(width / l.length > 0.005);
    assert(Math.abs(l.at(-1)) < 0.0001);
    checksums.add(energy.toFixed(3));
  }
  assert.equal(checksums.size, 4);
  await assert.rejects(renderSide(4), /还没有曲目/);
});
test("nothing starts on entry or a shelf; quick listen mounts one record and uses only the audio clock", () => {
  const { v, cmd, a, step, view } = setup();
  step(100);
  cmd("play", 4);
  assert.equal(v.where, "shelf");
  assert.equal(v.phase, "idle");
  cmd("listen", 0.5);
  assert.equal(v.phase, "loading");
  assert.equal(v.where, "shelf");
  assert(!a.snapshot().playing);
  step(5);
  assert.equal(v.where, "deck");
  assert.equal(v.phase, "playing");
  assert.equal(v.arm, 1);
  step(120);
  assert.equal(v.seconds, 0);
  a.advance(6.19);
  step(0.05);
  assert.equal(v.seconds, 6.19);
  cmd("flip");
  cmd("return");
  cmd("select:1");
  assert.equal(v.side, 0);
  assert.equal(v.selected, 0);
  assert.equal(v.move, null);
  cmd("pause", 1);
  a.advance(90);
  assert.equal(v.seconds, 6.19);
  assert(view().controls.includes("flip"));
  cmd("play", 1);
  assert.equal(a.snapshot().seconds, 6.19);
  a.advance(1);
  step(0.1);
  assert.equal(v.seconds, 7.19);
  cmd("seek:52", 1);
  assert.equal(a.snapshot().seconds, 52);
  a.advance(9);
  step(1);
  assert.equal(v.phase, "ended");
  assert.equal(v.spin, 0);
  assert.equal(v.arm, 0);
  assert(!a.snapshot().playing);
  cmd("flip", 2);
  assert.equal(v.side, 1);
  assert.equal(v.seconds, 0);
  cmd("return", 3);
  assert.equal(v.where, "shelf");
  assert.equal(v.move, null);
});
test("stop and power off during setup never start a delayed song; album and needle interlocks", () => {
  const { cmd, a, v, step, view } = setup();
  cmd("listen", 0.28);
  cmd("stop", 8);
  assert(!a.snapshot().playing);
  assert.equal(v.where, "sleeve");
  cmd("return", 2);
  cmd("select:1");
  cmd("take", 2);
  cmd("place", 0.12);
  assert(v.raised && v.lid < 1);
  assert.equal(v.move.progress, 0);
  assert(!view().controls.includes("lid"));
  step(3);
  cmd("play", 0.33);
  cmd("power", 2);
  assert.equal(v.power, false);
  assert.equal(v.arm, 0);
  assert(!a.snapshot().playing);
  cmd("power", 1);
  assert(!a.snapshot().playing);
  cmd("play", 1);
  a.advance(2);
  cmd("power", 1);
  assert.equal(v.seconds, 2);
  assert(!a.snapshot().playing);
  cmd("power", 1);
  cmd("unload", 2);
  assert.equal(v.where, "sleeve");
  cmd("return", 2);
  cmd("select:2");
  cmd("listen", 8);
  assert.equal(v.where, "shelf");
  assert(!view().controls.includes("listen"));
  cmd("flip");
  assert.equal(view().id, 5);
  assert(view().controls.includes("bind"));
});
test("cabinet checks both feet, lamps remain interactive, no activity schedule or avatar relocation", () => {
  const { s, v, cmd, step } = setup();
  s.a.x = 0.65;
  s.a.z = 1.56;
  cmd("cabinet", 2);
  assert(!v.open);
  assert.equal(v.door, 0);
  s.a.x = 2;
  cmd("cabinet", 1);
  assert.equal(v.door, 1);
  s.p.x = 0.72;
  s.p.z = 2.55;
  step(1);
  assert.equal(v.door, 0);
  cmd("listen", 5);
  perform(s, "prop:lamp:0");
  assert.deepEqual(s.objects.lights, [false, true]);
  assert.equal(s.p.x, 0.72);
  assert.equal(s.a.x, 2);
  assert.equal(v.phase, "playing");
  assert.doesNotThrow(() => structuredClone(s));
});
test("saved state is paused, no stale file names, no pending actions", (t) => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else delete globalThis.localStorage;
  });
  let raw = null;
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: () => raw, setItem: (_, r) => (raw = r) },
    configurable: true,
  });
  const { cmd, a } = setup();
  cmd("select:1");
  cmd("flip");
  cmd("listen", 6);
  a.advance(5.51);
  cmd("pause");
  const { v } = setup();
  assert.equal(v.where, "deck");
  assert.equal(v.selected, 1);
  assert.equal(v.side, 1);
  assert.equal(v.phase, "paused");
  assert.equal(v.seconds, 5.51);
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), [
    "lid",
    "power",
    "seconds",
    "selected",
    "side",
    "volume",
    "where",
  ]);
  raw =
    '{"selected":2,"where":"deck","seconds":40,"phase":"playing","track":"private","volume":999}';
  const b = setup();
  assert.equal(b.v.seconds, 0);
  assert.equal(b.v.phase, "idle");
  assert.equal(b.v.volume, 1);
  assert.equal(b.view().track, "");
});
test("stereo geometry reverses with the listener and attenuates with distance", () => {
  const at = (x, d) =>
    soundField({ position: { x, y: 0.6, z: -2 }, matrixWorld: { elements: [0, 0, d] } });
  const [l, r] = at(2, -1);
  assert(l.pan < 0 && r.pan > 0);
  assert(at(2, 1)[0].pan > 0);
  assert(at(5, -1)[0].gain < l.gain);
});
test("real transport cancels pending decode and refuses an unavailable device", async () => {
  const denied = createStereo(() => {
    throw Error("no hardware");
  });
  assert.equal(denied.unlock(), false);
  denied.prepare(0);
  assert(denied.snapshot().error);
  assert(!denied.snapshot().playing);
  let finish;
  const a = createStereo(() => ({
    state: "running",
    destination: {},
    createGain: () => ({ gain: {}, connect() {} }),
    createStereoPanner: () => ({ connect() {} }),
    createAnalyser: () => ({ connect() {} }),
    decodeAudioData: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  }));
  assert(a.unlock());
  assert.equal(a.bind(1, { name: "no.wav", size: 1 }), false);
  assert(!a.bind(4, { name: "big.wav", size: 40 * 1024 ** 2 }));
  assert(a.bind(4, { name: "local.wav", size: 30, arrayBuffer: async () => new ArrayBuffer(30) }));
  a.prepare(4);
  await Promise.resolve();
  assert(!a.bind(4, null));
  a.pause();
  finish({ duration: 3 });
  await Promise.resolve();
  assert.equal(a.snapshot().loaded, -1);
  assert(!a.snapshot().playing);
  assert.equal(a.level(), 0);
  assert(a.bind(4, null));
  assert.equal(a.title(4), "");
});
