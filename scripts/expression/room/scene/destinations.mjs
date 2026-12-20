import { walks, WALK_KEYS } from "./goals.mjs";
import {
  distance,
  hdZone,
  deckAt,
  hdLevel,
  clear,
  obstruction,
  surfaces,
  hdHeight,
} from "./floor.mjs";
import { seatRoute, runLeg } from "./places.mjs";
import { ob, sight, loc, turn } from "./coordinates.mjs";
import { laneGap } from "./reading.mjs";
import { allowed } from "./movement.mjs";

function walkCommand(text) {
  const q = text.match(
    /^(?:请|让)?(我们一起|一起|我们|咱们|我想|我要|我|你|Astra)(?:走到|去|到|回|走去|上)(淋浴间|淋浴房|浴室|卫浴|洗手间|洗手台|阳台|床上?|玄关|客厅)$/i,
  );
  if (!q) return "";
  const dest =
    { 床: "Bed", 淋浴房: "Shower", 浴室: "Bath", 卫浴: "Bath", 洗手间: "Bath" }[q[2]] ||
    Object.keys(walks).find((k) => walks[k].label === q[2]);
  return WALK_KEYS[/^我(想|要)?$/.test(q[1]) ? 0 : /^(你|Astra)$/i.test(q[1]) ? 1 : 2] + dest;
}
function tripGoal(key, j, from, other, second, footprint = ob) {
  const { p } = walks[key];
  for (const dest of [p[j], ...p.filter((q) => q !== p[j])]) {
    if (distance(dest, other) < 0.419) continue;
    // At the 61 cm desk aisle a stationary Snow may be at the centre.
    // Keep a 32 cm shoulder gap during the pass and a larger gap at rest.
    const path =
      seatRoute(from, dest, other, second, footprint) || seatRoute(from, dest, other, second, footprint, 0.32);
    if (path) return path;
  }
  return null;
}
// A call should bring Astra through the doorway onto the same surface; the
// Euclidean stopping radius alone can leave her behind the glass or under the bed.
function shareSpace(q, p) {
  return (
    hdZone(q) === hdZone(p) &&
    deckAt(...q) === deckAt(...p) &&
    Math.abs(hdLevel(q) - hdLevel(p)) < 0.098 &&
    clear(q, p, sight)
  );
}
function walkPath(from, to, preferred = ob) {
  const path =
    seatRoute(from, to, null, false, preferred) ||
    (preferred !== ob && seatRoute(from, to, null, false));
  return path && [from, ...path];
}
function findCall(s, c) {
  const a = loc(s.a),
    p = loc(s.p),
    list = [];
  const axis = Math.atan2(a[1] - p[1], a[0] - p[0]);
  // At a landing the other actor can already be on the route planner's
  // clearance boundary. Open a turning radius on our own support first.
  if (s.wantHug && !shareSpace(a,p) && distance(a,p)<0.485) {
    const q=[p[0]+0.55*Math.cos(axis),p[1]+0.55*Math.sin(axis)];
    if (deckAt(...a)===deckAt(...q) && clear(a,q,ob) && !obstruction(q,ob)) {
      s.thresholdWait=null;
      return [q];
    }
  }
  const small = hdZone(p) === "shower" || deckAt(...p) >= 0;
  for (const r of [Math.min(c.distance, small ? 0.596 : 0.86), 0.52, 0.452]) {
    for (let n = 0; n < 28; n++) {
      const theta = axis + ((n % 2 ? 1 : -1) * Math.ceil(n / 2) * Math.PI) / 14;
      const q = [p[0] + r * Math.cos(theta), p[1] + r * Math.sin(theta)];
      if (obstruction(q, ob) || !clear(q, p, sight)) continue;
      const same = shareSpace(q, p);
      // If the caller is standing IN the only doorway, stop visibly in front.
      // A real spot on their side always wins; never cross them to get there.
      list.push({
        q,
        same,
        score: distance(a, q) + Math.abs(r - c.distance) * 0.3 + (same ? 0 : 20),
      });
    }
  }
  s.thresholdWait = null;
  list.sort((a, b) => a.score - b.score);
  for (let i = 0; i < list.length; i++) {
    const { q, same } = list[i];
    const path = seatRoute(a, q, null, false);
    if (!path) continue;
    const detour =
      laneGap(a, path, p) >= Math.min(0.441, distance(a, p) - 1e-6)
        ? path
        : seatRoute(a, q, p, false, ob, 0.441);
    if (!detour) continue;
    if (!same) s.thresholdWait = { spot: q, caller: p };
    return detour;
  }
  return [];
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
function ledge(s, w, j, before, dt) {
  const a = deckAt(...before),
    b = deckAt(w.x, w.z);
  if (w.lift) {
    w.lift.u = Math.min(1, w.lift.u + dt / w.lift.duration);
    if (w.lift.u >= 1) delete w.lift;
    return;
  }
  if (a === b || s.places?.roles[j].down > 0 || s.reading?.down[j] > 0) return;
  if (a >= 0 && b >= 0) return;
  const id = Math.max(a, b),
    [l, t, r, B] = surfaces[id],
    up = b >= 0;
  const from = up ? before : loc(w);
  const sides = [
    [l - from[0], 1, 0],
    [t - from[1], 0, 1],
    [from[0] - r, -1, 0],
    [from[1] - B, 0, -1],
  ];
  const [, x, z] = sides.sort((a, b) => b[0] - a[0])[0];
  const low = hdHeight(w.x - x * 0.122, w.z - z * 0.122, -1);
  const high = hdHeight(w.x + x * 0.071, w.z + z * 0.071, id);
  w.lift = { u: 0, up, x, z, high, low, duration: up ? 1.36 : 1.11 };
  w.speed = 0;
}
// Reserve narrow approaches for the first actor instead of parking the
// follower in the mouth of the shower/entrance. The user is never moved to yield.
function waitBeside(s, f) {
  const [p, a] = f.roles;
  if (
    !walks[p.want] ||
    !["Shower", "Entry"].includes(p.want) ||
    p.want !== a.want ||
    p.seat ||
    a.seat
  )
    return false;
  if (tripGoal(p.want, 0, loc(s.p), loc(s.a), false)?.at(-1) === walks[p.want].p[0]) return false;
  const hold =
    p.want === "Shower"
      ? [
          [1.514, 5.862],
          [1.418, 4.91],
          [3.09, 5.664],
        ]
      : [
          [4.174, 5.617],
          [3.56, 5.64],
          [3.118, 5.39],
        ];
  for (const q of hold) {
    const path = seatRoute(loc(s.a), q, loc(s.p), false);
    if (!path || distance(loc(s.a), q) < 0.11) continue;
    if (!seatRoute(loc(s.p), walks[p.want].p[0], q, false)) continue;
    runLeg(f, 1, "clear", "", path);
    return true;
  }
  return false;
}
// If a user walks toward a single-file opening after a visit, Astra makes
// space on her own side. Never steer the player or pass through them.
function makeRoom(s, inp, c, dt) {
  if (
    s.mode !== "talk" ||
    s.hug ||
    s.pat ||
    s.wantHug ||
    s.places ||
    s.reading ||
    s.nearPair ||
    s.a.lift
  ) {
    s.yieldPath = null;
    return;
  }
  const p = loc(s.p),
    a = loc(s.a),
    zone = hdZone(a);
  if (!s.yieldPath) {
    if (distance(p, a) > 0.665 || inp.x * (a[0] - p[0]) + inp.z * (a[1] - p[1]) <= 0.05) return;
    let choices =
      zone === "shower"
        ? [
            [1.386, 5.246],
            [0.29, 6.483],
            [0.324, 5.973],
          ]
        : zone === "bath"
          ? [
              [1.584, 4.943],
              [1.33, 5.879],
              [2.982, 5.46],
            ]
          : zone === "balcony"
            ? [
                [6.685, 2.146],
                [6.5, 3.485],
              ]
            : null;
    if (!choices) return;
    for (const q of choices) {
      if (distance(a, q) < 0.34 || distance(p, q) < 0.61) continue;
      const path = seatRoute(a, q, p, false, ob, 0.39);
      if (path) {
        s.yieldPath = path;
        break;
      }
    }
  }
  if (!s.yieldPath?.length) {
    s.yieldPath = null;
    return;
  }
  const q = s.yieldPath[0],
    g = distance(a, q),
    k = Math.min(1, (c.companion * dt) / Math.max(0.001, g));
  const x = (q[0] - a[0]) * k,
    z = (q[1] - a[1]) * k;
  if (!allowed(s.a, a[0] + x, a[1] + z, "a", s)) {
    s.yieldPath = null;
    return;
  }
  s.a.x += x;
  s.a.z += z;
  s.a.yaw = turn(s.a.yaw, Math.atan2(x, -z), 1 - Math.exp(-dt * 16));
  if (g < 0.0001 || k === 1) s.yieldPath.shift();
  if (!s.yieldPath.length) s.yieldPath = null;
}

export {
  ledge,
  walkPath,
  shareSpace,
  makeRoom,
  doorGuide,
  findCall,
  walkCommand,
  tripGoal,
  waitBeside,
};
