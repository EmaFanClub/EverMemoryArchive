import { describe, expect, it } from "vitest";
import {
  advanceContact,
  contactFrame,
  fitPinch,
  placePath,
  sampleLeaf,
  sampleTransfer,
  startContact,
  takePath,
  turnPath,
  type FingerPad,
} from "../src/expression/index.js";

describe("contact runtime without a world or skeleton", () => {
  const path = { seconds: 2, lift: 0.25, land: 0.75 };
  it.each([path, takePath, placePath, turnPath])(
    "persists a hold, unwinds before support and settles after it ($land)",
    (p) => {
      const mid = advanceContact(p, startContact(), 0.5 * p.seconds);
      const frozen = advanceContact(p, mid, 1000, "hold");
      expect(frozen.progress).toBe(0.5);
      expect(contactFrame(p, mid.progress).support).toBe("carrier");
      expect(advanceContact(p, JSON.parse(JSON.stringify(frozen)), 1000)).toEqual(frozen);
      const back = advanceContact(p, frozen, p.seconds / 4, "cancel");
      expect(back).toEqual({ state: "returning", progress: 0.25 });
      const returned = advanceContact(p, back, 10, "continue");
      expect(returned).toEqual({ state: "returned", progress: 0 });
      expect(advanceContact(p, returned, 10, "continue")).toBe(returned);
      const landed = advanceContact(p, frozen, 0.45 * p.seconds, "continue");
      expect(contactFrame(p, landed.progress).support).toBe("destination");
      const done = advanceContact(p, landed, 1, "cancel");
      expect(done).toEqual({ state: "arrived", progress: 1 });
      expect(advanceContact(p, done, 3, "cancel")).toBe(done);
    },
  );
  it("samples both directions with the same supports, independent of frame rate", () => {
    for (const fps of [15, 24, 60, 90]) {
      let run = startContact();
      for (let i = 0; i < fps; i++) {
        run = advanceContact(path, run, 1 / fps);
        const t = run.progress;
        const pickup = sampleTransfer(t, true),
          put = sampleTransfer(1 - t, false);
        expect(pickup).toEqual(put);
        expect(sampleLeaf(t).fold + sampleLeaf(1 - t).fold).toBeCloseTo(1, 10);
      }
      expect(run.progress).toBeCloseTo(0.5, 10);
    }
    expect(sampleTransfer(0, true)).toMatchObject({ withdraw: 1, tip: 0 });
    expect(sampleTransfer(0.22, true)).toMatchObject({ withdraw: 0, guide: 1, slide: 1 });
    expect(sampleTransfer(0.41, true)).toMatchObject({ withdraw: 0, guide: 0, slide: 0 });
    expect(sampleLeaf(0.5)).toMatchObject({ clearance: 0, follow: 1 });
    expect(advanceContact(path, startContact(), NaN)).toEqual(startContact());
    expect(() => contactFrame({ ...path, land: 0.24 }, 0.5)).toThrow();
  });

  const finger = (length: number, height: number): FingerPad => ({
    pivot: { inward: 0, height },
    points: [{ inward: length, height, weight: 1 }],
  });
  it.each([0.04, 0.065, 0.091])(
    "solves the two opposing faces from measured pads at scale %f",
    (length) => {
      const index = finger(length, -0.006),
        thumb = finger(0.81 * length, 0.012);
      for (const thickness of [0.0003, 0.008, 0.012]) {
        const fit = fitPinch(thumb, index, thickness)!;
        expect(fit.kind).toBe("pinch");
        const back = fit.height - 0.006 + length * Math.sin(fit.index);
        const front = fit.height + 0.012 + 0.81 * length * Math.sin(fit.thumb);
        expect(back).toBeCloseTo(-0.00024, 6);
        expect(front - thickness).toBeCloseTo(0.00028, 5);
      }
      const flat = fitPinch(thumb, index, 0.02, true)!;
      expect(flat.kind).toBe("rim");
      const support = fitPinch(thumb, index, 0.02, true, { rise: 0.01, overhang: 0.002 })!;
      expect(support.offset - flat.offset).toBeCloseTo(0.002, 6);
      expect(fitPinch(thumb, index, 1)).toBeNull();
      expect(fitPinch({ ...thumb, points: [] }, index, 0.001)).toBeNull();
      expect(fitPinch(finger(NaN, 0.02), index, 0.001)).toBeNull();
    },
  );
});
