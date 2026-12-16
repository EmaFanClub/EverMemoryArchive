import { describe, it, expect } from "vitest";
import {
  createHorizHugLane,
  fitHorizHug,
  projectHorizArms,
  type HorizHeights,
} from "../src/expression/index.js";

const sample = (at: number, partnerEye = 0.78, actorEye = 0.99892): HorizHeights => ({
  scope: "one-pair",
  at,
  actorEye,
  partnerEye,
});
const readings = (t = 0, partner = 0.78, actor = 0.99892) =>
  [-0.21, -0.11, 0].map((dt) => sample(t + dt, partner, actor));
const accept = (at: number, ticket: string, heights?: HorizHeights) => ({
  tracked: true,
  allowed: true,
  heights,
  accepted: ticket,
  proof: { ticket, at, kind: "both-arms" as const, left: true, right: true },
});
describe("Horiz × Snow: measured reach is not contact", () => {
  it("uses both current dimensions, not the avatar's name", () => {
    expect(fitHorizHug(sample(0, 0.515))).toBe("P24");
    expect(fitHorizHug(sample(0, 0.78))).toBe("P20");
    expect(fitHorizHug(sample(0, 0.78, 1.48))).toBe("P24");
    expect(fitHorizHug({ ...sample(0), partner: [3, 0, 8] })).toBeNull();
    expect(fitHorizHug(sample(0, 1.7))).toBeNull();
    for (const n of [NaN, Infinity, -1, 0]) {
      expect(fitHorizHug(sample(0, n))).toBeNull();
      expect(fitHorizHug(sample(0, 0.78, n))).toBeNull();
    }
  });
  it("uses time, not a fixed number of frames, to stabilise the measurement", () => {
    for (const fps of [10, 24, 30, 60, 90, 120]) {
      const readings = Array.from({ length: fps + 1 }, (_, i) => sample(i / fps));
      expect(createHorizHugLane().start(1, readings)?.id).toBe("P20");
      readings[readings.length - 2]!.partnerEye = 0.515;
      expect(createHorizHugLane().start(1, readings)).toBeNull();
    }
  });
  it("waits for a short stable window in the same scope", () => {
    const lane = createHorizHugLane();
    const h = readings();
    for (const a of [
      [],
      h.slice(1),
      readings(-0.4),
      readings(0.02),
      [sample(0), sample(0), sample(0)],
      [sample(-0.1, 0.515), sample(-0.05), sample(0)],
      [sample(-0.1), sample(-0.05), { ...sample(0), scope: "elsewhere" }],
    ]) {
      expect(lane.start(0, a)).toBeNull();
    }
    expect(lane.start(0, h, { partner: [0, 0, 1.2] })).toBeNull();
    expect(lane.start(0, h)?.id).toBe("P20");
  });
  it("keeps a stable grip under jitter, releases on resize and requires new acceptance", () => {
    const lane = createHorizHugLane();
    const { ticket } = lane.start(0, readings())!;
    let before;
    for (let j = 0; j < 180; j++) {
      const t = j / 60;
      const f = lane.tick(t, accept(t, ticket, sample(t, 0.78 + 0.006 * Math.sin(t * 21))))!;
      expect(projectHorizArms(f)).toBeNull();
      if (j === 179) before = f;
    }
    expect(before?.phase).toBe("hold");
    const release = lane.tick(3, accept(3, ticket, sample(3, 0.515)))!;
    expect(release.heightInvalidated).toBe(true);
    expect(release.phase).toBe("release");
    expect(release.pose.left.tip).toEqual(before?.pose.left.tip);
    expect(() => lane.start(3, readings(3, 0.515))).toThrow("awaiting reset");
    let last;
    for (let j = 181; j <= 300; j++) {
      const t = j / 60;
      last = lane.tick(t, accept(t, ticket, sample(t, 0.515)));
    }
    expect(last?.phase).toBe("reset");
    const done = lane.tick(5.1, {
      ...accept(5.1, ticket, sample(5.1, 0.515)),
      neutral: { ticket, at: 5.1 },
    });
    expect(done?.phase).toBe("done");
    expect(done?.reason).not.toBe("finished");
    expect(lane.start(5.1, readings(5.1, 0.515))).toBeNull();
    const next = lane.start(5.5, readings(5.5, 0.515))!;
    expect(next.id).toBe("P24");
    expect(next.ticket).not.toBe(ticket);
    for (let j = 0; j < 61; j++) {
      const t = 5.5 + j / 60;
      expect(lane.tick(t, accept(t, ticket, sample(t, 0.515)))?.phase).toBe("offer");
    }
  });
  it("does not turn absence, a stale sample, a switched pair or actor rescaling into a hold", () => {
    for (const s of [
      undefined,
      sample(-0.2),
      sample(0.6),
      sample(0.5, 0.78, 0.62),
      { ...sample(0.5), scope: "other" },
    ]) {
      const lane = createHorizHugLane(),
        { ticket } = lane.start(0, readings())!;
      lane.tick(0, accept(0, ticket, sample(0)));
      lane.tick(0.3, accept(0.3, ticket, sample(0.3)));
      expect(lane.tick(0.5, accept(0.5, ticket, s))?.phase).toBe("release");
    }
  });
  it("never treats accurate height or one arm as a bilateral response", () => {
    const lane = createHorizHugLane(),
      { ticket } = lane.start(0, readings())!;
    for (let j = 0; j <= 240; j++) {
      const t = j / 60,
        input = accept(t, ticket, sample(t));
      input.proof.right = false;
      const f = lane.tick(t, input)!;
      expect(f.observed).toBe(false);
      if (j === 240) expect(f.reason).toBe("timeout");
    }
  });
});
