// 窗雨手记 · piano recital; 海边夜行 · electric sessions.
import { pianoSides } from "./pianist.mjs";
import { playPiano } from "./grand.mjs";

export const releases = [
  {
    title: "窗雨手记",
    artist: "Modern Piano",
    color: "#73b8dd",
    tracks: ["晚一点关灯", "雨停以后"],
  },
  {
    title: "海边夜行",
    artist: "电钢琴 · 夜曲",
    color: "#f69e83",
    tracks: ["蓝色末班车", "月亮漂向海面"],
  },
  { title: "留白", artist: "本机选曲 · 仅此页面", color: "#a1c9ae", tracks: [null, null] },
];
const harmonies = {
  F: [41, 48, 52, 57, 60, 67],
  G: [43, 50, 53, 59, 62, 69],
  Em: [40, 47, 50, 55, 59, 62],
  Am: [45, 52, 55, 60, 64, 71],
  Dm: [38, 45, 48, 53, 57, 64],
  C: [36, 43, 47, 52, 55, 62],
  B: [47, 50, 55, 59, 62, 67],
  D: [38, 45, 48, 54, 57, 64],
  A: [33, 40, 45, 52, 55, 60],
  Cs: [40, 43, 48, 52, 55, 60],
  Gs: [43, 50, 53, 57, 60, 62],
};
// A phrase is 8 half-beat cells, or 6 for the waltzes. A dot sustains, 0 is a rest.
const scores = [
  {
    tempo: 91,
    beats: 4,
    key: -3,
    form: "ababcbab",
    phrases: {
      a: [
        "F 0 72 76 . 79 . 76 74",
        "Em 71 . . 67 . 71 74 .",
        "Dm 0 69 72 76 . 72 69 .",
        "C 67 . . . 0 . 64 67",
      ],
      b: [
        "F 69 . 72 . . 74 76 .",
        "G 71 . . 69 67 . 62 .",
        "Am 0 64 67 69 . 72 76 .",
        "Cs 74 . . 72 67 . 0 .",
      ],
      c: [
        "Dm 77 . 76 . 72 69 . 65",
        "D 66 . 69 72 . . 74 .",
        "G 71 . 74 79 . 74 71 .",
        "Gs 72 . . 69 . 67 . 0",
      ],
    },
    end: "C 67 . 64 . 60 . . .",
  },
  {
    tempo: 60,
    beats: 3,
    key: -5,
    form: "abcbab",
    phrases: {
      a: ["C 79 . . . 76 .", "B 74 . 71 . . .", "A 72 . . 71 67 .", "Em 64 . . . 0 ."],
      b: ["F 65 . . 69 72 .", "C 76 . . . 72 .", "Dm 74 . 69 . 65 .", "Gs 67 . . . . ."],
      c: ["Am 81 . . 79 76 .", "G 79 . . 76 74 .", "F 76 . 77 . 81 .", "Em 79 . . . . ."],
    },
    end: "C 72 . . . . .",
  },
];
const rate = 24000,
  tau = Math.PI * 2;
