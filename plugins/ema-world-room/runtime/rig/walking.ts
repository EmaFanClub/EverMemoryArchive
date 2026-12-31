import type { Vector3 } from "three";
import type { GroundPoint, MotionSample, Pair } from "../contracts/actor.ts";
import type { ActorPose } from "../contracts/pose.ts";
import type { FootAnchor, GaitMemory, WalkFrame } from "../contracts/motion.ts";

interface WalkingInputs {
  deckFoot(point: Vector3, deck: number): void;
  bodies?: Pair<GaitMemory>;
}
import styleFit from "./style.json" with { type: "json" };
import {
  yaw,
  around,
  clamp,
  mix,
  V,
  PI,
  smooth,
  ease,
  pair,
  leg,
  turn,
  Z,
  pitch,
  slerp,
} from "./math.ts";

export function createWalking({ deckFoot, bodies = [{}, {}] }: WalkingInputs) {
  // A motion descriptor is not a keyframe library. Angles, clearance and timing
  // below are solved on Snow in metres from the current floor and actual travel.

  const walkStyle = styleFit.Walk,
    sitStyle = styleFit.Sit;
  const thighLength = 0.200704,
    shinLength = 0.209984,
    reachLength = thighLength + shinLength;
  const wrapAngle = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  // Runtime is local to this rig. Never key a stride by a disposable view.
  function moveFeet(
    sample: MotionSample,
    base: Vector3,
    beat: number,
    ground: (point: GroundPoint) => number,
    id: number,
  ): WalkFrame {
    const { slot: j, actor: w, owner, now, feetLocked } = sample;
    let g = bodies[j].stride;
    const dt = g ? now - g.t : 0,
      b = yaw(w.yaw),
      walk = walkStyle;
    const dx = g ? base.x - g.x : 0,
      dz = g ? base.z - g.z : 0,
      travel = Math.hypot(dx, dz);
    const flat = (x: number, z: number) => ground({ x, z: -z }) + 0.057;
    function anchor(i: number, idle: boolean): FootAnchor {
      const sign = i ? -1 : 1,
        firm = sign === (j ? 1 : -1);
      const width = idle ? (firm ? 0.04 : 0.054) : Math.max(0.033, walk.ankleRadius * reachLength);
      const q = around(base, b, sign * width, 0, idle ? (firm ? -0.027 : 0.019) : 0);
      deckFoot(q, id);
      q.y = flat(q.x, q.z);
      return { point: q, yaw: w.yaw + sign * (idle ? 0.122 : 0.062) };
    }
    if (
      !g ||
      g.owner !== owner ||
      dt < 0 ||
      dt > 0.19 ||
      feetLocked ||
      g.id !== id ||
      travel > 0.218
    ) {
      g = bodies[j].stride = {
        owner,
        id,
        t: now,
        x: base.x,
        z: base.z,
        feet: [anchor(0, true), anchor(1, true)],
        angle: w.yaw,
        last: j,
        lean: 0,
        flow: 0,
      };
    } else if (dt > 0) {
      const speed = travel / dt,
        go = speed > 0.021,
        spin = wrapAngle(w.yaw - g.angle);
      const cycle = (walk.cycleS * beat) / 0.32;
      const desired = clamp(speed * cycle * 0.5, 0.132, reachLength * walk.halfReach * 1.78);
      const k = 1 - Math.exp(-dt * 9);
      g.flow = mix(g.flow, clamp(speed / (reachLength * walk.speed)), k);
      const rest = g.feet.map((foot, i) => {
        const r = anchor(i, true);
        return r.point.distanceTo(foot.point) + 0.06 * Math.abs(wrapAngle(foot.yaw - r.yaw));
      });
      if (!g.swing && (go || Math.max(...rest) > 0.043)) {
        const lead = go ? (g.last ? 0 : 1) : rest[1] > rest[0] ? 1 : 0,
          from = g.feet[lead];
        const first = !g.stepping;
        g.swing = {
          i: lead,
          start: from.point.clone(),
          angle: from.yaw,
          u: 0,
          length: desired,
          first,
          unit: go,
          loft: 0,
        };
      }
      const a = g.swing;
      if (a) {
        const foot = g.feet[a.i];
        if (a.unit && !go) {
          // Brake from the current airborne pose. Never recalculate the old swing
          // from its original toe-off point when the controller lets go.
          a.unit = false;
          a.u = 0;
          a.start = foot.point.clone();
          a.angle = foot.yaw;
          a.loft = 0;
          a.tip = foot.pitch || 0;
        }
        const progress = travel / (a.length * (a.first ? 0.53 : 1));
        a.u = clamp(a.u + Math.max(dt / (go ? 0.61 : 0.208), progress, Math.abs(spin) / 0.76));
        const sign = a.i ? -1 : 1,
          fp = g.feet[a.i],
          end = anchor(a.i, !go);
        if (go) {
          const forward = (0.47 + (1 - a.u) * (a.first ? 0.53 : 1)) * a.length;
          const dir = V(dx / travel, 0, dz / travel);
          end.point.addScaledVector(dir, forward);
          deckFoot(end.point, id);
          end.point.y = flat(end.point.x, end.point.z);
        }
        const p = clamp(a.u / (2 * (1 - walk.stance)));
        const arc = Math.sin(PI * p);
        const rel = Math.max(0, a.start.distanceTo(end.point));
        const intensity = clamp(rel / (reachLength * walk.halfReach * 3.4));
        const maxRise = reachLength * (1 - Math.cos((walk.swingFlexDeg * PI) / 360));
        const apex = mix(0.016, Math.min(walk.heelLift * reachLength, maxRise), intensity);
        a.loft = mix(a.loft, apex, 1 - Math.exp(-dt * 23));
        // A toe-off precedes the peak. The moving foot can re-plan a landing,
        // but the other foot is never rotated or translated with the root.
        const u = smooth(p);
        const dy = end.point.y - a.start.y;
        const pre = fp.point.clone();
        fp.point.lerpVectors(a.start, end.point, u);
        if (Math.abs(dy) > 0.038)
          fp.point.y = mix(a.start.y, end.point.y, dy > 0 ? ease(0, 0.78, p) : ease(0.22, 1, p));
        fp.point.y += arc ** 1.44 * (a.loft + Math.min(0.053, 0.35 * Math.abs(dy)));
        const stepSpeed = Math.max(1.05, 3.45 * Math.min(speed, 0.935));
        if (fp.point.distanceTo(pre) > dt * stepSpeed)
          fp.point
            .sub(pre)
            .setLength(dt * stepSpeed)
            .add(pre);
        const aim = a.angle + wrapAngle(end.yaw - a.angle) * u;
        fp.yaw += clamp(wrapAngle(aim - fp.yaw), -dt * 6, dt * 6);
        fp.pitch =
          (a.tip || 0) * (1 - u) + arc * (0.038 + intensity * (0.28 + 0.56 * Math.cos(p * PI)));
        const target = sign * -arc;
        g.lean = mix(g.lean, target, 1 - Math.exp(-dt * 21));
        if (a.u >= 1) {
          fp.point.y = flat(fp.point.x, fp.point.z);
          g.last = a.i;
          g.stepping = go;
          g.swing = null;
          fp.pitch = 0;
        }
      } else {
        g.stepping = false;
        g.lean *= Math.exp(-dt * 9);
      }
      Object.assign(g, { x: base.x, z: base.z, t: now, angle: w.yaw });
    }
    const feet = pair((sign, i) => {
      const foot = g.feet[i],
        q = yaw(foot.yaw);
      const target = leg(q, sign, foot.point.clone(), foot.pitch || 0, V(sign * 0.029, 0, 1));
      // Roll the rear foot about the toe before it swings. Without the pivot,
      // a leg that has reached full extension drags the hip down every step.
      const rear = base.clone().sub(foot.point).dot(turn(Z, b));
      const height = foot.point.y - flat(foot.point.x, foot.point.z);
      const roll = 0.49 * ease(0.123, 0.224, rear) * (1 - ease(0.001, 0.056, height));
      if (roll > 0) {
        const toe = V(0, -0.052, 0.063);
        target.p.add(turn(toe.clone().sub(turn(toe, pitch(roll))), q));
        target.r.multiply(pitch(roll));
      }
      target.pole = turn(V(sign * 0.022, 0, 1), slerp(b, q, 0.22));
      return target;
    });
    const fwd = turn(Z, b);
    const diff = feet[1].p.clone().sub(feet[0].p).dot(fwd);
    const swing = clamp(diff / (2 * reachLength * walk.halfReach), -1, 1);
    return { feet, swing, lean: g.lean, run: g.flow };
  }
  function balance(f: ActorPose, { slot: j, now }: MotionSample, walk: WalkFrame): ActorPose {
    const style = walkStyle;
    const flex = (style.supportFlexDeg * PI) / 180;
    const length = Math.sqrt(
      thighLength ** 2 + shinLength ** 2 + 2 * thighLength * shinLength * Math.cos(flex),
    );
    // Each supporting ankle gives a separate upper bound for the pelvis.
    // Move the hip, never shorten the leg by sliding a planted foot.
    let y = Infinity;
    f.feet = walk.feet;
    for (let i = 0; i < 2; i++) {
      const p = f.feet[i].p,
        h = turn(V(i ? -0.038188 : 0.038188, -0.026725, 0), f.q);
      const d2 = (p.x - f.hip.x - h.x) ** 2 + (p.z - f.hip.z - h.z) ** 2;
      y = Math.min(y, p.y - h.y + Math.sqrt(Math.max(0.098, length * length - d2)));
    }
    const g = bodies[j].stride;
    // Smooth only upward recovery: never lift off a support contact.
    if (!g) throw Error("Balance requires a current gait sample");
    if (g.yAt != null && g.yCap != null && now > g.yAt && now - g.yAt < 0.13)
      y = Math.min(y, g.yCap + 0.31 * (now - g.yAt));
    g.yAt = now;
    g.yCap = y;
    const drop = Math.min(0.02 + style.rise * reachLength, Math.max(0, f.hip.y - y));
    f.hip.y -= drop;
    for (const hand of f.arms) hand.p.y -= drop;
    return f;
  }
  return { moveFeet, walkStyle, reachLength, balance, sitStyle, thighLength, shinLength };
}
