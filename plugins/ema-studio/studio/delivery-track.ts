import { planSmileTiming, smilePhase } from "@prism-shadow/EverMemoryArchive/action-motion";
import { deliveryStyle, isDelivery, type Delivery } from "@penguinharness/use-ema/companion-contract";

export type Pose = [number, number, number, number];

// Optional normalized head inclination for a held listening gesture.
// Short clips, the opening smile and neutral resets keep the legacy tuple.
export type StagePose = Pose | [...Pose, number];

type Range = { start: number; end: number };
const ease = (x: number) => {
  const v = Math.min(1, Math.max(0, x));
  return v * v * (3 - 2 * v);
};
const neutral = (): Pose => [0, 0, 0, 0];

// Eye smile, mouth corners and gaze; jaw motion stays on the audio clock.
const poses = {
  joy: [0.5, 0.45, 0.07],
  care: [0.12, 0.12, -0.1],
  sadness: [0, -0.25, -0.23],
  surprise: [0, 0, 0.21],
  anger: [0, -0.3, 0.02],
} as const;

export function deliveryFrame(cue: unknown, phase: number): Pose {
  if (!isDelivery(cue) || !Number.isFinite(phase) || phase <= 0 || phase >= 1) return neutral();
  const [eyes, form, gaze] = poses[deliveryStyle(cue)];
  const amount = cue.endsWith(".soft") ? 0.5 : 1;
  const hold = amount * ease(phase / 0.22) * ease((1 - phase) / 0.34);
  const glance = amount * ease(phase / 0.12) * ease((0.7 - phase) / 0.42);
  if (cue === "joy.soft" || cue === "joy.clear") {
    // V3: keep a readable 30% hold for both, rather than compressing
    // soft joy into a blink. Let the gaze return before the corners fall.
    const arc = (from: number, peak: number, release: number, end: number) =>
      ease((phase - from) / (peak - from)) * ease((end - phase) / (end - release));
    const open = cue === "joy.clear";
    const closure = open
      ? 0.977 * arc(0.115, 0.31, 0.61, 0.86)
      : 0.19 * arc(0.105, 0.285, 0.69, 0.89) + 0.615 * arc(0.14, 0.31, 0.61, 0.825);
    return [
      (open ? 1 : 0.96) * arc(0.035, 0.235, 0.685, 0.94),
      (open ? 0.995 : 0.84) * arc(0.01, open ? 0.245 : 0.31, 0.77, 1),
      gaze * glance,
      closure,
    ];
  }
  return [eyes * hold, form * hold, gaze * glance, 0];
}

// Power is only a clock. Do not infer a new emotion from volume or text.
// Keep a connected phrase across consonants, but let real pauses relax it.
function phrases(samples: Float32Array, rate: number) {
  const energy: number[] = [];
  let peak = 0;
  for (let i = 0; i < Math.ceil((samples.length * 100) / rate); i++) {
    const a = Math.round((i * rate) / 100),
      b = Math.min(samples.length, Math.round(((i + 1) * rate) / 100));
    let sum = 0;
    for (let j = a; j < b; j++) sum += samples[j] * samples[j];
    const power = sum / Math.max(1, b - a);
    energy.push(power);
    peak = Math.max(peak, power);
  }
  const runs: Range[] = [];
  let first = -1,
    last = -1,
    count = 0;
  const close = () => {
    if (count >= 6) runs.push({ start: first * 10, end: (last + 1) * 10 });
    count = 0;
    first = -1;
  };
  const threshold = Math.max(0.002 ** 2, peak * 0.0007);
  for (let i = 0; i < energy.length; i++) {
    if (energy[i] < threshold) continue;
    if (first !== -1 && i - last > 23) close();
    if (first === -1) first = i;
    last = i;
    count++;
  }
  close();
  return { runs, energy };
}

// The small network was fitted to individual phrases, not paragraphs.
// Split a long uninterrupted breath near a trough, never on a fixed timer.
// These internal boundaries only move the accents, not the resting expression.
function accents(run: Range, energy: number[]) {
  const n = Math.ceil((run.end - run.start) / 2200);
  const stride = (run.end - run.start) / n;
  const result: Range[] = [];
  let start = run.start;
  for (let i = 1; i < n; i++) {
    const target = run.start + i * stride;
    const lo = Math.max(start + 850, target - 360, run.end - (n - i) * 2500);
    const hi = Math.min(start + 2500, target + 360, run.end - 850);
    let end = Math.round(target / 10) * 10,
      best = Infinity;
    for (let j = Math.ceil(lo / 10); j <= Math.floor(hi / 10); j++) {
      let cost = 0;
      for (let k = j - 4; k <= j + 4; k++) cost += energy[k] ?? 0;
      const score = (cost + 1e-9) * (1 + ((10 * j - target) / 300) ** 2);
      if (score < best) {
        best = score;
        end = 10 * j;
      }
    }
    result.push({ start, end });
    start = end;
  }
  result.push({ start, end: run.end });
  return result;
}

// Estimate a reading window only when the user has not asked for audio.
export function readingMs(text: string) {
  return Math.min(13000, Math.max(1800, Array.from(text.trim()).length * 185));
}

