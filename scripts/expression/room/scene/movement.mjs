import { loc, ob, exit, clamp } from "./coordinates.mjs";
import { clear, distance } from "./floor.mjs";
import { doorGuide, findCall } from "./destinations.mjs";
import { seatRoute } from "./places.mjs";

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
function plan(s, c, home) {
  if (!home) return findCall(s, c);
  return (
    seatRoute(loc(s.a), loc(exit), loc(s.p), false, ob, 0.445) ||
    seatRoute(loc(s.a), loc(exit), null, false) ||
    []
  );
}
// User-initiated, bounded desktop pair action. Input and movement use the
// same state for both rigs. Never derive consent from an assistant reply.
const soft = (x) => {
  x = clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
};

export { allowed, gait, move, plan, soft };
