import { describe, it, expect, vi } from "vitest";
import {
  conveneReading,
  type ReadingAgents,
  type InterestView,
} from "../src/activities/reading-council.js";

const frame = {
  fresh: [
    { slot: 0, draw: false },
    { slot: 1, draw: true },
    { slot: 2, draw: true },
  ],
  trail: [
    { slot: 3, link: "revisit" as const },
    { slot: 4, link: "byline" as const },
  ],
  wander: true,
};
describe("two advisory agents, one actor's offer", () => {
  it("keeps one independent choice and a verified thread, never an instruction", async () => {
    const plan = await conveneReading(frame);
    expect(plan).toEqual({
      slots: [1, 4],
      trailSlot: 4,
      status: { interest: "accepted", continuity: "accepted" },
    });
    expect(await conveneReading({ ...frame, trail: [] })).toMatchObject({ slots: [1, 0] });
    expect(await conveneReading({ ...frame, trail: [], wander: false })).toMatchObject({
      slots: [1, 2],
    });
    expect(await conveneReading({ ...frame, trail: [{ slot: 1, link: "section" }] })).toMatchObject(
      { slots: [1, 0], trailSlot: 1 },
    );
    expect(await conveneReading({ ...frame, fresh: [] })).toMatchObject({ slots: [4] });
  });
  it("sends immutable minimal projections; resolves by role, never by arrival order", async () => {
    const noisy = {
      ...frame,
      privateMemo: "not for workers",
      fresh: frame.fresh.map((x) => ({ ...x, title: "hidden" })),
    };
    for (const slow of ["interest", "continuity"]) {
      const order: string[] = [];
      const pause = async (role: string) => {
        if (slow === role) await new Promise((r) => setTimeout(r, 4));
        order.push(role);
      };
      const plan = await conveneReading(noisy, {
        interest: async (view) => {
          expect(Object.keys(view).sort()).toEqual(["choices", "round", "wander"]);
          expect(
            Object.isFrozen(view) &&
              Object.isFrozen(view.choices) &&
              Object.isFrozen(view.choices[0]),
          ).toBe(true);
          expect(view.choices).toEqual(frame.fresh);
          await pause("interest");
          return { round: view.round, slots: [0, 1] };
        },
        continuity: async (view) => {
          expect(Object.keys(view).sort()).toEqual(["choices", "round"]);
          expect(view.choices).toEqual(frame.trail);
          await pause("continuity");
          return { round: view.round, slots: [3] };
        },
      });
      expect(order[1]).toBe(slow);
      expect(plan.slots).toEqual([0, 3]);
    }
  });
  it("rejects other rounds, other roles, duplicate, out-of-set and free-form answers", async () => {
    let prior = "";
    await conveneReading(frame, {
      interest: (v) => {
        prior = v.round;
        return { round: v.round, slots: [1] };
      },
    });
    for (const bad of [
      () => ({ round: prior, slots: [1] }),
      (v: InterestView) => ({ round: v.round, slots: [1], send: "text" }),
      (v: InterestView) => ({ round: v.round, slots: [1, 1] }),
      (v: InterestView) => ({ round: v.round, slots: [4] }),
      (v: InterestView) => ({ round: v.round, slots: ["0"] }),
      (v: InterestView) => ({ round: v.round, slots: [0, 1, 2] }),
      () => null,
    ]) {
      const result = await conveneReading(frame, { interest: bad });
      expect(result).toMatchObject({ slots: [4], status: { interest: "invalid" } });
    }
    const result = await conveneReading(frame, {
      continuity: (v) => ({ round: v.round, slots: [0] }),
    });
    expect(result).toMatchObject({ slots: [1, 0], status: { continuity: "invalid" } });
  });
  it("allows silence, isolates failure, ends a stalled round and ignores late advice", async () => {
    const agents: ReadingAgents = {
      interest: () => {
        throw Error("offline");
      },
      continuity: (v) => ({ round: v.round, slots: [] }),
    };
    expect(await conveneReading(frame, agents)).toMatchObject({
      slots: [],
      status: { interest: "failed", continuity: "abstained" },
    });
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      let aborted = false;
      const active = conveneReading(
        frame,
        {
          continuity: (v, signal) =>
            new Promise((resolve) => {
              finish = () => resolve({ round: v.round, slots: [4] });
              signal.addEventListener("abort", () => (aborted = true));
            }),
        },
        20,
      );
      await vi.advanceTimersByTimeAsync(21);
      const plan = await active;
      expect(aborted).toBe(true);
      expect(plan).toMatchObject({ slots: [1, 0], status: { continuity: "timeout" } });
      finish();
      await Promise.resolve();
      expect(plan.slots).toEqual([1, 0]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not ask a specialist without evidence or accept a mismatched role", async () => {
    const call = vi.fn();
    expect(
      (
        await conveneReading(
          { fresh: [], trail: [], wander: true },
          { interest: call, continuity: call },
        )
      ).slots,
    ).toEqual([]);
    expect(call).not.toHaveBeenCalled();
    let other = "";
    const shared = {
      fresh: [{ slot: 0, draw: true }],
      trail: [{ slot: 0, link: "revisit" as const }],
      wander: false,
    };
    const result = await conveneReading(shared, {
      interest: (v) => {
        other = v.round;
        return { round: v.round, slots: [0] };
      },
      continuity: async () => {
        await Promise.resolve();
        return { round: other, slots: [0] };
      },
    });
    expect(result.status.continuity).toBe("invalid");
    expect(result.trailSlot).toBeUndefined();
  });
});
