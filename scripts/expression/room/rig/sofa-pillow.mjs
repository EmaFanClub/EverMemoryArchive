import {
  V,
  Y,
  PI,
  arm,
  leg,
  around,
  blend,
  turn,
  yaw,
  bank,
  rot,
  slerp,
  ease,
  mix,
} from "./math.mjs";

// In the seated person's frame +Z faces the coffee table. d points away
// from the sleeper, not necessarily toward the avatar's right hand.
export function pillowFrame(s) {
  const p = s.sofa?.pillow;
  if (!p?.k) return;
  const host = 1 - p.guest;
  const d = (s.places.roles[host].slot ?? host) ? -1 : 1;
  return { host, d, guest: p.guest, u: p.k, carry: ease(0.03, 0.46, p.k) };
}

// Inverse of Snow's upper chain. Pin the cheek to the thighs by solving the
// pelvis, not by rotating the head away from the neck. Distances are metres.
function rootForHead(goal, q, spine, head) {
  return goal
    .clone()
    .sub(turn(V(0, 0.05, 0), q))
    .sub(turn(V(0, 0.049, 0), slerp(q, spine, 0.54)))
    .sub(turn(V(0, 0.115, -0.005), spine))
    .sub(turn(V(0, 0.033, 0.002), slerp(spine, head, 0.33)));
}

export function support(s, poses, f) {
  const { guest, host, u, d, carry } = f;
  const g = poses[host],
    r = poses[guest],
    b = g.q;
  const t = s.now,
    breath = Math.sin(1.29 * t + guest * 0.8);
  const shift = ease(0, 0.48, u),
    lie = ease(0.31, 1, u);
  const a = s.sofa.people[host],
    reading = s.activities?.actors[host]?.book?.open || 0;
  const stroke = s.touches?.pat;
  const rub = (stroke?.nuzzle || 0) * (stroke?.weight || 0);
  const look = a.window ? 0 : reading ? 0.38 + 0.04 * Math.sin(1.37 * t) : -0.24;
  // Clear the inner shoulder and lift the outside book before taking weight.
  const height = mix(g.hip.y, 0.494, shift);
  for (const item of [...g.feet, ...g.arms]) item.p.y += height - g.hip.y;
  g.hip.y = height;
  const glance =
    reading && stroke?.weight ? 0.34 * (1 - ease(0.05, 1.25, stroke.time)) * stroke.weight : 0;
  g.head = slerp(
    g.head,
    b.clone().multiply(rot(0.37 + 0.015 * breath, d * (look - glance), -0.065 * d)),
    carry * (1 - a.window),
  );
  g.spine = slerp(
    g.spine,
    b.clone().multiply(rot(0.066 + 0.011 * breath, 0.14 * d * reading, -0.025 * d)),
    0.77 * carry * (1 - a.window),
  );
  g.low = mix(g.low || 0, 0.64, carry * (1 - a.window));
  const palm = around(g.hip, b, -d * 0.177, 0.148, 0.076);
  const idle = arm(b, -d, palm, -d * 0.7, -0.12, 0.46, V(-d, -0.8, -0.44), V(0, 1, 0.22), 0.3);
  const inner = d === 1 ? 1 : 0;
  g.arms[inner] = blend(g.arms[inner], idle, carry);
  const outer = 1 - inner;
  const free = arm(
    b,
    d,
    around(g.hip, b, d * 0.132, 0.016, 0.113),
    d * 0.04,
    -0.17,
    0.83,
    V(d, -0.5, -0.4),
    Y,
    0.49,
  );
  g.arms[outer] = blend(g.arms[outer], free, carry);
  // Fold the knees before lowering the shoulder. The lower cheek carries
  // weight, the face remains oriented into the room instead of the cushion.
  const q = b
    .clone()
    .multiply(yaw(-d * 0.32))
    .multiply(bank(-d * 1.375));
  const spine = b
    .clone()
    .multiply(yaw(-d * 0.62))
    .multiply(bank(-d * (1.013 + 0.009 * breath)));
  const head = b
    .clone()
    .multiply(bank(-d * (1.366 + 0.009 * breath - 0.031 * rub)))
    .multiply(yaw(-d * (0.158 + 0.015 * breath)));
  const anchor = around(g.hip, b, -d * 0.087, 0.116 + 0.0018 * breath + 0.003 * rub, 0.145);
  const hip = rootForHead(anchor, q, spine, head);
  const start = r.hip.clone();
  const halfSit = around(g.hip, b, -d * 0.395, 0.012, -0.038);
  const moving = start.clone().lerp(halfSit, shift).lerp(hip, lie);
  moving.y += 0.029 * Math.sin(PI * shift) + 0.013 * Math.sin(PI * lie);
  const easeQ = ease(0.19, 0.9, u);
  r.q = slerp(r.q, q, easeQ);
  r.spine = slerp(r.spine, spine, ease(0.21, 0.955, u));
  r.head = slerp(r.head, head, ease(0.29, 1, u));
  r.hip = moving;
  r.tail = r.q.clone();
  r.sideRest = lie;
  r.sleep = ease(0.55, 0.925, u);
  r.smile = 0.1 + 0.14 * rub;
  for (const i of [0, 1]) {
    const sign = i ? -1 : 1;
    const low = sign === d;
    const side = low ? 1 : -1;
    const foot = around(hip, b, -d * (low ? 0.341 : 0.322), 0, -0.03 + side * 0.008);
    foot.y = low ? 0.487 : 0.552;
    const legPose = leg(b.clone().multiply(bank(-d * 1.49)), sign, foot, -0.37);
    legPose.pole = turn(V(-d * 0.11, low ? 0.076 : 0.27, 1), b);
    const legK = ease(low ? 0.13 : 0.21, low ? 0.71 : 0.77, u);
    const knee = blend(r.feet[i], legPose, legK);
    knee.p.x -= Math.sin(PI * legK) * 0.135;
    knee.p.y += Math.sin(PI * legK) * 0.154;
    r.feet[i] = knee;
    const wrist = around(
      hip,
      b,
      d * (low ? 0.119 : 0.085),
      low ? -0.014 : 0.055,
      low ? 0.202 : 0.23,
    );
    const rest = arm(
      b,
      sign,
      wrist,
      d * 0.52,
      low ? 0.04 : -0.27,
      0.62,
      V(-d, 0.07, 0.59),
      V(0.1, low ? 0.21 : 1, low ? 0.97 : 0.18),
      0.72,
    );
    const bridge = arm(
      b,
      sign,
      around(moving, b, d * (low ? 0.149 : 0.058), low ? 0.007 : 0.115, 0.121),
      d * 0.34,
      -0.18,
      0.84,
      V(-d, 0.01, 0.9),
      Y,
      0.6,
    );
    r.arms[i] = blend(blend(r.arms[i], bridge, shift), rest, ease(0.38, 0.99, u));
  }
}

