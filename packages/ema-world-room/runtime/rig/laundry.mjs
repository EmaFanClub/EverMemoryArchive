import { laundryProps } from "./laundry-parts.mjs";
import { linens, timing, spread as pegSpan } from "../scene/laundry-model.mjs";
import { V, PI, pitch, yaw, around, slerp, ease, pulse } from "./math.mjs";
import { reach } from "./service.mjs";

const view = Symbol.for("HD0.laundry.view");
const ceiling = 1.911,
  low = 0.537;
const mix = (a, b, t) => a + (b - a) * t;
const parked = {
  towel: [1.5, 1.28, -4.553],
  kitchen: [4.06, 0.803, -6.133],
  mat: [0.77, 0.014, -5.6],
  shirt: [1.5, 0.72, -4.576],
};
const bottom = (p, y) => V(6.765, y - 0.018, -p.slot);
const pass = (p) => Math.min(0.088, p.width * 0.192);
function lean(g, k, tilt, forward, lower = 0) {
  g.hip.copy(around(g.hip, g.q, 0, -lower * k, forward * k));
  g.spine = slerp(g.spine, g.q.clone().multiply(pitch(tilt)), k);
  g.head = slerp(g.head, g.q.clone().multiply(pitch(tilt * 1.18 + 0.09)), k);
  g.low = Math.max(g.low || 0, k * (lower ? 0.72 : 0.19));
}
function hold(g, pt, k, d, spin = 0) {
  for (const [i, sign] of [1, -1].entries()) {
    const target = around(pt, g.q, d * sign, spin * sign, 0.003);
    reach(g, i, target, k, 0.81);
  }
}
const lap = (g) => around(g.hip, g.q, 0, 0.092, 0.182);
function lineHeight(v) {
  if (!v) return ceiling;
  if (v.phase === "lower") return mix(ceiling, low, ease(0.16, 2.03, v.t));
  if (v.phase === "raise") return mix(low, ceiling, ease(0.12, 2.06, v.t));
  if (["clip", "unclip", "fold"].includes(v.phase)) return low;
  return ceiling;
}
// Lift from the measured corners of the home fixture. Reverse to return.
// The upper bath hook is not reachable by Snow: slide a short soft jaw
// under the hem and draw it down, rather than stretching a shoulder.
function pickup(kit, g, p, f, v) {
  const t = v.phase === "lift" ? v.t : timing.put - v.t;
  const mat = p.id === "mat",
    towel = p.id === "towel",
    k = pulse(0.01, 1, 1.58, 3.21, t);
  const move = ease(1.11, 2.94, t),
    holdOn = ease(0.12, 1.04, t);
  lean(g, k, mat ? 0.94 : towel ? -0.103 : 0.292, mat ? 0.097 : 0.054, mat ? 0.233 : 0);
  f.visible = t > 1.1;
  f.fold = move;
  const home = V(...parked[p.id]);
  const carry = lap(g);
  f.point = home.clone().lerp(carry, move);
  f.point.y += Math.sin(PI * move) * (mat ? 0.112 : 0.059);
  if (mat) f.point.x += 0.122 * Math.sin(PI * move);
  if (towel) f.point.z -= 0.175 * Math.sin(PI * move);
  f.q = slerp(mat ? pitch(-PI / 2) : yaw(towel || p.id === "shirt" ? 0 : PI), g.q, move);
  f.flat = mat ? 1 - move : 0;
  const aim = around(g.hip, g.q, 0, mat ? -0.04 : towel ? 0.235 : 0.187, mat ? 0.127 : 0.206).lerp(
    carry,
    move,
  );
  hold(g, aim, holdOn, pass(p));
  if (holdOn > 0.01 && move < 1) {
    const hand = g.arms[0].p;
    const target = mat ? V(1.038, 0.02, -5.39) : home.clone().add(V(0, towel ? -0.074 : -0.04, 0));
    const tip = target.lerp(f.point, move).lerp(hand, 1 - holdOn);
    kit.line(hand, tip);
    kit.claw(tip, tip.clone().lerp(hand, 0.12));
  }
}
function rinse(kit, g, p, f, v) {
  const kitchen = p.id === "kitchen",
    wash = v.phase === "scrub",
    t = v.t;
  const k = wash ? ease(0, 0.96, t) : 1 - ease(1.72, 2.84, t);
  const scrub = wash ? pulse(0.86, 1.42, 5.38, 6.66, t) : 0;
  const squeeze = wash ? 0 : pulse(0.04, 0.76, 1.81, 2.62, t);
  const rub = Math.sin(6 * t) * scrub;
  lean(g, k, 0.313, 0.063);
  const sink = kitchen ? V(3.366, 0.577, -6.02) : V(0.578, 0.577, -5.008);
  const joint = kitchen ? V(3.39, 1.06, -6.15) : V(0.366, 1.12, -5.14);
  const start = kitchen ? V(3.38, 1.03, -6.59) : V(0.149, 1.006, -5);
  const outlet = around(sink, g.q, -0.047, 0.228, 0.061);
  kit.tub.visible = kit.feed.visible = k > 0.003;
  kit.tub.position.copy(sink);
  kit.tub.quaternion.copy(g.q);
  kit.tub.scale.setScalar(k);
  kit.hose[0](start, start.clone().lerp(joint, k));
  const spout = start.clone().lerp(outlet, k);
  kit.hose[1](start.clone().lerp(joint, k), spout);
  kit.tip.position.copy(spout);
  kit.jet(v.tap ? spout : null, around(spout, g.q, 0, -0.267, 0));
  kit.surface.position.y = -0.101 + 0.075 * (wash ? ease(0.86, 1.8, t) : 1 - ease(0, 1.7, t));
  kit.foamPuffs.forEach((b, i) => {
    const a = i * 2.41 + 0.16 * rub;
    b.position.set(Math.cos(a) * 0.115, 0.005, Math.sin(a) * 0.096);
    b.scale.setScalar(scrub);
  });
  f.point = lap(g).lerp(
    around(sink, g.q, rub * 0.036, 0.029 + 0.015 * rub + 0.106 * squeeze, -0.036),
    k,
  );
  f.q = g.q.clone();
  f.spin = 1.65 * Math.sin(t * 5) * squeeze + 0.36 * rub;
  hold(g, f.point, 1, pass(p) - 0.016 * squeeze, 0.028 * rub + 0.036 * squeeze * Math.sin(t * 5));
}
function use(kit, g, p, f, t) {
  const k = pulse(0, 1.04, 3.56, timing.work, t);
  const mat = p.id === "mat",
    kitchen = p.id === "kitchen",
    wave = Math.sin(5 * t);
  lean(g, k, mat ? 0.91 : kitchen ? 0.28 : 0.11, mat ? 0.083 : 0.046, mat ? 0.224 : 0);
  const target = mat
    ? V(0.91 + 0.082 * wave, 0.035, -5.38 + 0.076 * Math.sin(3 * t))
    : kitchen
      ? V(3.734 + 0.04 * wave, 0.903, -6.231 + 0.022 * Math.sin(4 * t))
      : around(g.hip, g.q, 0.042 * wave, 0.167, 0.192);
  f.point = lap(g).lerp(target, k);
  if (kitchen) {
    // Raise on the near side first. The front fascia is solid, and the
    // cloth belongs on the free prep strip, not under a pot or a bowl.
    f.point.z = mix(lap(g).z, target.z, ease(0.6, 1, k));
    f.point.y += 0.086 * Math.sin(k * PI);
  }
  if (kitchen || mat) f.flat = k;
  f.q = slerp(g.q, kitchen ? yaw(PI) : g.q, k).multiply(
    pitch((mat || kitchen ? -PI * 0.5 : 0) * k),
  );
  f.spin = 0.17 * k * wave;
  const grip = lap(g).lerp(around(g.hip, g.q, 0, mat ? -0.03 : 0.182, mat ? 0.142 : 0.185), k);
  if (mat || kitchen) {
    hold(g, grip, 1, pass(p));
    if (k > 0.02) {
      const hinge = kitchen
        ? grip.clone().lerp(V(3.765, 0.967, -6.071), ease(0, 0.59, k))
        : f.point;
      kit.line(grip, hinge);
      if (kitchen) kit.joint(hinge, f.point);
      kit.claw(grip, grip.clone().lerp(hinge, 0.23));
    }
  } else hold(g, f.point, 1, pass(p), 0.042 * wave * k);
}
function fasten(g, p, f, v) {
  const take = v.phase === "unclip",
    t = take ? timing.unclip - v.t : v.t,
    span = take ? timing.unclip : timing.clip;
  const k = ease(0.05, span * 0.71, t);
  const kHand = 1 - ease(span * 0.74, span, t);
  lean(g, k * kHand, 0.156, 0.051);
  const point = bottom(p, low);
  f.point = lap(g).lerp(point, k);
  f.q = g.q.clone().slerp(yaw(PI / 2), k);
  f.fold = take ? 0 : 1 - ease(0.02, span * 0.71, t);
  f.point.y += Math.sin(PI * k) * 0.078;
  const spread = mix(take ? Math.min(0.106, pegSpan(p)) : pass(p), pegSpan(p), k);
  hold(g, f.point, kHand, spread, 0.011 * Math.sin(t * 4));
}
function chore(kit, p, f, g, v) {
  const phase = v.phase,
    t = v.t;
  f.visible = true;
  f.fold = 1;
  f.q = g.q.clone();
  if (phase === "lift" || phase === "put") pickup(kit, g, p, f, v);
  else if (phase === "scrub" || phase === "wring") rinse(kit, g, p, f, v);
  else if (phase === "work") use(kit, g, p, f, t);
  else if (phase === "clip" || phase === "unclip") fasten(g, p, f, v);
  else if (phase === "fold") {
    const k = ease(0.16, 3.17, t),
      wrap = Math.sin(k * PI);
    lean(g, wrap, 0.205, 0.029);
    f.point = around(lap(g), g.q, 0, 0.074 * wrap, 0.03 * wrap);
    f.fold = k;
    hold(g, f.point, 1, mix(Math.min(0.106, pegSpan(p)), pass(p), k), 0.038 * wrap);
  } else if (v.held) {
    f.point = lap(g);
    hold(g, f.point, 1, pass(p));
  }
  if (phase === "lower" || phase === "raise") {
    const u = phase === "lower" ? 1 - ease(0, 2.04, t) : ease(0, 2.06, t);
    const k = pulse(0, 0.32, 1.88, 2.23, t);
    g.head = slerp(g.head, g.q.clone().multiply(pitch(-0.87 * u + 0.115)), k);
    if (!v.held) reach(g, 0, around(g.hip, g.q, 0.103, 0.179, 0.21), 0.82 * k);
  }
}
export function createLaundry(stage) {
  let kit;
  return (s, poses) => {
    globalThis[view] = null;
    if (!kit) {
      const room = stage.parent?.getObjectByName("HD0");
      if (!room) return;
      kit = laundryProps(stage, room);
    }
    const l = s.laundry,
      active = l?.job;
    kit.tub.visible = kit.feed.visible = false;
    kit.line(null);
    kit.joint(null);
    kit.claw(null);
    kit.damp.visible = l?.floor > 0.01;
    if (kit.damp.visible) kit.damp.scale.set(0.228 * l.floor, 0.126 * l.floor, 1);
    for (const p of linens) {
      const a = l?.items[p.id],
        wet = a?.wet || 0,
        v = active?.id === p.id ? active : null;
      const part = kit.sets[p.id],
        height = lineHeight(v);
      part.place(height);
      const f = {
        visible: a?.at === "line",
        point: bottom(p, height),
        q: yaw(PI / 2),
        spin: 0,
        fold: 0,
        flat: 0,
      };
      if (v) {
        const w = v.maker ? s.a : s.p;
        globalThis[view] = {
          phase: v.phase,
          id: v.id,
          x: w.x,
          z: w.z,
          slot: p.slot,
          height,
          at: v.destination,
        };
        if (v.held || ["lift", "put", "clip", "unclip"].includes(v.phase))
          chore(kit, p, f, poses[v.maker], v);
        else if (["lower", "raise"].includes(v.phase)) {
          const g = poses[v.maker];
          const temp = {};
          chore(kit, p, temp, g, v);
        }
      }
      // The visitor's shirt has no baked duplicate. The same shaped mesh
      // lives on the bath hook, in the hands, or on its own balcony clips.
      if (p.id === "shirt" && !f.visible) {
        f.visible = true;
        f.point = V(...parked.shirt);
        f.q = yaw(0);
        f.fold = 0;
      }
      part.home.visible = !f.visible;
      part.cloth.visible = !!f.visible;
      if (!f.visible) {
        for (const m of part.home.children)
          m.material.color.copy(m.userData.tint).multiplyScalar(1 - wet * 0.31);
        continue;
      }
      part.cloth.position.copy(f.point);
      part.cloth.quaternion.copy(f.q);
      const wind = a?.at === "line" ? (l.air ? 1 : 0.42) : 0.06;
      part.shape(f.fold, wind, s.now, wet, f.spin, f.flat);
    }
  };
}
