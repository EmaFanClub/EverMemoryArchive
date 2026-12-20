import * as T from "three";
import { sinkX as x, footstool as f } from "../scene/stool.mjs";
import { V, PI, ease } from "./math.mjs";
import { add, detach, localGeometry } from "./prop-parts.mjs";
import { rests } from "./meal-set.mjs";
import { sockets } from "./stool.mjs";

export const perches = sockets.map((p) => p.clone().add(V(x - f.x, 0, 0)));
export const racks = [-1, 1].map((d) => V(x + d * 0.178, 0.924, -6.215));
export const pad = V(x, 0.896, -6.194);
const ceramic = (color) => new T.MeshStandardMaterial({ color, roughness: 0.56 });
const box = (g, m, a, b, c, v) => add(g, new T.BoxGeometry(a, b, c), m, v);
const bead = (g, m, r, v) => add(g, new T.SphereGeometry(r, 10, 7), m, v);
function group(parent, id) {
  const o = new T.Group();
  o.name = "HD0.wash." + id;
  parent.add(o);
  return o;
}
function rod(parent, material, radius) {
  const o = add(parent, new T.CylinderGeometry(radius, radius, 1, 12), material, V());
  const up = V(0, 1, 0);
  return (a, b) => {
    o.visible = !!a;
    if (!a) return;
    o.position.copy(a).lerp(b, 0.5);
    o.scale.y = a.distanceTo(b);
    o.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
  };
}
// Unbatch only the original two-tone sponge. On remount, respect every
// other mask. Position it on the near lip, in reach of either working hand.
function sponge(parent, room) {
  const o = group(parent, "sponge");
  const center = V(3.145, 0.894, -6.73);
  for (const mesh of room?.children ?? []) {
    if (!["M_SpongeG", "M_SpongeY"].includes(mesh.material?.name)) continue;
    const g = mesh.geometry,
      a = g.attributes.position,
      ids = [],
      skip = new Set();
    for (let i = 0; i < a.count; i += 3) {
      if (
        Math.abs(a.getX(i) - center.x) > 0.05 ||
        Math.abs(a.getZ(i) - center.z) > 0.035 ||
        Math.abs(a.getY(i) - center.y) > 0.02
      )
        continue;
      skip.add(i);
      ids.push(i, i + 1, i + 2);
    }
    if (!ids.length) continue;
    detach(g, skip);
    add(o, localGeometry(g, ids, center), mesh.material, V());
  }
  if (!o.children.length) {
    box(o, ceramic(0xeab85b), 0.09, 0.019, 0.059, V(0, -0.004, 0));
    box(o, ceramic(0x448574), 0.088, 0.008, 0.058, V(0, 0.009, 0));
  }
  o.scale.set(0.76, 0.92, 0.77);
  o.position.copy(pad);
  return o;
}
export function drainer(set, room) {
  const root = group(set.root, "sink");
  const stool = set.stool.clone(true);
  stool.traverse((o) => {
    if (o.name) o.name = o.name.replace("HD0.meal.", "HD0.wash.");
  });
  root.add(stool);
  const steel = ceramic(0x9db9c2),
    oak = ceramic(0xb27246),
    green = ceramic(0x356263),
    cream = ceramic(0xffe5bd);
  for (const [i, pt] of racks.entries()) {
    const rack = group(root, "rack" + i);
    rack.position.copy(pt);
    for (const d of [-1, 1]) {
      box(rack, green, 0.128, 0.009, 0.012, V(0, -0.039, d * 0.046));
      box(rack, oak, 0.01, 0.049, 0.081, V(d * 0.056, -0.015, 0));
    }
    for (let k = -2; k <= 2; k++) box(rack, oak, 0.012, 0.009, 0.112, V(k * 0.021, -0.03, 0));
    for (const d of [-1, 1]) box(rack, steel, 0.006, 0.041, 0.006, V(d * 0.031, -0.012, -0.049));
  }
  const brush = sponge(root, room);
  const cloth = group(root, "cloth");
  const linen = ceramic(0x67bcaf);
  box(cloth, linen, 0.071, 0.009, 0.071, V());
  for (const d of [-1, 1]) {
    box(cloth, cream, 0.0712, 0.0095, 0.005, V(0, 0, d * 0.024));
    const edge = add(
      cloth,
      new T.CylinderGeometry(0.0045, 0.0045, 0.071, 8),
      linen,
      V(0.035 * d, 0, 0),
    );
    edge.rotation.x = PI / 2;
  }
  const speck = ceramic(0xc76438),
    crumbs = rests.map((pt, i) => {
      const g = group(root, "crumb" + i);
      g.position.copy(pt);
      for (let j = 0; j < 5; j++)
        bead(
          g,
          j % 2 ? cream : speck,
          0.004 + 0.0005 * j,
          V(0.039 * Math.cos(2 * j), -0.021, 0.04 * Math.sin(2 * j)),
        ).scale.y = 0.39;
      return g;
    });
  const soap = group(root, "foam"),
    suds = new T.MeshStandardMaterial({ color: 0xe1f9ff, transparent: true, opacity: 0.86 });
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4,
      r = 0.019 + (0.018 * (i % 3)) / 2;
    bead(
      soap,
      suds,
      0.007 + (0.004 * (i % 4)) / 3,
      V(Math.cos(a) * r, 0.015 + 0.004 * (i % 4), Math.sin(a) * r),
    );
  }
  const stream = group(root, "stream");
  const water = new T.MeshBasicMaterial({ color: 0x97dcff, transparent: true, opacity: 0.75 });
  const jet = rod(stream, water, 0.0046);
  const drops = Array.from({ length: 10 }, () => bead(stream, water, 0.0027, V()));
  // Extend a small pull-out spout from the measured HD0 outlet, above the basin,
  // not the drinking dispenser. No room geometry or source asset is replaced.
  const origin = V(x, 1.03, -6.59),
    nozzle = group(root, "spray");
  add(nozzle, new T.CylinderGeometry(0.016, 0.013, 0.044, 20), steel, V(0, 0.022, 0));
  add(nozzle, new T.CylinderGeometry(0.0135, 0.0135, 0.006, 20), green, V(0, 0.003, 0));
  const hose = rod(root, steel, 0.009);
  const setDrawer = (u) => {
    const k = ease(0.39, 1, u);
    stool.visible = k > 0;
    stool.position.set(x, 0, -f.start - 0.485 * (1 - k));
    nozzle.position.copy(origin).lerp(V(x, 1.118, -6.321), k);
    nozzle.visible = k > 0;
    hose(k ? origin : null, nozzle.position.clone().add(V(0, 0.032, 0)));
  };
  const flow = (to, t) => {
    stream.visible = !!to;
    if (!to) return;
    jet(nozzle.position, to);
    drops.forEach((o, i) => {
      const u = (t * 3.2 + i * 0.31) % 1,
        a = i * 2.4;
      o.position
        .copy(to)
        .add(
          V(
            0.053 * u * Math.cos(a),
            0.023 * Math.sin(PI * u) - 0.035 * u * u,
            0.038 * u * Math.sin(a),
          ),
        );
    });
  };
  return { setDrawer, brush, soap, cloth, crumbs, flow };
}
