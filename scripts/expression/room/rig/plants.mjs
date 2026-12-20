import { potFor, spans, moistureAt } from "../scene/plant-layout.mjs";
import { V, PI, arm, yaw, pitch, blend, around, slerp, ease, pulse } from "./math.mjs";
import { createKit, dressPlants, home, tip, grip } from "./plant-parts.mjs";

const view = Symbol.for("HD0.plants.view");
const faceJet = Math.atan2(-tip.x, tip.z);
const spigot = V(3.38, 1.03, -6.59);
const hand = (g, i, pos, weight, curl = 0.58, down = 0) => {
  const s = i ? -1 : 1;
  g.arms[i] = blend(
    g.arms[i],
    arm(
      g.q,
      s,
      pos,
      -0.29 * s,
      -down,
      0.88,
      V(0.82 * s, -0.82, -0.61),
      V(0.8 * s, 0.7, 0.14),
      curl,
    ),
    weight,
  );
};
function look(g, q, weight, tilt, push = 0, lower = 0, lean = 0) {
  if (weight <= 0) return;
  g.hip.copy(around(g.hip, q, 0, -lower * weight, push * weight));
  g.q = slerp(g.q, q, weight);
  g.spine = slerp(g.spine, q.clone().multiply(pitch(lean || tilt * 0.4)), weight);
  g.head = slerp(g.head, q.clone().multiply(pitch(tilt)), weight);
  g.low = 0.34 * weight;
}
// Raise the elbow of the telescopic tool on our side of the furniture
// before extending its crook over the edge. HD0: desk z=-.75, shelf x=.32.
function overEdge(p, hand, target, k) {
  const elbow = p.id === "desk" ? V(target.x, 0.927, -0.843) : V(0.421, 1.817, target.z);
  const top = hand.clone().lerp(elbow, ease(0, 0.55, k));
  const advance = ease(0.46, 1, k);
  const end = top.clone().lerp(target, advance);
  end.y += Math.sin(advance * PI) * 0.079;
  const mid = top.clone().lerp(end, 0.86);
  mid.y += 0.114 * advance;
  return { top, mid, end };
}
function inspect(set, v, item, p, g) {
  const t = v.t,
    clean = v.phase === "wipe",
    k = pulse(0, 0.93, spans[v.phase] - 0.92, spans[v.phase], t);
  const q = yaw(p.aim),
    high = p.id === "shelf",
    desk = p.id === "desk";
  const tilt = high ? -0.57 : desk ? -0.09 : clean ? -0.24 : 0.67;
  look(g, q, k, tilt, p.wand ? 0 : 0.038, clean || p.wand ? 0 : 0.048, high ? -0.058 : 0);
  const i = p.hand,
    sign = i ? -1 : 1;
  const reach = around(
    g.hip,
    q,
    sign * 0.089,
    high ? 0.274 : desk ? 0.289 : clean ? 0.236 : 0.078,
    high ? 0.163 : desk ? 0.105 : 0.184,
  );
  const end = V(...(clean ? p.leaf : p.water));
  if (clean) {
    const a = (p.wand ? 0.026 : 0.054) * Math.sin(5.15 * t);
    end.add(around(V(), q, a, 0.012 + 0.005 * Math.sin(10.3 * t), 0.019 * Math.sin(3.1 * t)));
    if (high) end.y += 0.055 * Math.cos(3 * t);
    if (!high && !desk) reach.lerp(end, 0.62).add(V(0, -0.026, 0));
    g.smile = 0.39 * k;
  } else end.y -= 0.009;
  hand(g, i, reach, k, 0.66, clean ? 0.31 : 0.58);
  const extend = ease(0.23, 0.91, k);
  const h = g.arms[i].p;
  const bend = desk || (high && !clean) ? overEdge(p, h, end, extend) : null;
  set.instrument(h, end, clean, desk, item.wet >= moistureAt, extend, bend);
}
function pickup(set, v, g) {
  // Reverse the same squat for setting down. Both feet stay on the balcony.
  const u = v.phase === "lift" ? v.t : spans.park - v.t;
  const bend = pulse(0, 0.87, 1.03, 2.15, u),
    take = ease(0.94, 2.11, u);
  const q = yaw(0);
  look(g, q, bend, 0.96, 0.092, 0.233, 0.954);
  const can = set.can,
    carry = around(g.hip, q, 0.134, -0.095, 0.184);
  can.position.copy(home).lerp(carry, take);
  can.position.y += 0.093 * Math.sin(take * PI);
  can.quaternion.identity().slerp(yaw(faceJet + 0.47), take);
  hand(
    g,
    0,
    around(can.position, can.quaternion, ...grip.toArray()),
    ease(0.07, 0.86, u),
    0.89,
    0.75,
  );
  hand(g, 1, around(g.hip, q, -0.109, -0.035, 0.157), bend, 0.26, 0.98);
}
function transport(set, v, g, w, p, now) {
  const can = set.can,
    q = yaw(w.yaw),
    u = v.t;
  const fill = v.phase === "fill",
    pour = v.phase === "pour";
  const work = fill
    ? pulse(0, 1.05, 3.41, spans.fill, u)
    : pour
      ? pulse(0, 1.24, 3.44, spans.pour, u)
      : 0;
  const high = p.id === "shelf";
  const tilt = p.wand && pour ? (high ? -0.57 : -0.114) : 0.46;
  const lift = pour && p.id === "balcony";
  look(g, q, work, tilt, lift ? 0.079 : 0.035, 0, high && pour ? 0.02 : 0.158);
  can.position.copy(around(g.hip, q, 0.134, -0.095, 0.184));
  can.quaternion.copy(q).multiply(yaw(faceJet + 0.47));
  if (fill) {
    const lid = V(3.289, 0.555, -5.877);
    const destination = lid.clone().add(V(0, -0.097, 0));
    can.position.lerp(destination, work);
    const to = V(lid.x, 0.777, lid.z);
    const nozzle = spigot.clone().lerp(to, work);
    set.spout.visible = work > 0;
    set.pipe(spigot, V(3.38, 1.135, -6.177), V(3.32, 1.066, -5.968), nozzle);
    set.nozzle(nozzle, nozzle.clone().add(V(0, 0.056, 0)));
    hand(g, 1, V(3.31, 0.818, -5.866), work, 0.72);
    if (v.tap) set.water(nozzle, lid, now, 0.022);
  }
  if (pour) {
    const soil = V(...p.water);
    const sweep = p.wand ? 0.004 : 0.026;
    soil.add(around(V(), q, sweep * Math.sin(3.46 * u), 0.002, sweep * 0.43 * Math.cos(3.46 * u)));
    let from;
    if (!p.wand) {
      // Aim the original metal lip at the soil, not through the trunk.
      const angle = 1.065 * pulse(0.58, 1.36, 3.28, 4.14, u);
      const d = around(soil, q, 0.09, 0.224, -0.224);
      const rz = Math.atan2(soil.x - d.x, soil.z - d.z);
      const orient = yaw(rz).multiply(pitch(angle)).multiply(yaw(faceJet));
      can.position.lerp(d, work);
      can.quaternion.slerp(orient, work);
      from = around(can.position, can.quaternion, ...tip.toArray());
      hand(g, 1, around(can.position, can.quaternion, -0.032, -0.004, -0.069), work, 0.49, 0.22);
    } else {
      // A narrow trigger wand for the small pot and high shelf. Its crook
      // comes over the edge from above, never through the side of the shelf.
      const pos = around(g.hip, q, -0.072, high ? 0.27 : 0.235, high ? 0.177 : 0.081);
      hand(g, 1, pos, work, 0.74);
      const h = g.arms[1].p;
      const outlet = around(can.position, can.quaternion, ...tip.toArray());
      const length = ease(0.04, 0.96, work);
      const { top, mid, end } = overEdge(p, h, soil.clone().add(V(0, 0.091, 0)), length);
      from = end;
      set.wand.visible = work > 0.018;
      set.feed(outlet, outlet.clone().add(V(0, -0.076, 0.026)), h.clone().add(V(0, -0.081, 0)), h);
      set.extension(h, top);
      set.hook(top, mid, from);
    }
    if (v.pouring) set.water(from, soil, now, p.wand ? 0.011 : 0.041);
  }
  hand(g, 0, around(can.position, can.quaternion, ...grip.toArray()), 1, 0.89, 0.75);
}
export function createPlantRig(stage) {
  let set;
  return function plants(s, poses) {
    const v = s.plants?.job;
    globalThis[view] = null;
    if (!set) {
      const room = stage.parent?.getObjectByName("HD0");
      if (!room) return;
      set = createKit(stage, room);
      globalThis[Symbol.for("HD0.plants.mesh")] = set.o;
    }
    const { tool, spout, wand, jet, can } = set;
    for (const part of [tool, spout, wand, jet]) part.visible = false;
    can.position.copy(home);
    can.quaternion.identity();
    dressPlants(set, s.plants, v, s.now);
    if (!v) return;
    const g = poses[v.maker],
      w = v.maker ? s.a : s.p,
      p = potFor(v.id);
    const phase = v.phase;
    globalThis[view] = { x: w.x, z: w.z, id: p.id, phase, t: v.t, maker: v.maker };
    if (phase === "test" || phase === "wipe") inspect(set, v, s.plants.pots[p.id], p, g);
    else if (phase === "lift" || phase === "park") pickup(set, v, g);
    else if (v.held) transport(set, v, g, w, p, s.now);
  };
}
