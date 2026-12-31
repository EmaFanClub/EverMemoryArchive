import { V, yaw, rot, pitch, arm, leg, pair, blend, ease, around, PI } from "./math.mjs";
import { hdHeight } from "../scene/floor.mjs";

// This is a support pose, not "reading on the bed". It also works empty-handed.
export function bedSeat(base, w, u, t, j) {
  const b = yaw(w.yaw),
    level = hdHeight(w.x, w.z);
  const air = Math.sin(t * 1.41 + 2 * j);
  const hip = V(w.x, level + 0.066 + 0.002 * air, -w.z);
  const rest = {
    hip,
    q: b,
    dress: b,
    tail: b.clone().multiply(pitch(0.46)),
    head: b.clone().multiply(rot(0.052 + 0.01 * air, 0.045 * Math.sin(t * 0.79 + j), 0.01)),
    spine: b.clone().multiply(pitch(-0.041 + 0.009 * air)),
    feet: pair((sign, i) => {
      const p = around(hip, b, sign * 0.04, -0.008, 0.392 - 0.004 * i);
      p.y = Math.max(level,hdHeight(p.x,-p.z)) + 0.054;
      return leg(b, sign, p, -0.72, V(sign * 0.086, 1, 0.035));
    }),
    arms: pair((sign, i) =>
      arm(
        b,
        sign,
        around(hip,b,sign*(i?.006:.019),.102+.014*i,.143),
        -sign*.94, -.04, .36,
        V(sign*1.05,-.28,-.15), V(0,1,.11), .068,
      ),
    ),
    motion: air * 0.11,
    smile: 0.14,
    eye: 0,
    low: 0.08,
  };
  const k = ease(0.05, 0.97, u),
    pose = blend(base, rest, k);
  // Lift the ankles as the hips settle, instead of dragging feet through the quilt.
  for (const foot of pose.feet) foot.p.y += 0.062 * Math.sin(k * PI);
  return pose;
}