// Hand IK uses the final animated Head bone, with the original room touch
// clock. Holding a stroke freezes the gesture, not the book or breathing.
export function pillowStroke(s, poses, rigs) {
  const h = s.touches?.pat;
  if (!h?.weight || h.context !== "pillow") return;
  const f = pillowFrame(s);
  if (!f || h.giver !== f.host) return;
  const { guest: k, host: j, d } = f;
  const g = poses[j],
    r = poses[k],
    i = d === 1 ? 1 : 0;
  const centre = rigs[k].pos("Head"),
    shoulder = rigs[j].pos(i ? "UpperArmR" : "UpperArmL");
  const hand = ease(0, 1, h.weight);
  const z = 0.5 - 0.5 * Math.cos(h.time * 2.9);
  const point = around(
    centre,
    r.head,
    -d * (0.085 + 0.013 * z),
    0.101 - 0.043 * z,
    0.022 + 0.012 * z,
  );
  const normal = turn(V(-d, 0.57 - 0.38 * z, 0.26).normalize(), r.head);
  // The side lock is thicker on the opposite side. Match its measured
  // arc rather than following a symmetric sphere around the head.
  point.addScaledVector(normal, d > 0 ? -0.006 - 0.01 * z : 0.001 - 0.004 * z);
  const dir = turn(V(d * (-0.2 + 0.39 * z), -0.97, 0.17).normalize(), r.head);
  const base = g.arms[i];
  const target = {
    p: point,
    dir,
    n: normal,
    basis: g.spine,
    pole: turn(V(-d * 0.9, -0.47, -0.36), g.q),
    curl: 0.24,
  };
  const aim = blend(base, target, hand);
  aim.p.y += 0.081 * Math.sin(hand * PI);
  g.arms[i] = aim;
  rigs[j].draw(g, s.now);
  return {
    j,
    k,
    sign: -d,
    hand,
    centre,
    point,
    normal,
    dir,
    shoulder,
    reach: shoulder.distanceTo(point.clone().addScaledVector(dir, -0.033)),
  };
}
