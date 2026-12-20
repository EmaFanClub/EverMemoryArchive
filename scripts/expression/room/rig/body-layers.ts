import type { GroundPoint, Slot } from "../contracts/actor.ts";
import type { ActorPose, BodyPoses } from "../contracts/pose.ts";
import type { WorldFrame, Embrace } from "../contracts/world.ts";
import { hdHeight as floorYAt } from "../scene/floor.mjs";
import {
  yaw,
  V,
  around,
  bank,
  pitch,
  pair,
  arm,
  slerp,
  clamp,
  ease,
  rot,
  blend,
  PI,
  mix,
  turn,
  norm,
  leg,
} from "./math.ts";
import { sitting, dismount } from "./desk.mjs";

export function deskLayer(s: WorldFrame, poses: BodyPoses): number {
  let self = poses[1],
    swivel = 0;
  const t = s.now;
  const dt = t - s.since;
  if (s.mode === "game" || s.mode === "wait" || s.mode === "notice") {
    const n = s.mode === "game" ? 0 : s.mode === "wait" ? 1 : ease(0, 0.52, dt);
    self = blend(sitting(7.45 + 2.02 * Math.sin(t * 1.79)), sitting(12.12), n);
    self.head.multiply(
      rot(0.018 * Math.sin(t * 3), -0.025 * Math.cos(t * 2), 0.032 * Math.sin(t * 2)),
    );
    self.voice = 0;
    self.smile = 0.09 + n * (0.19 + 0.37 * (1 - ease(0.52, 1.09, dt)));
  } else if (s.mode === "rise" || s.mode === "sit") {
    const seat = s.mode === "rise" ? 26.64 + dt : 30.36 - dt;
    const v = clamp(seat, 26.64, 30.36);
    let moving: ActorPose = v < 28.93 ? sitting(v) : dismount(v);
    if (v < 27.3) moving = blend<ActorPose>(sitting(12.12), moving, ease(26.64, 27.3, v));
    const w = ease(30.13, 30.36, v);
    self = blend(moving, self, w);
    swivel = -1.46 * ease(28.01, 29.09, v);
  } else swivel = -1.46;

  poses[1] = self;
  return swivel;
}

export function cueLayer(s: WorldFrame, self: ActorPose): void {
  const t = s.now;
  if (!["rise", "sit", "game"].includes(s.mode)) {
    const h = t - s.cued,
      v = ease(0, 0.31, h) * (1 - ease(1.41, 1.87, h)),
      b = yaw(s.a.yaw);
    let free = s.mode !== "notice" && s.mode !== "wait" && s.a.speed < 0.32;
    self.smile = Math.max(
      self.smile || 0,
      0.17 + 0.022 * Math.sin(t * 2) + v * (s.cue === "smile" ? 0.72 : 0.21),
    );
    if (s.cue === "nod") self.head.multiply(pitch(v * 0.218 * Math.sin(h * 7)));
    if (s.cue === "listen" || s.thinking) self.head.multiply(bank(0.128 * (s.thinking ? 1 : v)));
    if (s.cue === "lookWindow") self.head.multiply(yaw(v * clamp(PI / 2 - s.a.yaw, -0.81, 0.81)));
    if (free && v > 0 && ["wave", "offer", "inviteHug"].includes(s.cue)) {
      self.arms = pair((side, i) => {
        if (s.cue === "wave" && i) return self.arms[i];
        const waving = s.cue === "wave",
          open = s.cue === "inviteHug";
        const aim = around(
          self.hip,
          b,
          side * (waving ? 0.148 + 0.037 * Math.sin(h * 10) : open ? 0.195 : 0.12),
          waving ? 0.296 : open ? 0.151 : 0.102,
          waving ? 0.137 : 0.175,
        );
        const hand = arm(
          b,
          side,
          aim,
          waving ? 0.4 * Math.cos(h * 10) : 0.1,
          waving ? 1 : 0.4,
          waving ? 0.12 : 1,
          V(side * 0.65, -0.9, -0.2),
          waving ? V(0, 0, -1) : V(side, -0.9, 0),
          0.16,
        );
        return blend(self.arms[i], hand, v);
      });
    }
  }
}

