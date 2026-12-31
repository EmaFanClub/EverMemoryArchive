// node scripts/expression/train.mjs (after pnpm --dir packages/ema-action-motion build) — deterministic CPU experiment, no recordings,
// no browser history, network access, TTS calls or external dependencies.
// Fail rather than silently replacing the release weights.
import { deepStrictEqual } from "node:assert";
import frozen from "../../packages/ema-action-motion/dist/weights.js";
import { context, features, score, centre } from "../../packages/ema-action-motion/dist/activity.js";
function random(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
// Generate separate sequences, not a random frame split. Pulses stand for
// syllable-like spans; their exact support is the target. Pauses, hum, clicks
// and breath-like noise are NOT positives. This is not a speech corpus.
function synth(n, seed) {
  const r = random(seed);
  const pick = (a, b) => a + Math.floor(r() * (b - a + 1));
  return Array.from({ length: n }, () => {
    const p = [],
      y = [];
    const noise = 10 ** (-pick(18, 54) / 10);
    function add(level, count) {
      const duration = count;
      for (let i = 0; i < duration; i++) {
        const bloom = Math.sin((Math.PI * (i + 0.5)) / duration);
        p.push(
          noise * (0.1 + 1.8 * r()) + level * (0.06 + 0.94 * bloom * bloom) * (0.65 + 0.7 * r()),
        );
        y.push(Number(level > 0));
      }
    }
    const k = pick(2, 6);
    add(0, pick(2, 36));
    for (let j = 0; j < k; j++) {
      if (j) add(0, pick(0, 9));
      add(10 ** (-pick(0, 14) / 10), pick(9, 24));
    }
    add(0, pick(2, 36));
    for (let j = 0; j < 2; j++) {
      if (r() < 0.45) {
        const start = pick(0, p.length - 5),
          len = pick(1, 4),
          amount = 10 ** (-pick(4, 24) / 10);
        for (let i = start; i < start + len; i++) p[i] += amount;
      }
    }
    return { x: features(p), y };
  });
}
const rand = random(42214);
const rows = (n) => [...Array.from({ length: n }, () => (rand() - 0.5) * 0.54), 0];
const width = 8;
const net = [...Array.from({ length: width }, () => rows(context.length)), rows(width)];
const train = synth(1400, 271828);
const frames = train.flatMap(({ x, y }) => x.map((f, i) => [f, y[i]]));
const out = net.at(-1);
const h = [];
for (let epoch = 0; epoch < 6; epoch++) {
  const rate = 0.028 / (1 + epoch * 0.65);
  for (let i = frames.length - 1; i >= 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const data = frames[j];
    frames[j] = frames[i];
    frames[i] = data;
    const [x, y] = data;
    // SGD, sigmoid + binary cross entropy. Gradients use pre-update weights.
    const d = rate * (score(net, x, h) - y);
    for (let k = 0; k < width; k++) {
      const e = d * out[k] * (1 - h[k] * h[k]);
      const row = net[k];
      for (let s = 0; s < x.length; s++) row[s] -= e * x[s];
      row[x.length] -= e;
      out[k] -= d * h[k];
    }
    out[width] -= d;
  }
}
const model = net.map((row) => row.map((w) => +w.toFixed(6)));
// A real alternative, not just the frozen V3. Choose the scalar RMS gate on
// a separate calibration split before ever touching the test split.
function error(split, fn) {
  const diff = split.map(({ x, y }) => Math.abs((fn(x) ?? x.length * 4.6) - centre(y)));
  return diff.reduce((s, v) => s + v, 0) / diff.length;
}
const gate = (db) => (x) => centre(x.map((f) => Number(f[5] >= 1 + db / 20)));
const calibration = synth(240, 3571);
const [threshold] = Array.from({ length: 36 }, (_, i) => [
  -i - 3,
  error(calibration, gate(-i - 3)),
]).sort((a, b) => a[1] - b[1])[0];
const test = synth(480, 65537);
const report = {
  units: "mean absolute error in ms to synthetic activity centre (before scheduling)",
  train: train.length,
  trainFrames: frames.length,
  calibration: calibration.length,
  test: test.length,
  parameters: model.flat().length,
  fixed: +error(test, (x) => x.length * 4.6).toFixed(3),
  thresholdDb: threshold,
  gate: +error(test, gate(threshold)).toFixed(3),
  learned: +error(test, (x) => centre(x.map((f) => score(model, f)))).toFixed(3),
};
console.log(JSON.stringify(report));
if (!model.flat().every(Number.isFinite)) throw Error("non-finite coefficient");
deepStrictEqual(model, frozen);
console.log("Reproduced all frozen coefficients");
