import weights from "./weights.js";
import { features, score, centre } from "./activity.js";

export type SmileTiming = Readonly<{
  shiftMs: number;
  centreMs?: number;
  reason: "activity" | "duration" | "quiet" | "flat" | "multiple" | "uncertain";
}>;

// Precompute once, after decoding and before starting playback. Keep the
// browser's audio clock and the existing mouth lane untouched. No emotion
// is inferred here; the caller must already have chosen a joy gesture.
export function planSmileTiming(samples: Float32Array, rate: number): SmileTiming {
  const ms = (samples.length * 1000) / rate;
  const stay = (reason: Exclude<SmileTiming["reason"], "activity">): SmileTiming => ({
    shiftMs: 0,
    reason,
  });
  if (
    !Number.isFinite(ms) ||
    ms < 400 ||
    ms > 2500 ||
    !Number.isFinite(rate) ||
    rate < 8000 ||
    rate > 192000
  )
    return stay("duration");
  const power = [];
  for (let i = 0; i < Math.ceil(ms / 10); i++) {
    const from = Math.round((i * rate) / 100),
      to = Math.min(samples.length, Math.round(((i + 1) * rate) / 100));
    if (to <= from) break;
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j] * samples[j];
    power.push(sum / (to - from));
  }
  const peak = Math.max(...power);
  if (!Number.isFinite(peak) || peak < 1e-6) return stay("quiet");
  if (power.filter((x) => x < 0.02 * peak).length < 4) return stay("flat");
  const probability = features(power).map((row) => score(weights, row));
  let confident = 0,
    prev = -1;
  for (let i = 0; i < probability.length; i++) {
    if (probability[i] < 0.7) continue;
    if (prev >= 0 && i - prev > 24) return stay("multiple");
    prev = i;
    confident++;
  }
  if (confident < 12) return stay("uncertain");
  const centreMs = centre(probability);
  if (centreMs === null) return stay("uncertain");
  // For both V3 smiles the held region is [31%,61%]. Align its middle to
  // activity, not to the loudest audio sample. Restrict deformation of ramps.
  const bound = Math.floor(Math.min(0.18 * ms, 220));
  const shiftMs = Math.max(-bound, Math.min(bound, Math.round(centreMs - 0.46 * ms)));
  return { centreMs: Math.round(centreMs), shiftMs, reason: "activity" };
}

// Piecewise-linear time warp: translate the held region without shortening
// it, and join it continuously to neutral frames at the original endpoints.
export function smilePhase(u: number, shiftMs: number, durationMs: number): number {
  if (!Number.isFinite(u)) return 0;
  if (!(u > 0 && u < 1)) return u <= 0 ? 0 : 1;
  if (!shiftMs || !Number.isFinite(shiftMs) || !(durationMs > 0)) return u;
  const d = Math.min(0.18, Math.max(-0.18, shiftMs / durationMs));
  if (u < 0.31 + d) return (0.31 * u) / (0.31 + d);
  if (u <= 0.61 + d) return u - d;
  return 1 - (0.39 * (1 - u)) / (0.39 - d);
}

export { createPartnerMotion, type PartnerFrame, type PartnerProximity } from "./partner.js";
export { createDialogueMotion, type DialogueSignal, type DialogueFrame } from "./dialogue.js";
export * from "./contact.js";
export * from "./pinch.js";
export * from "./pair.js";
export * from "./pair-body.js";
export * from "./pair-scores.js";
export * from "./pair-horiz.js";