export function standingEmbrace(s: WorldFrame, [me, self]: BodyPoses, close: Embrace): void {
  const t = s.now,
    floorY = (w: GroundPoint) => floorYAt(w.x, w.z);
  if (close) {
    const h = close;
    // Snow x Snow, asymmetric inner/outer arm lanes in the pair frame.
    // The lower arms respond after the higher pair has cleared the shoulders.
    function cuddle(f: ActorPose, j: Slot) {
      const basis = yaw(h.dir + (j ? PI : 0)),
        k = j ? h.upper : h.lower,
        r = j ? h.wrap : h.response;
      // Repeat: ease head and upper arms between squeezes. Keep the
      // receiving arms in the lower lane; both feet stay planted.
      const relax = h.relax || 0;
      const lean = h.lean,
        breath = Math.sin(t * 2.14 + 0.35 * j);
      // End the stride in the calibrated pair frame before crossing arms.
      const plant = ease(0.52, 0.86, h.progress);
      const w = j ? s.a : s.p;
      f.hip.lerp(V(w.x, 0.491 + floorY(w) + 0.0026 * Math.sin(2.5 * t), -w.z), plant);
      f.q = slerp(f.q, basis, plant);
      f.spine = slerp(
        f.spine,
        basis.clone().multiply(rot(0.079 + 0.009 * breath, 0.025, -0.066)),
        lean,
      );
      f.head = slerp(
        f.head,
        basis
          .clone()
          .multiply(
            rot((j ? 0.081 : 0.04) + 0.009 * breath - 0.061 * relax, 0.125, j ? -0.25 : 0.189),
          ),
        lean,
      );
      f.hip.y += 0.0024 * breath * lean;
      f.smile = mix(f.smile ?? 0, j ? 0.83 : 0.63, k);
      f.sleep = lean * (j ? 0.94 : 0.72) * (1 - 0.39 * relax);
      f.eye = (f.eye ?? 0) * (1 - k);
      f.arms = pair((side, i) => {
        const stretch = side * (j ? 0.189 : 0.174) - 0.061 * h.progress;
        const open = V(stretch, j ? 0.196 : 0.079, 0.145 + 0.055 * h.progress);
        const wrap = V(
          side < 0 ? (j ? -0.115 : -0.138) : j ? -0.005 : -0.014,
          (j ? (side < 0 ? 0.179 : 0.168) : side < 0 ? 0.106 : 0.097) +
            0.005 * side +
            0.0014 * breath,
          j ? (side < 0 ? 0.199 : 0.198) : side < 0 ? 0.209 : 0.194,
        );
        if (j) {
          wrap.x += side * 0.013 * relax;
          wrap.y += 0.006 * relax;
        }
        const target = f.hip.clone().add(turn(norm(open, wrap, r), basis));
        const dir = norm(
          V(side * 0.09, j ? 0.085 : 0.19, 1),
          V(-side, j ? -0.075 : 0.12, side < 0 ? (j ? 0.48 : 0.44) : 0.44),
          r,
        );
        const palm = norm(V(-side, 0.07, 0.025), V(-side * 0.32, 0.06, -1), r);
        const goal = arm(
          basis,
          side,
          target,
          dir.x,
          dir.y,
          dir.z,
          V(side * (j ? 1.25 : 0.76), j ? 0.39 - 0.64 * r : -1.27, -0.38),
          palm,
          0.19,
        );
        const hold = ease(0, 1, h.armLevel ?? 1);
        const result = blend(f.arms[i], goal, k * hold);
        if (hold > 0 && hold < 1)
          result.p.add(
            turn(V(side * 0.132, 0.02, 0.048).multiplyScalar(Math.sin(PI * hold) * k), basis),
          );
        return result;
      });
    }
    cuddle(me, 0);
    cuddle(self, 1);
    const slow = ease(0.73, 0.95, h.progress);
    const body = yaw(h.dir + PI);
    for (let i = 0; i < 2; i++) {
      const sign = i ? -1 : 1,
        foot = around(
          V(s.a.x, floorY(s.a), -s.a.z),
          body,
          sign * 0.047,
          0.061,
          i ? -0.019 : -0.044,
        );
      self.feet[i] = blend(self.feet[i], leg(body, sign, foot), slow);
    }
  }
}

export function fixtureLayer(s: WorldFrame, self: ActorPose): void {
  // Short, local gestures at a fixture, never a second service action.
  const work = s.residentWork;
  if (
    work &&
    [
      "clear",
      "climate",
      "climate_off",
      "lamp_dim",
      "lamp_off",
      "lamp_bright",
      "curtain_auto",
      "curtain_close",
      "curtain_open",
    ].includes(work.id)
  ) {
    const cleaning = work.id === "clear",
      w = work.t;
    const k = ease(0, 0.16, work.u) * (1 - ease(0.78, 1, work.u));
    self.head = slerp(self.head, self.q.clone().multiply(pitch(cleaning ? 0.39 : 0.08)), k * 0.75);
    self.arms = pair((side, i) => {
      if (i && !cleaning) return self.arms[i];
      const x = side * (cleaning ? 0.063 + 0.02 * Math.sin(w * 4) : 0.125);
      const near = around(
        self.hip,
        self.q,
        x,
        cleaning ? 0.171 : 0.243,
        cleaning ? 0.202 + 0.022 * Math.sin(w * 4) : 0.183,
      );
      return blend(
        self.arms[i],
        arm(self.q, side, near, 0.1, 0.4, 0.62, V(side * 0.65, -0.9, -0.2), V(side, -0.9, 0), 0.16),
        k,
      );
    });
  }
}
