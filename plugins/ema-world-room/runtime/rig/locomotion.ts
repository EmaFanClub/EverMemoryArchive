import type { Quaternion } from "three";
import type { ActorSample, GroundPoint, MotionSample, Slot } from "../contracts/actor.ts";
import type { ActorPose } from "../contracts/pose.ts";
import type { WorldFrame, MotionConfig } from "../contracts/world.ts";
import type { createWalking } from "./walking.ts";

type LocomotionInputs = Pick<
  ReturnType<typeof createWalking>,
  "moveFeet" | "balance" | "walkStyle" | "reachLength"
> & {
  crossingHeight(actor: ActorSample, normal: number): number;
  mantle(pose: ActorPose, actor: ActorSample, slot: Slot, hasBook: boolean): ActorPose;
  settleStanding(
    pose: ActorPose,
    actor: ActorSample,
    slot: Slot,
    facing: Quaternion,
    run: number,
    time: number,
    scene: WorldFrame,
  ): void;
};
import { hdHeight, deckAt } from "../scene/floor.mjs";
import { yaw, V, around, bank, pitch, pair, arm, slerp, clamp, ease, rot } from "./math.ts";

export function createLocomotion({
  crossingHeight,
  mantle,
  moveFeet,
  balance,
  walkStyle,
  reachLength,
  settleStanding,
}: LocomotionInputs) {
  return function locomotion(s: WorldFrame, c: MotionConfig, sample: MotionSample): ActorPose {
    const j = sample.slot,
      target = j ? s.p : s.a,
      t = s.now;
    const { actor: w, seated } = sample;
    const partner = j === 1;
    const speed = Math.min(1.24, w.speed),
      x = w.x,
      z = -w.z,
      a = w.yaw;
    // Sitting on top of the mattress must not drop the walking base to floor level.
    const id = seated && s.places?.roles[j].site !== "bed" ? -1 : deckAt(w.x, w.z);
    const support = (q: GroundPoint) => hdHeight(q.x, q.z, id);
    const y = crossingHeight(w, support(w));
    const b = yaw(a),
      base = V(x, y, z);
    const stride = moveFeet(sample, base, c.beat, w.lift ? () => y : support, id);
    const { swing, feet } = stride,
      run = stride.run;
    const sway = stride.lean * 0.5 * walkStyle.sway * reachLength;
    const hip = around(base, b, sway, 0.491 + 0.004 * run, 0.003 * run);
    const q = yaw(a + 0.076 * swing).multiply(bank(0.035 * stride.lean));
    const spine = yaw(a - 0.116 * swing)
      .multiply(pitch(0.022 + 0.058 * run))
      .multiply(bank(-0.032 * stride.lean));
    const head = yaw(a - 0.016 * swing).multiply(pitch(0.022 + 0.012 * run));
    const arms = pair((sign) => {
      const fore =
        sign * reachLength * walkStyle.wristTravel * 0.5 * swing * -walkStyle.wristLegCorr;
      const dy = Math.sqrt(Math.max(0.025, 0.243 ** 2 - 0.081 ** 2 - fore ** 2));
      const hand = around(hip, b, sign * (0.123 + 0.006 * run), 0.196 - dy, 0.032 + fore);
      return arm(
        b,
        sign,
        hand,
        -sign * 0.088,
        -0.88,
        0.181 + fore * 3.8,
        V(sign * 0.33, -0.42, -1),
        V(sign, 0.12, -0.07),
        0.52,
      );
    });
    const f = {
      hip,
      q,
      spine,
      head,
      feet,
      arms,
      tail: spine,
      dress: slerp(q, spine, 0.47),
      motion: swing,
      smile: 0.085,
      eye: 0,
    };

    const want = Math.atan2(target.x - x, w.z - target.z),
      err = Math.atan2(Math.sin(want - a), Math.cos(want - a));
    const receive =
      (1 - 0.92 * run) *
      (partner ? 1 : clamp(1 - speed) * 0.5) *
      (s.reading ? ease(-0.47, 0.38, Math.cos(err)) * clamp(1 - 1.93 * speed) : 1);
    f.head.multiply(
      rot(
        0.031 * Math.sin(t * 2.21) + (partner ? 0.028 : 0),
        clamp(err, -0.78, 0.78) * receive,
        0.032 * Math.sin(t * 1.4 + (partner ? 2 : 0)),
      ),
    );
    f.eye = -clamp(err, -0.52, 0.52) * receive;
    f.spine.multiply(pitch(0.018 * Math.sin(t * 2.7)));
    f.hip.y += 0.0026 * Math.sin(t * 2.5);
    f.motion += 0.22 * Math.sin(t * 1.73);
    settleStanding(f, w, j, b, run, t, s);
    return mantle(balance(f, sample, stride), w, j, !!s.activities?.actors[j]?.book);
  };
}
