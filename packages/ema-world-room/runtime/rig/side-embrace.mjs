import { V, arm, blend, ease, around, rot, slerp } from "./math.mjs";

// Seated counterpart to the standing embrace. One arm per partner, the
// near arm only; the far hand and the leg IK remain with the seat solver.
// The resident reaches around the shoulder, the visitor responds lower
// and slightly later. Move targets with the actual hips, not the sofa origin.
export function sideEmbrace(s, poses) {
  const x = s.house?.affection;
  if (!x?.side || !x.weight) return;
  const distance = poses[0].hip.distanceTo(poses[1].hip);
  const ready = 1 - ease(0.3, 0.49, distance);
  for (const j of [1, 0]) {
    const f = poses[j],
      other = poses[1 - j];
    const inward =
      other.hip
        .clone()
        .sub(f.hip)
        .dot(V(1, 0, 0).applyQuaternion(f.q)) > 0
        ? 1
        : -1;
    const i = inward > 0 ? 0 : 1;
    // The book starts in the shared grips. Give the outside arm a
    // moment to take its weight before either inside arm lets go.
    const reading = x.reading || !!s.activities?.actors[0]?.book;
    const w = ease(reading ? (j ? .28 : .22) : .08, 1, j ? x.weight : x.response);
    const contact = w * ready;
    const yaw = inward * (j ? 0.32 : 0.24);
    const target = around(other.hip, f.q, -inward * (j ? 0.021 : 0.042), j ? 0.191 : 0.111, -0.053);
    const open = around(f.hip, f.q, inward * 0.139, j ? 0.191 : 0.114, -0.079);
    const goal = arm(
      f.q,
      inward,
      open.lerp(target, contact),
      inward,
      -0.12,
      0.24,
      V(inward * 0.75, j ? 0.3 : -0.94, -1.15),
      V(-inward * 0.18, 0, 1),
      0.3,
    );
    const reach = blend(f.arms[i], goal, w);
    // The sleeve passes around the outside instead of through the torso.
    reach.p.addScaledVector(
      V(0.057 * inward, 0.028, -0.082).applyQuaternion(f.q),
      Math.sin(Math.PI * w),
    );
    f.arms[i] = reach;
    f.spine = slerp(f.spine, f.q.clone().multiply(rot(0.025, yaw, -inward * 0.095)), contact);
    f.head = slerp(f.head, f.q.clone().multiply(rot(0.069, yaw * 0.66, inward * 0.112)), contact);
    f.smile = Math.max(f.smile ?? 0, contact * 0.68);
    f.sleep = Math.max(f.sleep ?? 0, contact * (j ? 0.75 : 0.54));
  }
  if (ready > 0.8 && x.weight === 1 && x.response === 1) return x;
}
