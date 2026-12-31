import { createPairLane, inspectPairPose, type PairFrame, type PairObservation } from "./pair.js";
import { solvePairPose, type PairSpace } from "./pair-body.js";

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

/** Standing eye heights in metres, not a head's pixel Y or the current crouched pose.
 * Scope must change with either avatar, the pair, or the room. No saved user defaults. */
export type HorizHeights = Pick<PairSpace, "actorEye" | "partnerEye"> & {
  at: number;
  scope: string;
};
const dimensions = ["actorEye", "partnerEye"] as const;
const valid = (v: Pick<PairSpace, "actorEye" | "partnerEye">) =>
  dimensions.every((k) => Number.isFinite(v[k]) && v[k] > 0);
const fresh = (now: number, s?: HorizHeights): s is HorizHeights =>
  !!s && !!s.scope && valid(s) && Number.isFinite(now) && s.at <= now && now - s.at <= 0.25;
const sameSize = (base: HorizHeights, s: HorizHeights) =>
  base.scope === s.scope && dimensions.every((k) => Math.abs(s[k] - base[k]) <= base[k] * 0.035);

/** Pick a reachable pose at these actual landmarks. Prefer standing when vertical
 * wrist/shoulder mismatch is close. Never assert alignment or bilateral contact. */
export function fitHorizHug(rig: PairSpace): "P20" | "P24" | null {
  if (!valid(rig)) return null;
  let result: "P20" | "P24" | null = null,
    cost = Infinity;
  for (const id of ["P20", "P24"] as const) {
    const pose = solvePairPose(id, rig, { reach: 1 });
    const { miss, residual } = inspectPairPose(id, rig, pose);
    if (!(miss <= 0.02 && residual <= 0.006)) continue;
    const drop =
      Math.max(...[pose.left, pose.right].map((arm) => Math.abs(arm.tip[1] - arm.base[1]))) /
      rig.actorEye;
    // Relative to arm length: reject a reach so steep it cannot wrap around the torso.
    if (drop > 0.215) continue;
    const penalty = drop + (id === "P24" ? 0.025 : 0);
    if (penalty < cost) {
      result = id;
      cost = penalty;
    }
  }
  return result;
}

/** One actor. This guards the planner; it does NOT enable a new OSC output.
 * The caller provides fresh scale readings independent of actual contact sensors.
 * Losing scale invalidates this attempt. Release on the original trajectory,
 * wait for neutral, then require fresh samples, a new ticket and a new response. */
export function createHorizHugLane() {
  const lane = createPairLane();
  let base: HorizHeights | undefined;
  let lastAt = -Infinity,
    invalidated = false;
  return {
    start(
      now: number,
      history: readonly HorizHeights[],
      anchors: Pick<PairSpace, "partner" | "back"> = {},
    ) {
      if (base) throw new Error("actor awaiting reset");
      // A window in seconds, not "last three frames": 3 frames at 60 Hz span only 33 ms.
      const samples = history.filter((s) => s.at > lastAt && s.at >= now - 0.25);
      const latest = samples.at(-1);
      if (
        samples.length < 3 ||
        !fresh(now, latest) ||
        latest !== history.at(-1) ||
        !samples.every((s, i) => fresh(now, s) && (i === 0 || samples[i - 1]!.at < s.at)) ||
        latest.at - samples[0]!.at < 0.08
      )
        return null;
      const median = (k: (typeof dimensions)[number]) =>
        samples.map((s) => s[k]).sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;
      const locked = { ...latest, actorEye: median("actorEye"), partnerEye: median("partnerEye") };
      if (!samples.every((s) => sameSize(locked, s))) return null;
      const rig = {
        partner: anchors.partner,
        back: anchors.back,
        actorEye: locked.actorEye,
        partnerEye: locked.partnerEye,
      };
      const id = fitHorizHug(rig);
      if (!id) return null;
      const ticket = lane.start(id, rig);
      lastAt = latest.at;
      base = locked;
      invalidated = false;
      return { ticket, id };
    },
    tick(now: number, input: PairObservation & { heights?: HorizHeights }) {
      if (!base) return undefined;
      const s = input.heights;
      const ok = fresh(now, s) && s.at >= lastAt && sameSize(base, s);
      if (ok) lastAt = s.at;
      else invalidated = true;
      const frame = lane.tick(now, { ...input, allowed: input.allowed && !invalidated })!;
      if (frame.phase === "done") {
        base = undefined;
        lastAt = Math.max(lastAt, now);
      }
      return { ...frame, heightInvalidated: invalidated };
    },
  };
}
