import type { PairFrame } from "./pair.js";

/** Arm projections only. Does not send packets, claim a hand pose, or unlock contact.
 * Other actions have NO fallback on this avatar. Sink must bind an identified rig,
 * require zero starting values, and re-send neutral on disconnect or abort. */
export type HorizArms = { ArmToggle: 0 | 1 | 2; ArmBlendH: number; ArmBlendV: number };
export function projectHorizArms(frame: PairFrame): HorizArms | null {
  const single = frame.id === "P07";
  if (!single && frame.id !== "P19") return null;
  const zero: HorizArms = { ArmToggle: 0, ArmBlendH: 0, ArmBlendV: 0 };
  if (
    frame.phase === "offer" ||
    frame.phase === "reset" ||
    frame.phase === "done" ||
    frame.progress <= 0 ||
    frame.release >= 1
  )
    return zero;
  const ease = (t: number) => t * t * (3 - 2 * t);
  const ramp =
    ease(Math.min(1, frame.progress * 1.47)) * (1 - ease(Math.min(1, frame.release * 1.16)));
  if (!Number.isFinite(ramp) || ramp <= 0) return zero;
  return {
    ArmToggle: single ? 1 : 2,
    ArmBlendH: (single ? 0 : 0.34) * ramp,
    ArmBlendV: (single ? -0.2 : -0.17) * ramp,
  };
}
