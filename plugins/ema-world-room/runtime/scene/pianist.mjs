import { late, after } from "./lamplight.mjs";

function midi(s) {
  const [, letter, alter, octave] = /^([A-G])([#b]?)([0-8])$/.exec(s) || [];
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter];
  if (base == null) throw Error("Unknown key: " + s);
  return base + 12 * (+octave + 1) + (alter === "b" ? -1 : alter ? 1 : 0);
}

// Timing is authored, not a random 'humanise' pass. Millisecond offsets separate
// the weight of a bass attack from the slightly late singing voice. The pedal
// is lifted after (not before) each new bass; broken chords decay under it.
function interpret(score, meter) {
  const notes = [],
    pedals = [],
    bars = [];
  const held = [[], [], []];
  let t = 0.13;
  function letGo(voice, when) {
    for (const n of held[voice]) n.off = Math.max(n.at + 0.06, when);
    held[voice] = [];
  }
  for (const line of score.trim().split("\n")) {
    const [header, left, right, counter, changes] = line.split("|").map((x) => x.trim());
    const [bpm, velocity] = header.split(" ").map(Number);
    const count = left.split(" ").length;
    if (count !== meter && !(bars.length === 0 && count === 2)) throw Error(line);
    const ends = changes ? changes.split(" ").map(Number) : [];
    if (bars.length) pedals.push(t + 0.038);
    bars.push(t);
    const d = 30 / bpm;
    const time = (cell) =>
      t +
      (cell +
        (bpm < 72 ? 0.065 : 0.032) * Math.sin((2 * Math.PI * cell) / count) +
        0.013 * (cell % 2)) *
        d;
    for (const slot of ends) pedals.push(time(slot) + 0.034);
    for (const [voice, row] of [left, right, counter].entries()) {
      if (!row) {
        letGo(voice, t - 0.05);
        continue;
      }
      const cells = row.split(" ");
      if (cells.length !== count) throw Error("Bad meter: " + line);
      cells.forEach((cell, i) => {
        const parts = cell.split("/");
        parts.forEach((part, j) => {
          if (part === ".") return;
          const pos = i + j / parts.length;
          const accent = part.includes("!") ? 4 : part.includes("?") ? -5 : 0;
          const keys = part.replace(/[!?]/g, "").split("+");
          const onset =
            time(pos) +
            [0, 0.018, 0.009][voice] +
            (i % 2 ? 0.006 : -0.004) +
            0.005 * Math.sin(bars.length * 1.9 + i * 0.8);
          letGo(voice, onset - (voice === 1 ? 0.012 : 0.038));
          if (part === "-") return;
          keys.forEach((key, k) => {
            const pitch = midi(key);
            const top = k === keys.length - 1;
            const finger =
              voice === 1 && top
                ? 1
                : voice === 2 || !top
                  ? 0.64
                  : i === 0
                    ? 0.81
                    : i === 1
                      ? 0.55
                      : i % 2
                        ? 0.58
                        : 0.638;
            const lean = i === 0 ? 2 : parts.length > 1 ? -6 : i % 2 ? -3 : 0;
            const v = Math.round(
              (velocity + accent + lean + 1.7 * Math.sin(1.33 * bars.length + i * 0.5 + voice)) *
                finger,
            );
            const n = { pitch, at: onset + k * 0.021, v, voice, bar: bars.length };
            held[voice].push(n);
            notes.push(n);
          });
        });
      });
    }
    t += d * count;
  }
  for (let i = 0; i < 3; i++) letGo(i, t);
  pedals.push(t + 0.44);
  notes.sort((a, b) => a.at - b.at);
  const previous = new Map();
  for (const note of notes) {
    const prior = previous.get(note.pitch);
    if (prior) {
      prior.off = Math.min(prior.off, note.at - 0.046);
      prior.lift = Math.min(prior.lift, note.at - 0.029);
    }
    previous.set(note.pitch, note);
    const pedal = pedals.find((x) => x > note.at + 0.065) ?? t;
    note.lift = Math.max(note.off, pedal);
  }
  return { notes, pedals, bars, seconds: Math.ceil(t + 4.1) };
}

export const pianoSides = [interpret(late, 8), interpret(after, 6)];
