import { d, loc, ob, angle, turn } from "./coordinates.mjs";
import { clear, hdLevel, deckAt } from "./floor.mjs";
import { enter, perform } from "./entry.mjs";
import { laneGap } from "./reading.mjs";
import { soft, gait } from "./movement.mjs";
import { stopInteraction } from "./touch.mjs";

function offerHug(s) {
  if (s.hug || s.wantHug) {
    releaseHug(s);
    return;
  }
  s.hugStep = null;
  s.noLane = 0;
  s.blockedBook = 0;
  s.wantHug = true;
  s.pending = null;
  // Near in plan view can still mean half a metre above the visitor.
  // Request a real approach before the short, same-deck final alignment.
  if (s.mode !== "talk" || deckAt(s.a.x,s.a.z)!==deckAt(s.p.x,s.p.z) || d(s.a, s.p) > 1.04 || !clear(loc(s.a), loc(s.p), ob)) {
    perform(s, "come");
  }
}
function releaseHug(s, after) {
  s.hugIntent = null;
  s.wantHug = 0;
  s.hugStep = null;
  if (!s.hug) return;
  const h = s.hug;
  if (!h.release) {
    h.release = s.now;
    h.last = h.clock;
  }
  if (after) h.after = after;
}
// A clear sight line is not necessarily wide enough for two shoulders.
function hugTarget(p, a) {
  const dir = angle(p, a),
    si = Math.sin(dir),
    co = Math.cos(dir);
  const target = [p.x + si * 0.176 - co * 0.056, p.z - co * 0.176 - si * 0.056];
  const level = hdLevel;
  return clear(loc(p), loc(a), ob) &&
    clear(loc(a), target, ob) &&
    Math.abs(level(target) - level(loc(p))) <= 0.021 &&
    deckAt(...target) === deckAt(a.x, a.z)
    ? target
    : null;
}
function alignHug(s, c, dt) {
  if (s.wantHug && s.mode === "approach" && s.blocked && !s.a.lift) {
    // The route solver could not make progress. A slow but moving approach
    // is still live; there is no separate deadline for an embrace.
    releaseHug(s);
    enter(s, "talk");
    s.noLane = s.now + 3;
    return;
  }
  if (s.a.lift || s.p.lift || !s.wantHug || s.mode !== "talk" || s.hug) return;
  const { p, a } = s;
  if (!s.hugStep) {
    if (d(p, a) <= 1.09 && hugTarget(p, a)) return;
    // Try small changes of approach angle on Astra's side only. No warps,
    // no moving the player out of the way, and no bypassing inflated furniture.
    const axis = angle(p, a);
    let best = Infinity,
      point = null;
    for (let n = 1; n <= 12; n++)
      for (const side of [-1, 1])
        for (const radius of [0.61, 0.73, 0.86, 0.51]) {
          const dir = axis + (side * n * Math.PI) / 24;
          const q = { x: p.x + radius * Math.sin(dir), z: p.z - radius * Math.cos(dir) };
          const length = d(a, q);
          if (
            length > 0.92 ||
            length < 0.002 ||
            !clear(loc(a), loc(q), ob) ||
            laneGap(loc(a), [loc(q)], loc(p)) < 0.4399
          )
            continue;
          if (!hugTarget(p, q)) continue;
          const score = length + 0.18 * Math.abs(radius - 0.65) + 0.009 * n;
          if (score < best) {
            best = score;
            point = q;
          }
        }
    if (!point) {
      s.wantHug = 0;
      s.noLane = s.now + 3;
      return;
    }
    s.hugStep = {
      from: loc(a),
      to: loc(point),
      time: 0,
      span: Math.max(0.42, d(a, point) / Math.min(0.44, c.companion)),
    };
  }
  const h = s.hugStep;
  h.time += dt;
  const t = soft(h.time / h.span);
  a.x = h.from[0] + (h.to[0] - h.from[0]) * t;
  a.z = h.from[1] + (h.to[1] - h.from[1]) * t;
  if (t >= 1) s.hugStep = null;
}
function startHug(s) {
  if (s.p.lift || s.a.lift) return;
  if (!s.wantHug || s.hug || s.hugStep || s.mode !== "talk") return;
  const p = s.p,
    a = s.a,
    dist = d(p, a);
  if (dist > 1.09 || Math.abs(a.speed) > 0.07 || p.speed > 0.04) return;
  const dir = angle(p, a);
  if (Math.cos(a.yaw - dir) < -0.992 && Math.cos(p.yaw - dir) > 0.992) {
    const target = hugTarget(p, a);
    if (!target) return;
    s.hug = {
      phase: "open",
      start: s.now,
      clock: 0,
      progress: 0,
      wrap: 0,
      lean: 0,
      response: 0,
      upper: 0,
      lower: 0,
      dir,
      gap: dist,
      origin: loc(a),
      target,
      travel: Math.max(1.03, (dist - 0.186) / 0.455),
      release: 0,
    };
    s.wantHug = 0;
    s.cue = "stay";
    s.cued = -10;
    s.pending = null;
  }
}
function updateHug(s, dt, prev) {
  const h = s.hug || s.nearPair,
    a = s.a,
    p = s.p;
  const walk = h.travel,
    closeAt = 0.38 + walk,
    holdAt = closeAt + 0.54;
  if (s.nearPair) h.armLevel = Math.max(0, (h.armLevel ?? 1) - dt * 1.06);
  else if (h.armLevel !== undefined) h.armLevel = Math.min(1, h.armLevel + dt * 1.06);
  if (!h.release) {
    h.clock = s.now - h.start;
    // One entry and exit even for repeated hugs. Relax the embrace briefly
    // between squeezes; never step away, reset the feet or replay the approach.
    const plan = s.hugIntent,
      age = Math.max(0, h.clock - holdAt);
    const cycle = plan?.mode === "stay" || plan?.mode === "hold";
    // Pause the squeeze, not the room clock or the embrace itself.
    if (h.squeezeTime == null) h.squeezeTime = cycle ? Math.max(0, age - dt) : 0;
    if (cycle) h.squeezeTime += Math.min(dt, age);
    const u = h.squeezeTime % 2.48;
    h.relax = soft((u - 0.87) / 0.82) * (1 - soft((u - 1.73) / 0.75));
    if (!s.nearPair && !plan?.held && age >= 4.8) {
      if (!s.pat) releaseHug(s);
      else if (plan?.mode === "once") stopInteraction(s, "hug");
    }
  }
  const out = h.release ? s.now - h.release : 0;
  if (h.release) {
    h.clock = Math.max(0, Math.min(h.last, holdAt) - out * 1.28);
    h.relax = (h.relax || 0) * Math.exp(-dt * 7);
  }
  const t = h.clock,
    k = soft((t - 0.38) / walk);
  h.phase = h.release
    ? "release"
    : t < 0.38
      ? "open"
      : t < closeAt
        ? "approach"
        : t < holdAt
          ? "fold"
          : "hold";
  h.upper = soft(t / 0.83);
  h.lower = soft((t - 0.33) / 0.86);
  h.wrap = soft((t - closeAt + 0.22) / 0.76);
  h.response = soft((t - closeAt - 0.01) / 0.55);
  h.lean = soft((t - closeAt + 0.55) / 0.87);
  h.progress = k;
  a.x = h.origin[0] + (h.target[0] - h.origin[0]) * k;
  a.z = h.origin[1] + (h.target[1] - h.origin[1]) * k;
  p.yaw = turn(p.yaw, h.dir, 1 - Math.exp(-dt * 10));
  a.yaw = turn(a.yaw, h.dir + Math.PI, 1 - Math.exp(-dt * 10));
  gait(a, prev, dt);
  if (h.release && h.clock <= 0) {
    s.hug = null;
    s.nearPair = null;
    s.cue = "stay";
    s.cued = s.now;
    if (h.after === "home" || h.after === "come") perform(s, h.after);
  }
}
export function contactRequest(text) {
  const t = text.trim().replace(/[，。？！!?,~～\s]+$/gu, "");
  if (
    /^(?:不要|停|停下|等一下|松开我?|放开我?|别抱了|停一下|别碰我|不要抱我|先放开|够了|取消)$/.test(
      t,
    )
  )
    return "release";
  if (
    /^(?:可以|能不能|能|请|可不可以|给我|来个|我想要|想要)?(?:抱抱我|抱我一下|抱我|抱抱|抱一抱|拥抱我|给我一个拥抱)(?:吗|嘛|好吗|可以吗|吧|呀|好不好)?$/.test(
      t,
    )
  )
    return "hug";
  return "";
}

export { offerHug, releaseHug, updateHug, alignHug, startHug };