// Build once per playback. Only the first accent gets a full eye closure.
// Under it a lighter expression survives between accents. Keep the independent
// jaw on the original audio clock and return to rest at either endpoint.
export function deliveryTrack(
  cue: Delivery,
  text: string,
  pcm?: { samples: Float32Array; rate: number },
) {
  const duration = pcm ? (pcm.samples.length * 1000) / pcm.rate : readingMs(text);
  const joy = cue === "joy.soft" || cue === "joy.clear";
  if (!Number.isFinite(duration) || duration <= 0 || (pcm && pcm.rate < 8000)) return neutral;
  if (duration <= 2500) {
    const shift = pcm && joy ? planSmileTiming(pcm.samples, pcm.rate).shiftMs : 0;
    return (ms: number) => deliveryFrame(cue, smilePhase(ms / duration, shift, duration));
  }
  const { runs, energy } = pcm
    ? phrases(pcm.samples, pcm.rate)
    : { runs: [{ start: 0, end: duration }], energy: [] };
  const beats = runs.flatMap((run) =>
    accents(run, energy).map(({ start, end }) => {
      const shift =
        pcm && joy
          ? planSmileTiming(
              pcm.samples.subarray(
                Math.round((start * pcm.rate) / 1000),
                Math.round((end * pcm.rate) / 1000),
              ),
              pcm.rate,
            ).shiftMs
          : 0;
      return { start, end, shift, run };
    }),
  );
  if (!beats.length) return neutral;
  const firstFull = beats.findIndex(
    (b) => b.start - beats[0].start < 2400 && b.end - b.start >= 500,
  );
  const tail = beats[beats.length - 1];
  // Final question: return the gaze to the listener; don't change the Actor cue.
  const question = /[?？][”」』"’）)]*\s*$/u.test(text);
  const strength = cue.endsWith(".clear") ? 1 : 0.84;
  let cursor = 0;
  return (ms: number): StagePose => {
    if (!Number.isFinite(ms) || ms <= 0 || ms >= duration) return neutral();
    // On normal playback this advances at most one beat. Seeking is reversible.
    while (cursor + 1 < beats.length && ms > (beats[cursor].end + beats[cursor + 1].start) / 2)
      cursor++;
    while (cursor > 0 && ms <= (beats[cursor - 1].end + beats[cursor].start) / 2) cursor--;
    const { start, end, shift, run } = beats[cursor];
    const span = end - start;
    const u = smilePhase((ms - start) / span, shift, span);
    const attack = Math.min(250, (run.end - run.start) * 0.32);
    const release = Math.min(330, (run.end - run.start) * 0.36);
    const gate = ease((ms - run.start) / attack) * ease((run.end - ms) / release);
    if (!gate) return neutral();
    const accent = Math.sin(Math.PI * u) ** 2;
    const listen = question ? ease((ms - Math.max(tail.run.start, tail.end - 2700)) / 800) : 0;
    // One held accent, not another blink. A real breath may bring the eyes
    // into the smile again. Internal cuts carry the expression more lightly.
    // Slow the head relative to the eyes and settle before the audio ends.
    const afterLead = firstFull < 0 || cursor > firstFull;
    const renewed = afterLead && start === run.start && span >= 700;
    const hold = ease((u - 0.06) / 0.28) * ease((0.94 - u) / 0.27);
    const atTail = question && run === tail.run && afterLead;
    const blend = firstFull < 0 ? 1 : ease((ms - beats[firstFull].end) / 360);
    const tilt = atTail
      ? 0.86 *
        blend *
        ease((ms - Math.max(run.start, tail.end - 2320)) / 720) *
        ease((run.end - ms) / 620)
      : 0;
    if (!joy) {
      const base = deliveryFrame(cue, 0.35);
      const amount = gate * (0.68 + 0.32 * accent);
      const face: Pose = [
        base[0] * amount,
        base[1] * amount,
        amount * (base[2] + 0.08 * listen),
        0,
      ];
      if (cue.startsWith("care.") && atTail) {
        face[2] += gate * 0.21 * listen * blend;
        return [...face, tilt * 0.82];
      }
      return face;
    }
    const lead = cursor === firstFull ? deliveryFrame(cue, u) : neutral();
    const soft = gate * strength;
    const face: Pose = [
      Math.max(lead[0], soft * (0.43 + 0.3 * accent) * (1 - 0.25 * listen)),
      Math.max(lead[1], soft * (0.44 + 0.26 * accent) * (1 - 0.38 * listen)),
      lead[2] + gate * (0.12 * listen - 0.086 * accent * (1 - listen)),
      Math.max(lead[3], soft * (0.09 + 0.24 * accent) * (1 - 0.6 * listen)),
    ];
    if (!afterLead) return face;
    // A change of gaze and a small inclination read better at full stage
    // size than a second full eye closure. Corners lead and outlast the lids.
    const corners = ease(u / 0.22) * ease((1 - u) / 0.25);
    const amount = gate * (0.92 + 0.08 * strength);
    const more: Pose = [
      amount * (0.58 + 0.38 * hold) * (1 - 0.18 * listen),
      amount * (0.565 + 0.295 * corners) * (1 - 0.22 * listen),
      gate * (0.26 * listen - 0.135 * hold * (1 - listen)),
      amount * (0.175 + (renewed ? 0.425 : 0.155) * hold) * (1 - 0.46 * listen),
    ];
    for (let i = 0; i < 4; i++) face[i] += (more[i] - face[i]) * blend;
    return [...face, tilt];
  };
}
