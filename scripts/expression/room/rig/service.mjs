import { V, arm, around, pitch, blend, slerp } from "./math.mjs";
const sign = (i) => (i ? -1 : 1);
const reach = (g, i, at, k, curl = 0.76) => {
  if (!k) return;
  const d = sign(i),
    q = g.q;
  const grip = arm(q, d, at, -d * 0.43, 0.065, 1, V(d * 0.83, -0.73, -0.7), V(d, 0.18, 0.25), curl);
  g.arms[i] = blend(g.arms[i], grip, k);
};
const bend = (g, k, amount = 0.038) => {
  if (!k) return;
  g.hip.copy(around(g.hip, g.q, 0, -0.009 * k, amount * k));
  g.spine = slerp(g.spine, g.q.clone().multiply(pitch(0.245)), k);
  g.head = slerp(g.head, g.q.clone().multiply(pitch(0.39)), k);
};

export { reach, bend };
