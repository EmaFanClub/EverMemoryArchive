import { loc, ob, exit, clamp } from "./coordinates.mjs";
import { clear, distance, obstruction, scope } from "./floor.mjs";

// A follower must not occupy the inside of the next bend before the leader clears it.
function laneGap(start, route, at) {
  let gap = distance(start, at),
    a = start;
  for (let b of route) {
    const x = b[0] - a[0],
      z = b[1] - a[1];
    const k = clamp(
      ((at[0] - a[0]) * x + (at[1] - a[1]) * z) / Math.max(1e-12, x * x + z * z),
      0,
      1,
    );
    gap = Math.min(gap, distance(at, [a[0] + k * x, a[1] + k * z]));
    a = b;
  }
  return gap;
}

// Build a small visibility graph only on a change of destination. Reserve the other
// Snow as a disc; the corner of the coffee table is approached via the narrow portal.
// A route across a raised surface is allowed only when entering/leaving it.
// Desk clearance and the other Snow are independent of the active surface.
function seatRoute(start, end, other, second, footprint = ob, space = 0.398) {
  const rects = scope(start, end, footprint);
  if (second) rects.push([4.43, 0.73, 5.18, 1.681, "第二把椅子"]);
  const can = (a, b) => clear(a, b, rects) && (!other || laneGap(a, [b], other) >= space);
  if (can(start, end)) return [end];
  if (obstruction(start, rects) || obstruction(end, rects)) return null;
  const pts = [start, end];
  function add(x, z) {
    const q = [x, z];
    if (!obstruction(q, rects) && (!other || distance(q, other) > space)) pts.push(q);
  }
  for (const [l, t, r, b] of rects)
    for (const x of [l - 0.012, r + 0.012]) for (const z of [t - 0.012, b + 0.012]) add(x, z);
  if (other)
    for (let i = 0; i < 16; i++)
      add(
        other[0] + Math.cos((i * Math.PI) / 8) * (space + 0.017),
        other[1] + Math.sin((i * Math.PI) / 8) * (space + 0.017),
      );
  const len = pts.map(() => Infinity),
    prev = [],
    seen = new Set();
  len[0] = 0;
  for (let n = 0; n < pts.length; n++) {
    let k = -1;
    for (let i = 0; i < pts.length; i++) if (!seen.has(i) && (k < 0 || len[i] < len[k])) k = i;
    if (k < 0 || !Number.isFinite(len[k])) break;
    if (k === 1) {
      let out = [];
      for (let w = 1; w !== 0; w = prev[w]) out.push(pts[w]);
      return out.reverse();
    }
    seen.add(k);
    for (let i = 1; i < pts.length; i++)
      if (!seen.has(i)) {
        const v = len[k] + distance(pts[k], pts[i]) + 0.008;
        if (v < len[i] && can(pts[k], pts[i])) {
          prev[i] = k;
          len[i] = v;
        }
      }
  }
  return null;
}

// Funnel only forward/backward motion close to an actual opening. Never project
// across a solid pane; the resulting segment still passes the same sweep as WASD.
function doorGuide(w, x, z) {
  const shift = (diff, v) => Math.sign(diff) * Math.min(Math.abs(diff), Math.abs(v) * 0.85);
  if (
    Math.abs(x) < Math.abs(z) * 0.6 &&
    w.x > 0.44 &&
    w.x < 1.02 &&
    Math.abs(w.z - 5.66) < 0.425 &&
    z * (5.66 - w.z) > 0
  )
    x = shift(0.764 - w.x, z);
  else if (Math.abs(z) < Math.abs(x) * 0.6) {
    for (const [X, Z, v] of [
      [2.35, 5.15, 0.358],
      [5.7, 1.105, 0.477],
    ])
      if (
        Math.abs(w.x - X) < 0.44 &&
        Math.abs(w.z - Z) < v &&
        x * (X - w.x) > 0 &&
        Math.abs(w.z - Z) > v - 0.185
      )
        z = shift(Z - w.z, x);
  }
  return [x, z];
}

const allowed = (w, p, q, who, s) => {
  if (w.lift) return false;
  const a = loc(w),
    b = [p, q];
  if (!clear(a, b, ob)) return false;
  if (who === "p" && ["rise", "sit"].includes(s.mode) && distance(b, loc(exit)) < 0.52)
    return false;
  if (who === "p" && ["game", "wait", "notice", "rise", "sit"].includes(s.mode)) return true;
  let o = loc(who === "p" ? s.a : s.p);
  return distance(b, o) >= 0.44 || distance(b, o) > distance(a, o);
};
function move(w, x, z, who, s) {
  if (who === "p") [x, z] = doorGuide(w, x, z);
  if (allowed(w, w.x + x, w.z + z, who, s)) {
    w.x += x;
    w.z += z;
    return;
  }
  if (x && allowed(w, w.x + x, w.z, who, s)) {
    w.x += x;
    return;
  }
  if (z && allowed(w, w.x, w.z + z, who, s)) w.z += z;
}
function gait(w, prev, dt) {
  const speed = distance(prev, loc(w)) / dt;
  w.speed += (speed - w.speed) * (1 - Math.exp(-dt * 13));
  w.phase += (dt * speed) / 0.7;
}
// User-initiated, bounded desktop pair action. Input and movement use the
// same state for both rigs. Never derive consent from an assistant reply.
const soft = (x) => {
  x = clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
};

export { allowed, doorGuide, gait, laneGap, move, seatRoute, soft };
