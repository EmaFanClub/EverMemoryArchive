// Frozen out-of-domain check. Usage after building packages/ema-action-motion:
// node scripts/expression/evaluate.mjs /path/to/fsdd/recordings
// FSDD 26eb9aaf76e81b692f806f9140c2d2777410d7a1, CC BY-SA 4.0
// https://github.com/Jakobovski/free-spoken-digit-dataset
// No labels for when to smile. Measure response to a known +123 ms delay,
// not semantic timing. Keep rejected examples in all end-to-end metrics.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { planSmileTiming } from "../../packages/ema-action-motion/dist/index.js";
const folder = process.argv[2];
if (!folder) throw Error("Expected FSDD recordings directory");
const names = readdirSync(folder)
  .filter((n) => /^\d_[a-z0-9]+_\d+\.wav$/i.test(n))
  .sort();
if (names.length !== 3000) throw Error("Expected 3000 original recordings");
function load(name) {
  const b = readFileSync(join(folder, name));
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE")
    throw Error("need PCM WAV");
  let ok = false;
  for (let i = 12; i + 8 <= b.length;) {
    const n = b.readUInt32LE(i + 4),
      tag = b.toString("ascii", i, i + 4);
    i += 8;
    if (tag === "fmt " && n >= 16)
      ok =
        b.readUInt16LE(i) === 1 &&
        b.readUInt16LE(i + 2) === 1 &&
        b.readUInt32LE(i + 4) === 8000 &&
        b.readUInt16LE(i + 14) === 16;
    if (ok && tag === "data" && i + n <= b.length && n % 2 === 0)
      return Float32Array.from({ length: n / 2 }, (_, j) => b.readInt16LE(i + j * 2) / 32768);
    i += n + (n % 2);
  }
  throw Error("expected mono 8k signed 16-bit PCM");
}
// Baseline: the same -20 dB power threshold picked on synthetic calibration.
// Like the net, fit within the same deformation bounds. No MLP confidence gate.
function gate(x) {
  const p = [];
  for (let i = 0; i < x.length; i += 80) {
    let sum = 0;
    for (let j = i; j < i + 80; j++) sum += x[j] ** 2;
    p.push(sum / 80);
  }
  const max = Math.max(...p);
  const hot = p.map((v, i) => (v >= max * 0.01 ? (i + 0.5) * 10 : 0)).filter(Boolean);
  if (!hot.length || max < 1e-6) return 0;
  const maxShift = Math.floor(Math.min(220, (x.length / 8) * 0.18));
  const centre = hot.reduce((a, b) => a + b, 0) / hot.length;
  return Math.max(-maxShift, Math.min(maxShift, Math.round(centre - (0.46 * x.length) / 8)));
}
let seed = 8641;
const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
const stats = Object.fromEntries(
  ["clean", "click", "snr10"].map((k) => [
    k,
    { gate: [], net: [], accepted: 0, fallback: {}, bothOK: 0 },
  ]),
);
for (const name of names) {
  const x = load(name);
  let peak = 0,
    ss = 0;
  for (const v of x) {
    peak = Math.max(peak, Math.abs(v));
    ss += v * v;
  }
  const noise = Math.sqrt((ss / x.length) * 0.3);
  // Same total length, same background in both takes. Shift by a non-grid
  // interval. Neither the file midpoint nor the louder syllable is a label.
  const n = Math.ceil((x.length + 3200) / 80) * 80;
  const offset = Math.round(0.46 * n - x.length / 2 - 492);
  for (const [mode, r] of Object.entries(stats)) {
    const bed = new Float32Array(n);
    if (mode === "snr10") for (let k = 0; k < n; k++) bed[k] = (rand() * 2 - 1) * noise;
    if (mode === "click") bed.fill(peak, 240, 256);
    const pair = [0, 984].map((extra) => {
      const pcm = bed.slice();
      for (let j = 0; j < x.length; j++) pcm[offset + extra + j] += x[j];
      return { net: planSmileTiming(pcm, 8000), gate: gate(pcm) };
    });
    const [a, b] = pair;
    const err = Math.abs(b.net.shiftMs - a.net.shiftMs - 123);
    r.net.push(err);
    r.gate.push(Math.abs(b.gate - a.gate - 123));
    if (pair.every((p) => p.net.reason === "activity")) {
      r.accepted++;
      if (err <= 20) r.bothOK++;
    } else {
      const why = pair.find((p) => p.net.reason !== "activity").net.reason;
      r.fallback[why] = (r.fallback[why] ?? 0) + 1;
    }
  }
}
function summary(x) {
  const sorted = x.slice().sort((a, b) => a - b);
  return {
    mae: +(x.reduce((s, v) => s + v, 0) / x.length).toFixed(2),
    p95: sorted[Math.ceil(0.95 * x.length) - 1],
    within20: x.filter((v) => v <= 20).length,
  };
}
for (const [mode, r] of Object.entries(stats)) {
  console.log(
    JSON.stringify({
      mode,
      n: r.net.length,
      fixed: 123,
      gate: summary(r.gate),
      net: summary(r.net),
      accepted: r.accepted,
      acceptedWithin20: r.bothOK,
      fallback: r.fallback,
    }),
  );
}
