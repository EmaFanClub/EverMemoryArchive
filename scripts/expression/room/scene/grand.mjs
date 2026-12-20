// Close piano, 24 kHz stereo. Optional instrument: Alexander Holm,
// Salamander Grand Piano v3 · https://github.com/sfzinstruments/SalamanderGrandPiano
// CC BY 3.0: https://creativecommons.org/licenses/by/3.0/ — key excerpts levelled,
// tuned, damped and spatialised. See server/pack-piano.py. No network access.
const hz = 24000;
const cell = hz * 5;
const roots = [];
for (let m = 33; m <= 87; m += 3) {
  for (const layer of m < 48 ? [4, 6] : m < 69 ? [4, 6, 8] : [6, 8]) roots.push([m, layer]);
}

async function localKeys() {
  if (typeof OfflineAudioContext === "undefined") return;
  // esbuild resolves this narrow optional glob at build time. Only unpack
  // the locally prepared key set on the first play of either piano side.
  const rate = hz / 1000;
  let file;
  try {
    file = await import("./grand-v3." + rate + ".local.bin", {
      with: { type: "bytes" },
    });
  } catch {
    // On a clean checkout the build has no sampled keys, only the model.
    return;
  }
  const offline = new OfflineAudioContext(2, 1, hz);
  const bank = await offline.decodeAudioData(file.default.slice().buffer);
  if (bank.numberOfChannels !== 2 || bank.length < cell * roots.length - 500)
    throw Error("Incomplete piano bank");
  return [bank.getChannelData(0), bank.getChannelData(1)];
}

function strike(n, left, right, bank, oscillator) {
  const { pitch, at, v, voice } = n;
  const root = Math.round(pitch / 3) * 3;
  const hard = v - (pitch > 70 ? 6 : 0) - (voice === 0 ? 2 : 0);
  const layer = hard < 45 && root < 69 ? 4 : hard > 56 && root >= 48 ? 8 : 6;
  const index = roots.findIndex(([m, l]) => m === root && l === layer);
  const pair = bank && index >= 0 ? bank : null;
  const start = pair ? index * cell : 0;
  const a = pair ? pair[0] : oscillator(pitch);
  const b = pair ? pair[1] : a;
  const step = pair ? 2 ** ((pitch - root) / 12) : 1;
  const size = Math.min(cell, a.length - start);
  const begin = Math.round(at * hz);
  const release = Math.round((n.off - at) * hz);
  const lift = Math.round((n.lift - at) * hz);
  const damp = Math.exp(-1 / (hz * (pitch > 64 ? 0.112 : pitch > 45 ? 0.16 : 0.21)));
  const bleed = Math.exp(-1 / (hz * 0.34));
  const tail = Math.floor(Math.min(lift + 1.15 * hz, (size - 1) / step, left.length - begin));
  const gain =
    (v / 60) ** 1.56 *
    (pair ? 1 : 0.28) *
    (pitch > 78 ? 1 - Math.min(0.32, (pitch - 78) * 0.055) : pitch < 41 ? 0.89 : 1);
  const pan = Math.min(0.16, Math.max(-0.16, (pitch - 61) * 0.005));
  // Partial damping between pedal changes. The melody rings longer than
  // the left hand, especially where eighth notes start to flow.
  const open = voice === 1 ? 0.84 : pitch < 46 ? 0.75 : 0.59;
  const soft = pair ? 0.47 + 0.0047 * v : 0.33;
  let envelope = 1,
    finger = 1,
    l = 0,
    r = 0;
  for (let i = 0; i < tail; i++) {
    const x = start + i * step,
      j = Math.floor(x),
      u = x - j;
    l += soft * (a[j] + u * (a[j + 1] - a[j]) - l);
    r += soft * (b[j] + u * (b[j + 1] - b[j]) - r);
    if (i >= release) finger *= bleed;
    if (i >= lift) envelope *= damp;
    const g = gain * envelope * (open + (1 - open) * finger) * Math.min(1, (tail - i) / 370);
    left[begin + i] += (0.91 * l + 0.09 * r) * g * (1 - pan);
    right[begin + i] += (0.91 * r + 0.09 * l) * g * (1 + pan);
  }
}

// Four short, unequal returns. Orthogonal feedback, with a darker decay
// above the hammer band. Keep the direct signal close to the listener.
async function wood(l, r, breathe) {
  const a = new Float32Array(1249),
    b = new Float32Array(1657),
    c = new Float32Array(2063),
    d = new Float32Array(2447);
  let w = 0,
    x = 0,
    y = 0,
    z = 0,
    peak = 0;
  for (let i = 0; i < l.length; i++) {
    if (breathe && !(i % 262144)) await breathe();
    const j = i % a.length,
      k = i % b.length,
      m = i % c.length,
      n = i % d.length;
    w += 0.62 * (a[j] - w);
    x += 0.59 * (b[k] - x);
    y += 0.56 * (c[m] - y);
    z += 0.53 * (d[n] - z);
    a[j] = 0.48 * l[i] + 0.408 * (w + x - y - z);
    b[k] = 0.48 * r[i] + 0.389 * (w - x + y - z);
    c[m] = 0.37 * r[i] + 0.374 * (w - x - y + z);
    d[n] = 0.37 * l[i] + 0.353 * (w + x + y + z);
    l[i] += 0.23 * (w + y - 0.47 * z);
    r[i] += 0.23 * (x + z + 0.41 * y);
    peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
  }
  const gain = 1.46 / Math.max(peak, 0.001);
  for (let i = 0; i < l.length; i++) {
    if (breathe && !(i % 524288)) await breathe();
    const tail = Math.min(1, (l.length - i - 1) / hz);
    l[i] = Math.tanh(l[i] * gain) * tail;
    r[i] = Math.tanh(r[i] * gain) * tail;
  }
}

export async function playPiano(performance, voice, breathe, load = localKeys) {
  const keys = await load();
  if (breathe) await breathe();
  const memo = new Map();
  const oscillator = (pitch) => {
    if (!memo.has(pitch)) memo.set(pitch, voice(pitch, 0));
    return memo.get(pitch);
  };
  const l = new Float32Array(hz * performance.seconds),
    r = new Float32Array(l.length);
  let i = 0;
  for (const note of performance.notes) {
    if (breathe && !(i++ % 16)) await breathe();
    strike(note, l, r, keys, oscillator);
  }
  await wood(l, r, breathe);
  return { sampleRate: hz, channels: [l, r], instrument: keys ? "grand" : "model" };
}
