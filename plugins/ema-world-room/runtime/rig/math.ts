import type { Pair, Slot } from "../contracts/actor.ts";
import type { HandTarget, FootTarget } from "../contracts/pose.ts";
import * as T from "three";

const V = (...a: [number?, number?, number?]) => new T.Vector3(...a),
  Q = () => new T.Quaternion();
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const rot = (x: number, y = 0, z = 0) => Q().setFromEuler(new T.Euler(x, y, z, "YXZ"));
const mix = (a: number, b: number, s: number) => a + (b - a) * s;
const norm = (a: T.Vector3, b: T.Vector3, t: number) => a.clone().lerp(b, t);
const EYES = 1.5,
  unit = EYES / 0.9525;
const PI = Math.PI,
  half = PI / 2,
  Z = V(0, 0, 1),
  X = V(1, 0, 0),
  Y = V(0, 1, 0);
const yaw = (a: number) => Q().setFromAxisAngle(Y, a),
  pitch = (a: number) => Q().setFromAxisAngle(X, a),
  bank = (a: number) => Q().setFromAxisAngle(Z, a);
const smooth = (x: number) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
const ease = (a: number, b: number, t: number) => smooth((t - a) / (b - a)),
  pulse = (a: number, b: number, c: number, d: number, t: number) => ease(a, b, t) - ease(c, d, t);
const turn = (v: T.Vector3, q: T.Quaternion) => v.clone().applyQuaternion(q),
  around = (v: T.Vector3, q: T.Quaternion, x: number, y: number, z: number) =>
    v.clone().add(V(x, y, z).applyQuaternion(q));
const slerp = (q: T.Quaternion, r: T.Quaternion, k: number) => q.clone().slerp(r, k);
function curve(rows: readonly (readonly number[])[], t: number, soft = 1) {
  if (t <= rows[0][0]) return rows[0].slice(1);
  let k = 1;
  while (k < rows.length && t > rows[k][0]) k++;
  if (k === rows.length) return rows[rows.length - 1].slice(1);
  const a = rows[k - 1],
    b = rows[k],
    c = rows[k - 2],
    d = rows[k + 1],
    dt = b[0] - a[0],
    u = clamp((t - a[0]) / dt);
  return a.slice(1).map((v, i) => {
    let j = i + 1,
      delta = b[j] - v;
    const h = (l: number, r: number) => (l * r <= 0 ? 0 : (2 * l * r) / (l + r));
    let l = c ? h((v - c[j]) / (a[0] - c[0]), delta / dt) : 0,
      r = d ? h(delta / dt, (d[j] - b[j]) / (d[0] - b[0])) : 0;
    return v + delta * smooth(u) + soft * dt * u * (1 - u) * ((1 - u) * l - u * r);
  });
}
const pair = <R>(fn: (sign: 1 | -1, i: Slot) => R): Pair<R> => [fn(1, 0), fn(-1, 1)];
const arm = (
  basis: T.Quaternion,
  s: number,
  p: T.Vector3,
  x = 0,
  y = -1,
  z = 0.18,
  pole = V(s * 0.72, -0.65, -0.95),
  n = V(s, 0.15, 0),
  curl = 0.7,
): HandTarget => ({
  p,
  basis,
  dir: turn(V(x, y, z).normalize(), basis),
  pole: turn(pole, basis),
  n: turn(n, basis),
  curl,
});
const leg = (
  basis: T.Quaternion,
  s: number,
  p: T.Vector3,
  r = 0,
  pole = V(s * 0.07, 0, 1),
): FootTarget => ({
  p,
  r: basis.clone().multiply(pitch(r)),
  basis,
  pole: turn(pole, basis),
});
// Use the Three.js markers, not instance identity across module generations.
function vector(v: unknown): v is T.Vector3 {
  return !!v && typeof v === "object" && "isVector3" in v && v.isVector3 === true;
}
function quaternion(v: unknown): v is T.Quaternion {
  return !!v && typeof v === "object" && "isQuaternion" in v && v.isQuaternion === true;
}
// Interpolate like-shaped IK targets. JS layers may omit optional face
// channels, so the recursive helper also accepts a missing numeric operand.
function blendValue(a: unknown, b: unknown, k: number): unknown {
  if (k <= 0) return a;
  if (k >= 1) return b;
  if (vector(a) || quaternion(a)) {
    if (!b) return a;
    if (vector(a) && vector(b)) return norm(a, b, k);
    if (quaternion(a) && quaternion(b)) return slerp(a, b, k);
    throw new TypeError("Mismatched motion vectors");
  }
  if (!a && (vector(b) || quaternion(b))) return b;
  if (Array.isArray(a) && Array.isArray(b))
    return a.map((x: unknown, i: number) => blendValue(x, b[i], k));
  if ((a && typeof a === "object") || (b && typeof b === "object")) {
    const left = (a || {}) as Record<string, unknown>,
      right = (b || {}) as Record<string, unknown>;
    return Object.fromEntries(
      [...new Set([...Object.keys(left), ...Object.keys(right)])].map((key) => [
        key,
        blendValue(left[key], right[key], k),
      ]),
    );
  }
  return mix(Number(a || 0), Number(b || 0), k);
}
function blend<A>(a: A, b: NoInfer<A>, k: number): A {
  return blendValue(a, b, k) as A;
}
const lapLevel = 0.02;

export {
  ease,
  mix,
  smooth,
  pulse,
  yaw,
  half,
  arm,
  around,
  V,
  blend,
  pitch,
  rot,
  slerp,
  pair,
  Y,
  PI,
  leg,
  clamp,
  bank,
  norm,
  unit,
  Q,
  curve,
  turn,
  X,
  lapLevel,
  Z,
};
