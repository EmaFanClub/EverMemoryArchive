import * as T from "three";
import { footstool as f, support } from "../scene/stool.mjs";
import { V, ease, pulse, blend, pitch, yaw, slerp, mix, PI, leg, arm, around } from "./math.mjs";
import { add } from "./prop-parts.mjs";
import { reach } from "./service.mjs";

// The two circular rests are fixed to the stiles, outside the foot path.
// They can be reached at the top and again with both feet on the floor.
export const sockets = [-1, 1].map((sign) => V(f.x + sign * f.socket, f.ledge + 0.022, -f.socketZ));
const finish = (color) => new T.MeshStandardMaterial({ color, roughness: 0.67 });
function tread(width, depth) {
  const h = width / 2,
    d = depth / 2,
    r = 0.024,
    shape = new T.Shape();
  shape.moveTo(-h + r, -d);
  shape.lineTo(h - r, -d);
  shape.quadraticCurveTo(h, -d, h, -d + r);
  shape.lineTo(h, d - r);
  shape.quadraticCurveTo(h, d, h - r, d);
  shape.lineTo(-h + r, d);
  shape.quadraticCurveTo(-h, d, -h, d - r);
  shape.lineTo(-h, -d + r);
  shape.quadraticCurveTo(-h, -d, -h + r, -d);
  return new T.ExtrudeGeometry(shape, {
    depth: 0.022,
    bevelThickness: 0.002,
    bevelSize: 0.002,
    bevelSegments: 2,
    curveSegments: 4,
  }).rotateX(-PI / 2);
}
export function buildStool(root, caddies = true) {
  const stool = new T.Group();
  stool.name = "HD0.meal.stool";
  root.add(stool);
  stool.position.set(f.x, 0, -f.start);
  const oak = finish(0xcb915d),
    wood = finish(0x865335),
    dark = finish(0x573b32),
    brass = finish(0xd7aa62),
    green = finish(0x466861);
  const box = (m, w, h, d, x, y, z) => add(stool, new T.BoxGeometry(w, h, d), m, V(x, y, -z));
  for (const [i, [a, b]] of [
    [f.start, f.edge],
    [f.edge, f.back],
  ].entries()) {
    const h = (i + 1) * f.rise,
      z = (a + b) / 2 - f.start;
    const step = add(stool, tread(0.414, b - a - 0.005), oak, V(0, h - 0.024, -z));
    step.name = "HD0.meal.tread" + i;
    for (const offset of [0.031, 0.045]) box(wood, 0.376, 0.001, 0.006, 0, h, a - f.start + offset);
    box(wood, 0.362, 0.042, 0.023, 0, h - 0.045, a - f.start + 0.028);
    for (const s of [-1, 1]) {
      const x = 0.166 * s;
      box(wood, 0.034, h - 0.034, 0.036, x, h / 2 - 0.008, z + 0.034);
      box(dark, 0.036, 0.011, 0.038, x, 0.0055, z + 0.034);
      box(wood, 0.042, 0.048, b - a - 0.026, x, h - 0.046, z);
      const stud = add(
        stool,
        new T.CylinderGeometry(0.006, 0.006, 0.003, 12),
        brass,
        V(x, h - 0.043, f.start - a - 0.016),
      );
      stud.rotation.x = PI / 2;
    }
  }
  if (!caddies) return stool;
  for (const s of [-1, 1]) {
    const x = s * f.socket,
      z = f.socketZ - f.start;
    box(wood, 0.032, 0.742, 0.037, x, 0.375, z);
    box(wood, 0.031, 0.076, 0.245, x, 0.264, z + 0.087);
    box(wood, 0.036, 0.03, 0.34, x, 0.025, 0.176);
    for (const depth of [0.036, 0.32]) box(dark, 0.038, 0.013, 0.047, x, 0.0065, depth);
    box(green, 0.04, 0.026, 0.043, x, 0.718, z);
    add(stool, new T.CylinderGeometry(0.062, 0.052, 0.019, 28), oak, V(x, f.ledge - 0.0095, -z));
    const ring = add(stool, new T.TorusGeometry(0.056, 0.003, 6, 32), brass, V(x, f.ledge, -z));
    ring.rotation.x = PI / 2;
  }
  return stool;
}
// Invert this same contact curve on descent. Feet travel in world space,
// not as offsets on a moving pelvis. Plant first, then lift the other foot.
export function onStool(g, q, x = f.x, frame = null) {
  if (!q?.u) return;
  const { level, t, height } = support(q);
  const depths = [f.approach, f.first, f.top],
    a = depths[level],
    b = depths[level + 1];
  // Rotate the support, poles and both planted feet as a single frame.
  const heading = frame?.yaw ?? PI,
    basis = yaw(heading),
    at = (dx, y, depth) =>
      frame
        ? around(V(frame.x, y, -frame.z), basis, -dx, 0, depth - f.approach)
        : V(x + dx, y, -depth),
    stride = pulse(0.01, 0.31, 0.75, 1, t);
  const blendIn = ease(0, 0.12, q.u);
  const sway = (level ? -1 : 1) * 0.029 * (1 - 2 * ease(0.29, 0.6, t)) * stride;
  const bendKnee = (level ? 0.018 : 0.039) * stride + 0.019 * pulse(0.38, 0.46, 0.49, 0.61, t);
  const base = at(
    sway,
    0.49 + height - bendKnee,
    mix(a, b, ease(0.27, 0.78, t)) - 0.036 * level * stride,
  );
  const hipBefore = g.hip.clone();
  g.hip.lerp(base, blendIn);
  g.q = slerp(g.q, basis, blendIn);
  g.spine = slerp(g.spine, basis.clone().multiply(pitch(0.036 + 0.18 * stride)), blendIn);
  g.head = slerp(g.head, basis.clone().multiply(pitch(0.19 + 0.2 * stride)), blendIn);
  g.low = 0.16 * stride;
  for (let i = 0; i < 2; i++) {
    const sign = i ? -1 : 1;
    const u = i === level ? t : t - 0.449;
    const rise = ease(0.042, 0.224, u),
      land = ease(0.319, 0.444, u);
    const z = mix(a, b, ease(0.193, 0.411, u));
    const y = 0.057 + f.rise * level + (0.034 + f.rise) * rise - 0.034 * land;
    const foot = leg(
      yaw(heading + sign * 0.055),
      sign,
      at(-sign * 0.051, y, z),
      -0.076 * pulse(0.075, 0.216, 0.27, 0.414, u),
      V(sign * 0.032, 0, 1),
    );
    g.feet[i] = blend(g.feet[i], foot, blendIn);
    const hand = around(g.hip, basis, sign * 0.105, -0.01 + 0.043 * stride, 0.056 + 0.042 * stride);
    const balance = arm(
      basis,
      sign,
      hand,
      -sign * 0.05,
      -0.78,
      0.46,
      V(sign * 0.47, -0.32, -1),
      V(sign, 0.09, -0.08),
      0.38,
    );
    g.arms[i].p.add(g.hip.clone().sub(hipBefore));
    g.arms[i] = blend(g.arms[i], balance, blendIn);
    if (!frame && q.stage === "up" && i === 0)
      reach(
        g,
        i,
        sockets[0].clone().add(V(x - f.x + 0.055, -0.023, 0.022)),
        pulse(0.083, 0.463, 0.79, 1.11, q.u),
        0.31,
      );
  }
}
