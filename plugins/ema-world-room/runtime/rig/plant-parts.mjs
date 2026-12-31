import * as T from "three";
import { plots } from "../scene/plant-layout.mjs";
import { PI, V, Y } from "./math.mjs";
import { add, detach, localGeometry } from "./prop-parts.mjs";

// The balcony is 15 cm lower. These are points on HD0's galvanized
// watering can relative to its centre, not a second can or a new model.
export const home = V(6.45, -0.05, -0.36);
export const grip = V(0.014, 0.165, -0.004);
export const tip = V(-0.226, 0.14, 0.082);
const mat = (color, props = {}) => new T.MeshStandardMaterial({ color, roughness: 0.51, ...props });
function child(parent, name) {
  const o = new T.Group();
  o.name = "HD0.plants." + name;
  parent.add(o);
  return o;
}
function line(o, m, r) {
  const mesh = add(o, new T.CylinderGeometry(r, r, 1, 9), m, V());
  return (a, b) => {
    mesh.visible = !!a;
    if (!a) return;
    const d = b.clone().sub(a);
    mesh.position.copy(a).lerp(b, 0.5);
    mesh.scale.y = d.length();
    mesh.quaternion.setFromUnitVectors(Y, d.normalize());
  };
}
function tube(g, m, r, n) {
  const rods = Array.from({ length: n }, () => line(g, m, r));
  return (...pts) => {
    const path = new T.CatmullRomCurve3(pts);
    let prev = pts[0];
    rods.forEach((f, i) => {
      const next = path.getPoint((i + 1) / n);
      f(prev, next);
      prev = next;
    });
  };
}
function fixtures(o, room) {
  const cans = child(o, "can");
  cans.position.copy(home);
  const crops = plots.map((p) => ({
    p,
    base: V(...p.soil),
    leaf: child(o, p.id + ".leaf"),
    soil: child(o, p.id + ".soil"),
  }));
  for (const crop of crops) {
    crop.leaf.position.copy(crop.base);
    crop.soil.position.copy(crop.base);
  }
  for (const mesh of room.children) {
    const name = mesh.material?.name;
    if (!/^M_(Galvanized|Monstera|Pothos|Succulent|Soil)$/.test(name)) continue;
    const g = mesh.geometry,
      a = g.attributes.position,
      skip = new Set(),
      sets = new Map();
    for (let i = 0; i < a.count; i += 3) {
      const x = a.getX(i),
        z = a.getZ(i);
      let dst;
      if (name === "M_Galvanized") {
        if (x < 6.18 || x > 6.56 || z < -0.47 || z > -0.25) continue;
        dst = cans;
      } else {
        const c = crops.find(
          ({ base, p }) => Math.hypot(x - base.x, z - base.z) < (p.wand ? 0.31 : 1.15),
        );
        if (!c) continue;
        dst = name === "M_Soil" ? c.soil : c.leaf;
      }
      if (!sets.has(dst)) sets.set(dst, []);
      sets.get(dst).push(i, i + 1, i + 2);
      skip.add(i);
    }
    for (const [group, ids] of sets) {
      const m = mesh.material.clone();
      const part = add(group, localGeometry(g, ids, group.position), m, V());
      part.userData.tint = m.color.clone();
    }
    // Keep vertex buffers untouched and only mask the original triangles.
    // A new rig can reconstruct the same parts from the full attributes.
    detach(g, skip);
  }
  return { can: cans, crops };
}
export function createKit(stage, room) {
  const o = child(stage, "garden"),
    { can, crops } = fixtures(o, room);
  const green = mat(0x448e79),
    brass = mat(0xdcb872),
    steel = mat(0xa6bab6),
    white = mat(0xffecc9),
    aqua = mat(0x89e9f4, {
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      emissive: 0x285c67,
    });
  const spout = child(o, "hose"),
    pipe = tube(spout, steel, 0.007, 15),
    nozzle = line(spout, green, 0.017);
  const wand = child(o, "wand"),
    feed = tube(wand, green, 0.005, 9),
    extension = line(wand, brass, 0.008),
    hook = tube(wand, brass, 0.008, 8);
  const jet = child(o, "jet"),
    flow = line(jet, aqua, 0.006);
  const drops = Array.from({ length: 9 }, () =>
    add(jet, new T.SphereGeometry(0.004, 6, 5), aqua, V()),
  );
  function water(from, to, t, wide) {
    if (!from) {
      jet.visible = false;
      return;
    }
    jet.visible = true;
    flow(from, to);
    for (const [i, b] of drops.entries()) {
      const u = (t * 3.69 + 0.42 * i) % 1;
      b.position
        .copy(to)
        .add(
          V(Math.cos(i * 2.41) * u * wide, 0.038 * Math.sin(u * PI), Math.sin(i * 2.41) * u * wide),
        );
    }
  }
  const tool = child(o, "tool"),
    shaft = line(tool, brass, 0.005),
    handle = line(tool, green, 0.013);
  const neck = child(tool, "crook");
  const bendRod = tube(neck, brass, 0.005, 10);
  const wipe = child(tool, "cloth");
  const fabric = add(wipe, new T.SphereGeometry(1, 14, 10), white, V());
  fabric.scale.set(0.059, 0.014, 0.042);
  const band = add(wipe, new T.SphereGeometry(1, 14, 10), green, V(0.023, 0.002, 0));
  band.scale.set(0.008, 0.014, 0.039);
  const meter = add(tool, new T.SphereGeometry(0.019, 10, 7), green, V());
  const saved = mat(0x96d9a2),
    dry = mat(0xf2b85f);
  function instrument(hand, point, clean, small, damp, k, bend) {
    tool.visible = k > 0.001;
    if (!tool.visible) return;
    const end = bend?.end ?? hand.clone().lerp(point, k),
      top = bend?.top ?? end,
      shaftEnd = hand.clone().lerp(top, 0.27);
    neck.visible = !!bend;
    if (bend) bendRod(top, bend.mid, end);
    shaft(shaftEnd, top);
    handle(hand, shaftEnd);
    meter.visible = !clean;
    meter.position.copy(shaftEnd);
    meter.material = damp ? saved : dry;
    wipe.visible = clean;
    wipe.position.copy(end);
    wipe.scale.setScalar((small ? 0.52 : 1) * k);
    wipe.rotation.z = small ? 0.57 : 0.12;
  }
  return {
    o,
    can,
    crops,
    spout,
    pipe,
    nozzle,
    wand,
    feed,
    extension,
    hook,
    jet,
    water,
    tool,
    instrument,
  };
}
export function dressPlants(set, data, active, now) {
  for (const { p, leaf, soil } of set.crops) {
    const item = data?.pots[p.id];
    const wet = item?.wet ?? (p.id === "desk" ? 0.78 : 0),
      dust = item?.dust ?? 0.87;
    for (const mesh of soil.children)
      mesh.material.color.copy(mesh.userData.tint).multiplyScalar(1 - 0.66 * wet);
    for (const mesh of leaf.children) {
      mesh.material.color.copy(mesh.userData.tint).multiplyScalar(1.13 - 0.24 * dust);
      mesh.material.color.r *= 1 + dust * 0.27;
    }
    const t = active?.id === p.id ? active.t : 0;
    const k = t && active.phase === "wipe" ? Math.sin(Math.PI * Math.min(1, t / 4.4)) : 0;
    leaf.rotation.z =
      0.002 * Math.sin(now * 1.44 + p.soil[0]) + k * (p.wand ? 0.033 : 0.016) * Math.sin(t * 6);
    leaf.rotation.x = 0.009 * k * Math.cos(t * 5.2);
  }
}
