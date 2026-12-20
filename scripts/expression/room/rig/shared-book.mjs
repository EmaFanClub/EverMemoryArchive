import { V, PI, arm, blend, ease, around, rot, yaw, pitch, mix, slerp, smooth } from "./math.mjs";

// One continuous target, independent of which avatar owns the book mesh.
// At full contact, ownership can change without a jump or folding the book.
export function sharedBook(s, poses, rest, obj) {
  const c = s.activities.shared;
  const [left, right] = poses,
    bed = c.place === "bed";
  const angle = bed ? 0 : -PI / 2,
    frame = yaw(angle);
  const reach = left.hip.distanceTo(right.hip);
  // Release the inner grips only after the owner takes back the book.
  // A temporary lean must not touch membership, page or lending state.
  const hug = s.house?.affection;
  const handoff = hug?.side ? ease(0, .43, hug.weight) : 0;
  const weight = (1 - handoff) * smooth(c.blend) * (1 - ease(0.326, 0.565, reach));
  if (!weight) return;
  const b = s.activities.actors[c.owner].book;
  const ct = left.hip.clone().lerp(right.hip, 0.5);
  const pulse = Math.sin(1.35 * s.now);
  const pos = around(ct, frame, 0, (bed ? 0.202 : 0.154) + 0.003 * pulse, 0.195);
  const normal = frame
    .clone()
    .multiply(yaw(PI))
    .multiply(pitch(-0.739 + 0.009 * pulse));
  obj.position.lerp(pos, weight);
  obj.quaternion.slerp(normal, weight);
  const turn = b.newLines ? Math.sin(PI * b.fold) : 0;
  for (let j = 0; j < 2; j++) {
    const g = poses[j],
      other = poses[1 - j];
    const inner =
      other.hip
        .clone()
        .sub(g.hip)
        .dot(V(1, 0, 0).applyQuaternion(frame)) > 0
        ? 1
        : -1;
    const i = inner > 0 ? 0 : 1;
    // Each reader supports their own edge with the inside hand. Follow
    // the moving leaf; the free hand stays relaxed on the lap.
    const leaf = b.dir === inner ? turn : 0;
    const edge = around(
      obj.position,
      obj.quaternion,
      inner * (0.098 - 0.067 * leaf),
      -0.026 + 0.028 * leaf,
      -0.014 + 0.041 * leaf,
    );
    const hold = arm(
      g.q,
      inner,
      edge,
      -inner * 0.43,
      0.16,
      0.83,
      V(inner * 0.58, -0.95, -0.48),
      V(inner, 0.49, -0.28),
      0.69,
    );
    g.arms[i] = blend(g.arms[i], hold, weight);
    g.arms[1 - i] = blend(g.arms[1 - i], rest[j][1 - i], weight);
    const breath = 0.008 * Math.sin(1.52 * s.now + 2.2 * j);
    const scan = 0.066 * Math.sin(s.now * 1.48 + j * 0.36);
    const spine = frame.clone().multiply(rot(0.115 + breath, 0.17 * inner, -inner * 0.035));
    const gaze = frame
      .clone()
      .multiply(
        rot((bed ? 0.34 : 0.425) + breath - 0.05 * turn, inner * 0.48 + scan, -inner * 0.051),
      );
    g.head = slerp(g.head, gaze, weight);
    g.spine = slerp(g.spine, spine, weight);
    g.low = mix(g.low ?? 0, 0.67, weight);
    g.eye = mix(g.eye ?? 0, scan, weight);
    g.smile = Math.max(g.smile ?? 0, weight * (0.105 + 0.093 * turn));
  }
}