export function duration(id) {
  if (pianoSides[id]) return pianoSides[id].seconds;
  const s = scores[id - pianoSides.length];
  return s ? Math.ceil(((s.form.length * 4 + 1) * s.beats * 60) / s.tempo + 4) : 0;
}
// A damped, mildly inharmonic string pair per pitch. Recurrences avoid
// millions of trig calls on the rendering thread. Keep the bank per side.
function voice(midi, kind) {
  const base = 440 * Math.pow(2, (midi - 69) / 12);
  const partials =
    kind === 0
      ? [1, 0.58, 0.29, 0.15, 0.086, 0.06, 0.019, 0.018]
      : kind === 1
        ? [1, 0.19, 0.035, 0.24, 0.06]
        : kind === 2
          ? [1, 0.32, 0.095, 0.065, 0.04]
          : [1, 0.43, 0.21];
  const life = kind === 3 ? 1.7 : Math.min(4.9, 3.9 * Math.pow(260 / base, 0.27));
  const wave = new Float32Array(Math.ceil(rate * life));
  for (let p = 0; p < partials.length; p++) {
    const h = kind === 1 ? [1, 2, 3, 4.015, 9.08][p] : p + 1;
    const f = base * h * (1 + 0.000094 * (h * h - 1));
    if (f > rate * 0.45) continue;
    const a = (tau * f) / rate,
      r = Math.exp((-(1.05 + p * 0.43) * (4.1 / life)) / rate);
    const c = 2 * Math.cos(a) * r,
      c2 = 2 * Math.cos(a * 1.00155) * r;
    let x = 0,
      y = -Math.sin(a) / r,
      xx = 0,
      yy = y;
    const gain = partials[p] * (kind === 3 ? 0.84 : 0.67) * (kind === 0 && p > 1 ? 0.83 : 1);
    for (let n = 0; n < wave.length; n++) {
      const v = x * c - y * r * r;
      y = x;
      x = v;
      const w = xx * c2 - yy * r * r;
      yy = xx;
      xx = w;
      wave[n] += (0.68 * x + 0.32 * xx) * gain;
    }
  }
  if (kind === 0) {
    // Short felt impact, deterministic per key. It dies out before the strings.
    let noise = midi * 31,
      lp = 0;
    for (let n = 0; n < rate * 0.064; n++) {
      noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
      lp = 0.69 * lp + 0.31 * (noise / 2147483648 - 1);
      wave[n] += (lp * 0.27 + 0.085 * Math.sin(n * 0.049)) * Math.exp(-n / 325);
    }
  }
  for (let n = 0; n < wave.length; n++)
    wave[n] *= Math.min(1, n / (kind === 1 ? 74 : 109), (wave.length - n) / 2400);
  return wave;
}
export async function renderSide(id, yieldWork, loadKeys) {
  if (pianoSides[id]) return playPiano(pianoSides[id], voice, yieldWork, loadKeys);
  const score = scores[id - pianoSides.length];
  if (!score) throw Error("这个面还没有曲目");
  const { beats, tempo, key, form, phrases } = score;
  const bars = [...form].flatMap((x) => phrases[x]).concat(score.end);
  const spb = 60 / tempo;
  const size = duration(id) * rate;
  const L = new Float32Array(size),
    R = new Float32Array(size);
  const bank = new Map();
  let seed = id + 71;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function note(start, num, len, amp, kind = 0, pan = 0.5) {
    const pitch = num + key,
      ident = pitch * 8 + kind;
    if (!bank.has(ident)) bank.set(ident, voice(pitch, kind));
    const v = bank.get(ident),
      at = Math.max(0, Math.round((0.04 + start * spb + 0.017 * (random() - 0.5)) * rate));
    const sustain = Math.round(len * spb * rate),
      tail = Math.floor(rate * (kind === 3 ? 0.09 : 0.34));
    const n = Math.min(sustain + tail, v.length, size - at);
    const g = amp * (0.93 + 0.12 * random());
    for (let i = 0; i < n; i++) {
      const x = v[i] * g * Math.min(1, (sustain + tail - i) / tail);
      L[at + i] += x * Math.sqrt(1 - pan);
      R[at + i] += x * Math.sqrt(pan);
    }
  }
  function brush(t, kick, gain) {
    let f = 0,
      a = 0;
    const at = Math.round((0.04 + t * spb) * rate);
    for (let i = 0; i < rate * 0.24; i++) {
      const u = i / rate,
        b = random() - 0.5;
      const sample = kick
        ? Math.sin(tau * (52 * u + 1.5 * (1 - Math.exp(-u * 40)))) * Math.exp(-u * 16)
        : (b - f) * Math.exp(-u * 24);
      f = b;
      a = 0.7 * a + 0.3 * sample;
      L[at + i] += gain * a;
      R[at + i] += gain * a * 0.94;
    }
  }
  for (const [i, row] of bars.entries()) {
    if (yieldWork && !(i % 2)) await yieldWork();
    const [symbol, ...cells] = row.split(" "),
      ch = harmonies[symbol];
    const t = i * beats,
      last = i === bars.length - 1;
    const swell = 0.89 + 0.13 * Math.sin(i * 0.43) + 0.09 * Math.sin(i * 0.18);
    const jazz = id === 2;
    const part = i >> 2,
      k = jazz ? 2 : 0;
    const swing = (j) => j * 0.5 + (jazz && j % 2 ? 0.076 : 0);
    if (last) {
      ch.forEach((v, j) => note(t + 0.06 * j, v, 5, 0.27 - 0.018 * j, k, 0.29 + 0.065 * j));
    } else if (jazz) {
      note(t, ch[0] - 12, 1.42, 0.46, 3, 0.48);
      note(t + 2.56, ch[1] - 12, 0.75, 0.31, 3);
      for (let j = 2; j < 5; j++) {
        note(t + 0.56 + 0.016 * j, ch[j], 0.82, 0.18, 2, 0.28 + j * 0.08);
        note(t + (i % 2 ? 2 : 2.56), ch[j], 0.54, 0.12, 2, 0.28 + j * 0.08);
      }
      if (i > 2 && i < bars.length - 3) {
        brush(t, true, 0.38);
        brush(t + 2.55, true, 0.22);
        brush(t + 1, false, 0.36);
        brush(t + 3, false, 0.4);
        for (let j = 0; j < 8; j++) brush(t + swing(j), false, j % 2 ? 0.14 : 0.07);
      }
    } else {
      const indices =
        beats === 4
          ? i % 2
            ? [0, 1, 3, 4, 2, 1, 3, 4]
            : [0, 1, 2, 3, 4, 3, 1, 2]
          : [0, 1, 3, 2, 4, 3];
      indices.forEach((j, p) => {
        if ((id === 3 && p % 2) || (part === 0 && p === indices.length - 1)) return;
        const n = ch[j];
        note(
          t + p * 0.5,
          n,
          p === 0 ? beats - 0.12 : id === 3 ? 2.7 : 1.62,
          swell * (p === 0 ? 0.34 : p % 2 ? 0.135 : 0.184),
          k,
          0.28 + j * 0.059,
        );
      });
      if (id === 3 || part === 2 || part === 4)
        note(t + 0.025, ch[2], beats - 0.33, 0.113, 2, 0.71);
    }
    cells.forEach((v, j) => {
      if (!Number(v)) return;
      let l = j + 1;
      while (cells[l] === ".") l++;
      const when = t + swing(j) + 0.026;
      const length = last ? 4 : Math.max(0.2, swing(l) - swing(j) - 0.034);
      note(when, +v, length + 0.18, (j === 0 ? 0.49 : 0.413) * swell, k, 0.575);
      if ((part === 2 || part === 4 || last) && j === 0 && !jazz)
        note(when + 0.018, +v + 12, length + 0.45, 0.088, 1, 0.68);
      if (id === 3 && j === 0) note(when + 0.55, +v + 12, 1.8, 0.109, 1, 0.31);
    });
  }
  bank.clear();
  // Diffuse soundboard tail: four unequal delays, orthogonal feedback and
  // treble damping. Render in chunks so handling a record doesn't freeze the room.
  const a = new Float32Array(1087),
    b = new Float32Array(1297),
    c = new Float32Array(1753),
    d = new Float32Array(1999);
  const wet = id === 2 ? 0.125 : id === 3 ? 0.28 : 0.205;
  let w = 0,
    x = 0,
    y = 0,
    z = 0;
  for (let i = 0; i < size; i++) {
    if (yieldWork && !(i % 262144)) await yieldWork();
    const j = i % a.length,
      k = i % b.length,
      m = i % c.length,
      n = i % d.length;
    w = 0.34 * w + 0.66 * a[j];
    x = 0.34 * x + 0.66 * b[k];
    y = 0.34 * y + 0.66 * c[m];
    z = 0.34 * z + 0.66 * d[n];
    a[j] = 0.49 * L[i] + 0.388 * (w + x + y + z);
    b[k] = 0.49 * R[i] + 0.388 * (w - x + y - z);
    c[m] = 0.32 * L[i] + 0.388 * (w + x - y - z);
    d[n] = -0.32 * R[i] + 0.388 * (w - x - y + z);
    L[i] += wet * (w + y - z * 0.32);
    R[i] += wet * (x - z + w * 0.32);

    const fade = Math.min(1, (size - i) / (rate * 1.1));
    L[i] = Math.tanh(1.6 * L[i]) * 0.88 * fade;
    R[i] = Math.tanh(1.6 * R[i]) * 0.88 * fade;
  }
  return { sampleRate: rate, channels: [L, R] };
}
