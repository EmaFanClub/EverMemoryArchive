import { describe, it, expect } from "vitest";
import {
  pairScores,
  createPairPerformance,
  createPairLane,
  solvePairPose,
  inspectPairPose,
  projectHorizArms,
  type PairAction,
  type PairFrame,
  type PairObservation,
  type PairPoint,
} from "../src/expression/index.js";

const space = { actorEye: 0.999, partnerEye: 0.515 };
const ok = { tracked: true, allowed: true };
const dist = (a: PairPoint, b: PairPoint) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function joints({ pose: p }: PairFrame) {
  return [
    p.eye,
    p.pelvis,
    ...[p.left, p.right, p.leftLeg, p.rightLeg].flatMap((l) => [l.base, l.joint, l.tip]),
  ];
}
describe("wave one / tall actor and short partner", () => {
  it("exports the selected twelve and six, not inferred capabilities", () => {
    expect(pairScores.map((s) => s.id).join(" ")).toBe(
      "P01 P03 P05 P07 P09 P17 P19 P20 P24 P25 P28 P31 W02 W03 W04 W06 W07 W13",
    );
    expect(() =>
      createPairPerformance("P28", { ...space, intention: { motive: "play" } }),
    ).toThrow();
    expect(() => createPairPerformance("W02", { ...space, partnerEye: NaN })).toThrow();
  });
  for (const s of pairScores) {
    it(s.id + " goes through the whole score with a simulated observer", () => {
      const lane = createPairLane();
      const ticket = lane.start(s.id, space);
      let previous: PairPoint[] | undefined;
      let applied: PairObservation["applied"];
      let peak = 0,
        miss = 0,
        error = 0,
        floor = 9,
        requested = 0,
        final: PairFrame | undefined;
      const phases = new Set();
      for (let i = 0; i < 721; i++) {
        const at = i / 60;
        const f = lane.tick(at, {
          ...ok,
          accepted: ticket,
          neutral: { ticket, at },
          proof: { kind: s.proof, ticket, at, left: true, right: true },
          ...(applied ? { applied } : {}),
        })!;
        phases.add(f.phase);
        const a = inspectPairPose(s.id, space, f.pose);
        if (f.phase === "hold") miss = Math.max(miss, a.miss);
        const points = joints(f);
        floor = Math.min(floor, ...points.map((v) => v[1]));
        const prior = previous;
        if (prior) peak = Math.max(peak, ...points.map((v, k) => dist(v, prior[k]!) * 60));
        previous = points;
        error = Math.max(
          error,
          a.residual,
          Math.abs(dist(f.pose.chest, f.pose.eye) - space.actorEye * 0.211),
        );
        if (f.request) {
          applied = { ticket, at, effect: f.request };
          requested++;
        }
        if (f.phase === "done") {
          final = f;
          break;
        }
      }
      expect(final?.reason).toBe("finished");
      expect(final?.observed).toBe(true);
      expect(requested).toBe(Number(s.proof === "object"));
      expect(final?.applied).toBe(requested === 1);
      expect([...phases]).toEqual([
        "offer",
        "enter",
        "verify",
        ...(requested ? ["commit"] : []),
        "hold",
        "release",
        "reset",
        "done",
      ]);
      expect(peak).toBeLessThan(2.5);
      expect(floor).toBeGreaterThanOrEqual(0);
      expect(error).toBeLessThan(0.006);
      expect(miss).toBeLessThan(0.02);
    });
    it(s.id + " stops and stays locked until a fresh reset", () => {
      const lane = createPairLane(),
        ticket = lane.start(s.id, space);
      const input = { ...ok, accepted: ticket };
      for (let i = 0; i < 8; i++) lane.tick(i / 10, input);
      const stop = lane.tick(0.8, { ...input, stop: true })!;
      expect(stop.phase).toBe("release");
      expect(stop.request).toBeUndefined();
      for (let i = 9; i < 36; i++) lane.tick(i / 10, input);
      expect(lane.tick(3.6, { ...input, neutral: { ticket, at: 0.3 } })?.phase).toBe("reset");
      expect(() => lane.start("P07", space)).toThrow();
      expect(lane.tick(3.65, { ...input, neutral: { ticket, at: 3.65 } })?.phase).toBe("done");
      expect(lane.start("P07", space)).not.toBe(ticket);
    });
  }
  it("never equates a pose echo, one arm or an earlier offer with a hug", () => {
    const a = createPairPerformance("P20", space),
      b = createPairPerformance("P19", space);
    for (let i = 0; i < 13; i++)
      expect(a.tick(i / 10, { ...ok, accepted: b.ticket }).phase).toBe("offer");
    const ticket = a.ticket;
    let f: PairFrame | undefined;
    for (let i = 13; i < 80; i++) {
      const at = i / 10;
      f = a.tick(at, {
        ...ok,
        accepted: ticket,
        proof:
          i % 2
            ? { kind: "pose", ticket, at }
            : { kind: "both-arms", ticket, at, left: true, right: false },
      });
      expect(f.observed).toBe(false);
    }
    expect(f?.reason).toBe("timeout");
  });
  it("distinguishes initiating from receiving; withdrawing, disappearing or losing the lease releases", () => {
    for (const loss of [{ accepted: "wrong" }, { tracked: false }, { allowed: false }]) {
      const x = createPairPerformance("P24", {
        ...space,
        intention: { initiator: "partner", recipient: "actor" },
      });
      const input = { ...ok, accepted: x.ticket };
      x.tick(0, input);
      expect(x.tick(0.16, input).phase).toBe("enter");
      expect(x.tick(0.3, { ...input, ...loss }).phase).toBe("release");
    }
  });
  it("waits for both wrists and stops on loss during the hold", () => {
    const x = createPairPerformance("P20", space);
    const input = { ...ok, accepted: x.ticket };
    let t = 0;
    for (; t < 3; t += 0.05) {
      if (
        x.tick(t, {
          ...input,
          proof: { ticket: x.ticket, at: t, kind: "both-arms", left: true, right: true },
        }).phase === "hold"
      )
        break;
    }
    expect(x.tick(t + 0.05, input).reason).toBe("lost");
  });
  it("does not give an earbud away on silence or on a stale world response", () => {
    const x = createPairPerformance("W07", space);
    let f: PairFrame | undefined,
      requests = 0;
    for (let i = 0; i < 70; i++) {
      f = x.tick(i / 10, {
        ...ok,
        accepted: x.ticket,
        proof: { ticket: x.ticket, at: i / 10, kind: "object" },
        applied: { at: 0, ticket: x.ticket, effect: "give" },
      });
      if (f.request) requests++;
      expect(f.applied).toBe(false);
    }
    expect(requests).toBe(1);
    expect(f?.reason).toBe("timeout");
    expect(f?.pose.phones?.[1][1]).toBeGreaterThan(0.9);
  });
  it("detects unreachable landmarks and returns a bounded pose", () => {
    const far = { ...space, palm: [0, 0.5, 5] as const };
    expect(
      inspectPairPose("P09", far, solvePairPose("P09", far, { reach: 1 })).miss,
    ).toBeGreaterThan(4);
    const take = createPairPerformance("P09", far);
    const blocked = take.tick(0, { ...ok, accepted: take.ticket });
    expect(blocked.reason).toBe("unavailable");
    expect(blocked.progress).toBe(0);
  });
  it("reused take labels cannot reauthorize a new attempt", () => {
    const cfg = { ...space, run: "retry" };
    const first = createPairPerformance("P20", cfg);
    const second = createPairPerformance("P20", cfg);
    expect(first.ticket).not.toBe(second.ticket);
  });
  it("preserves an acknowledged book change on simultaneous stop", () => {
    const take = createPairPerformance("W02", space);
    const ticket = take.ticket;
    let changed = false;
    for (let i = 0; i < 160; i++) {
      const at = i / 30;
      const f = take.tick(at, { ...ok, proof: { ticket, at, kind: "object" } });
      if (!f.request) continue;
      const stopped = take.tick(at + 0.01, {
        ...ok,
        stop: true,
        applied: { ticket, at: at + 0.01, effect: "turn" },
      });
      expect(stopped.phase).toBe("release");
      expect(stopped.applied).toBe(true);
      expect(stopped.request).toBeUndefined();
      changed = true;
      break;
    }
    expect(changed).toBe(true);
  });
  it("uses only two non-contact arm projections, fails closed on clock jumps", () => {
    for (const s of pairScores) {
      const a = createPairPerformance(s.id, space);
      const input = { ...ok, accepted: a.ticket };
      a.tick(0, input);
      a.tick(0.25, input);
      const f = a.tick(0.5, input);
      const p = projectHorizArms(f);
      if (s.id === "P07" || s.id === "P19") expect(p?.ArmToggle).toBe(s.id === "P07" ? 1 : 2);
      else expect(p).toBeNull();
      expect(a.tick(2, input).reason).toBe("clock");
    }
  });
  it("changes physical trajectories, not just gesture labels", () => {
    const samples = new Set<string>();
    const keys: PairAction[] = [
      "P03",
      "P05",
      "P25",
      "W02",
      "W03",
      "W04",
      "W06",
      "W07",
      "W13",
      "P20",
      "P24",
    ];
    for (const id of keys) {
      const p = solvePairPose(id, space, { reach: 0.72 });
      samples.add(JSON.stringify([p.eye, p.right.tip, p.left.tip, p.pelvis]));
    }
    expect(samples.size).toBe(keys.length);
  });
});
