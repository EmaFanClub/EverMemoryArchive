import { describe, it, expect } from "vitest";
import { planSmileTiming, smilePhase } from "../src/expression/index.js";

function pulses(ms: number, rate: number, gain = 0.2) {
  return Float32Array.from({ length: 1.2 * rate }, (_, i) => {
    const t = (i * 1000) / rate - ms;
    return t >= 0 && t < 600
      ? gain * Math.sin(t * Math.PI * 0.2) * (0.25 + Math.sin((t * Math.PI) / 150) ** 2)
      : 0;
  });
}
describe("short-phrase timing (no voice service or avatar)", () => {
  it.each([8000, 16000, 32000, 44100, 48000])(
    "follows position, not gain or file length at %i Hz",
    (rate) => {
      const a = planSmileTiming(pulses(150, rate), rate);
      const b = planSmileTiming(pulses(350, rate), rate);
      expect(a.reason).toBe("activity");
      expect(b.reason).toBe("activity");
      expect(Math.abs(b.shiftMs - a.shiftMs - 200)).toBeLessThanOrEqual(2);
      expect(planSmileTiming(pulses(150, rate, 0.02), rate)).toEqual(a);
    },
  );
  it("keeps endpoints, order and the length of the hold under extreme offsets", () => {
    for (const delta of [0, 98, -102, 216, -216, 1e6, -1e6]) {
      const phases = Array.from({ length: 1201 }, (_, i) => smilePhase(i / 1200, delta, 1200));
      expect(phases[0]).toBe(0);
      expect(phases.at(-1)).toBe(1);
      expect(phases.every((v, i) => i === 0 || phases[i - 1] < v)).toBe(true);
      expect(phases.filter((t) => t > 0.31 - 1e-8 && t < 0.61 + 1e-8)).toHaveLength(361);
    }
    expect(smilePhase(0.33, NaN, 0)).toBe(0.33);
  });
  it("abstains rather than extracting cues from silence, flat beds, transients, malformed or split input", () => {
    const split = Float32Array.from({ length: 32000 }, (_, i) =>
      (i > 2000 && i < 8000) || (i > 17000 && i < 24000) ? 0.2 : 0,
    );
    const impulse = new Float32Array(16000);
    impulse[80] = 1;
    for (const [x, why] of [
      [new Float32Array(16000), "quiet"],
      [new Float32Array(16000).fill(0.2), "flat"],
      [new Float32Array(16000).fill(NaN), "quiet"],
      [pulses(150, 16000, 1e-6), "quiet"],
      [split, "multiple"],
      [impulse, "uncertain"],
      [new Float32Array(16000 * 3), "duration"],
    ] as const)
      expect(planSmileTiming(x, 16000)).toEqual({ reason: why, shiftMs: 0 });
    for (const rate of [NaN, 0, Infinity, -1, 5000, 999999])
      expect(planSmileTiming(split, rate).reason).toBe("duration");
  });
});
