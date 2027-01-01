import { boxes, expand } from "./floor.mjs";

const ob = boxes(0).map(expand),
  sight = boxes(0); // Body clearance is for locomotion, not for line of sight.
const d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z),
  clamp = (x, a, b) => Math.max(a, Math.min(x, b));
const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
const loc = (w) => [w.x, w.z],
  angle = (a, b) => Math.atan2(b.x - a.x, a.z - b.z);
const exit = { x: 3.54, z: 1.19 },
  desk = { x: 4.118, z: 0.921 };
function createBody(x, z, yaw) {
  return { x, z, yaw, phase: 0, speed: 0 };
}

export { loc, ob, sight, turn, createBody, desk, d, exit, angle, clamp };
