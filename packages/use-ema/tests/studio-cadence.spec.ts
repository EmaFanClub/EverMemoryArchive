import { describe, it, expect } from "vitest";
import { deliveryTrack, readingMs } from "../workbenches/ema/ui/src/delivery-track.js";
import { deliveryFrame } from "../src/services/delivery.js";
import { planSmileTiming, smilePhase } from "@prism-shadow/EverMemoryArchive/expression";

const text = "下雨了。车站前面的几棵树都换了颜色。你听见雨声了吗？";
function take(ms: number, runs: number[][], rate = 16000) {
  const samples = Float32Array.from({ length: Math.round((rate * ms) / 1000) }, (_, i) => {
    const t = (i * 1000) / rate;
    return runs.some(([a, b]) => t >= a && t < b)
      ? Math.sin((i * 2 * Math.PI * 173) / rate) * (0.13 + 0.07 * Math.sin(0.014 * t))
      : 0;
  });
  return { samples, rate };
}
const zero = [0, 0, 0, 0];

describe("Studio full-utterance expression track", () => {
  it("short clips retain their exact V4 mapping, including fallback and the threshold", () => {
    for (const ms of [300, 952, 2500]) {
      const pcm = take(ms, [[50, ms - 80]]);
      const pose = deliveryTrack("joy.soft", text, pcm);
      const shift = planSmileTiming(pcm.samples, pcm.rate).shiftMs;
      for (let t = 0; t <= ms; t += 10)
        expect(pose(t)).toEqual(deliveryFrame("joy.soft", smilePhase(t / ms, shift, ms)));
    }
  });
  it("follows pauses and later phrases, never replaying the opening eye closure", () => {
    const pcm = take(12800, [
      [200, 1400],
      [1800, 5400],
      [6000, 8450],
      [9000, 12400],
    ]);
    const frame = deliveryTrack("joy.soft", text, pcm);
    const open = deliveryTrack("joy.soft", text.replace("？", "。"), pcm);
    const later = frame(11600);
    expect(later[1]).toBeGreaterThan(0.18);
    expect(later[2]).toBeGreaterThan(0.1);
    expect(later[1]).toBeLessThan(open(11600)[1]);
    expect(frame(800)[3]).toBeCloseTo(0.805, 4);
    for (const t of [0, 40, 1650, 5700, 8700, 12700, 12800, 15100, NaN])
      expect(frame(t)).toEqual(zero);
    for (const t of [2600, 3850, 7200, 10200, 12100]) expect(frame(t)[0]).toBeGreaterThan(0.2);
    // A breath may renew the expression, but it must never replay the
    // .805 opening squeeze. The no-pause case below keeps its .34 limit.
    let run = 0,
      longest = 0;
    for (let t = 1900; t < 12800; t += 10) {
      const lid = frame(t)[3];
      expect(lid).toBeLessThan(0.61);
      run = t >= 6000 && lid > 0.46 ? run + 10 : 0;
      longest = Math.max(run, longest);
    }
    expect(longest).toBeGreaterThanOrEqual(350);
    expect(frame(11600)).toEqual(later);
  });
  it("moves later accents when speech moves but the duration does not", () => {
    const pose = (on: number) =>
      deliveryTrack(
        "joy.clear",
        "",
        take(9500, [
          [80, 1400],
          [on, on + 1600],
          [8100, 9050],
        ]),
      );
    const a = pose(3200),
      b = pose(3900);
    expect(a(3550)[1]).toBeGreaterThan(0.3);
    expect(b(3550)).toEqual(zero);
    expect(a(4000)).toEqual(b(4700));
  });
  it("keeps a continuous expression without repeated eye squeezes on unbroken speech", () => {
    const pcm = take(16800, [[0, 16800]], 44100);
    const pose = deliveryTrack("joy.clear", text, pcm);
    let prev = pose(3000);
    for (let t = 3010; t < 16500; t += 10) {
      const v = pose(t);
      expect(v[1]).toBeGreaterThan(0.2);
      expect(v[3]).toBeLessThan(0.34);
      expect(Math.max(...v.map((x, i) => Math.abs(x - prev[i])))).toBeLessThan(0.07);
      prev = v;
    }
    expect(pose(16800)).toEqual(zero);
  });
  it("doesn't lose the first smile to a pickup, or invent one for silence or care", () => {
    const pcm = take(6800, [
      [130, 350],
      [740, 2160],
      [2800, 6530],
    ]);
    const joy = deliveryTrack("joy.clear", text, pcm);
    expect(joy(1430)[3]).toBeCloseTo(0.977, 3);
    const care = deliveryTrack("care.soft", text, pcm);
    expect(care(5940)[3]).toBe(0);
    expect(care(5940)[2]).not.toBe(0);
    const quiet = deliveryTrack("joy.clear", text, take(8000, []));
    expect(quiet(800)).toEqual(zero);
    expect(quiet(4010)).toEqual(zero);
  });
  it("lets the eyes lead a sustained inclination only for the closing question", () => {
    const pcm = take(12800, [
      [180, 1460],
      [1800, 5500],
      [5910, 8460],
      [8900, 12450],
    ]);
    const question = deliveryTrack("joy.soft", text, pcm);
    const plain = deliveryTrack("joy.soft", text.replace("？", "。"), pcm);
    const care = deliveryTrack("care.soft", text, pcm);
    expect(question(800)).toHaveLength(4);
    expect(question(800)).toEqual(plain(800));
    expect(question(10200)[2]).toBeGreaterThan(0.09);
    expect(question(10200)[4] ?? 0).toBeLessThan(0.05);
    let held = 0;
    for (let ms = 10000; ms < 12450; ms += 10) {
      const v = question(ms);
      if ((v[4] ?? 0) > 0.6) held += 10;
      expect(v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1)).toBe(true);
      expect(plain(ms)[4] ?? 0).toBe(0);
      expect(care(ms)[3]).toBe(0);
      if (ms > 10600 && ms < 12100) {
        expect(v[1]).toBeGreaterThan(0.41);
        expect(v[2]).toBeGreaterThan(0.22);
        expect(v[3]).toBeLessThan(0.2);
      }
    }
    expect(held).toBeGreaterThanOrEqual(1100);
    expect(care(11500)[4]).toBeGreaterThan(0.6);
    expect(question(12450)).toEqual(zero);
    expect(question(5700)).toEqual(zero);
    expect(question(11200)[4]).toBeCloseTo(0.86);
  });
  it("does not kick the head or pulse the lids on artificial cuts", () => {
    const question = deliveryTrack("joy.soft", text, take(3160, [[0, 3160]]));
    let prev = question(1000);
    for (let ms = 1010; ms <= 3160; ms += 10) {
      const v = question(ms);
      for (let i = 0; i < 5; i++) expect(Math.abs((prev[i] ?? 0) - (v[i] ?? 0))).toBeLessThan(0.07);
      prev = v;
    }
    expect(prev).toEqual(zero);
  });
  it("allows silent long replies to settle after the reading window", () => {
    const pose = deliveryTrack("joy.clear", text);
    expect(readingMs("短句。")).toBe(1800);
    expect(readingMs(text)).toBeGreaterThan(3000);
    expect(pose(3000)[1]).toBeGreaterThan(0.2);
    expect(pose(readingMs(text))).toEqual(zero);
    expect(readingMs("a".repeat(500))).toBe(13000);
  });
});
