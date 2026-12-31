import * as T from "three";
import { V, PI } from "./math.mjs";
// Mask movable faces without resetting other prop masks on a hot remount.
export function detach(g, skip) {
  const a = g.attributes.position,
    keep = [];
  if (skip.size) {
    const old = g.index;
    for (let k = 0; k < (old?.count ?? a.count); k += 3) {
      const i = old ? old.getX(k) : k;
      if (!skip.has(i)) keep.push(i, old ? old.getX(k + 1) : k + 1, old ? old.getX(k + 2) : k + 2);
    }
    // Do not disturb other object masks, including a hot remount.
    if (keep.length !== g.index?.count) g.setIndex(keep);
  }
}
export function localGeometry(g, indices, origin) {
  const shape = new T.BufferGeometry();
  // Copy the selected vertices into small, local draw buffers. Never copy
  // the whole room's position attribute for a movable teacup.
  for (const key of ["position", "normal", "uv"]) {
    const a = g.attributes[key];
    if (!a) continue;
    const ar = [];
    for (const idx of indices) {
      ar.push(
        a.getX(idx) - (key === "position" ? origin.x : 0),
        a.getY(idx) - (key === "position" ? origin.y : 0),
      );
      if (a.itemSize === 3) ar.push(a.getZ(idx) - (key === "position" ? origin.z : 0));
    }
    shape.setAttribute(key, new T.Float32BufferAttribute(ar, a.itemSize));
  }
  if (!shape.attributes.normal) shape.computeVertexNormals();
  return shape;
}
export function vapour(parent, count) {
  const g = new T.Group();
  parent.add(g);
  for (let i = 0; i < count; i++) {
    const strand = add(
      g,
      new T.SphereGeometry(1, 7, 5),
      new T.MeshBasicMaterial({
        color: 0xfff6e9,
        transparent: true,
        depthWrite: false,
        opacity: 0,
      }),
      V(),
    );
    strand.renderOrder = 2;
  }
  return (strength, time, y) => {
    g.visible = strength > 0.001;
    if (!g.visible) return;
    for (const [i, o] of g.children.entries()) {
      const u = (0.61 * time + i / count) % 1;
      o.position.set(
        0.009 * Math.sin(time * 2 + i * 0.8 + 5 * u),
        y + 0.098 * u,
        0.006 * Math.cos(6 * u + i),
      );
      o.scale.set(0.004 + 0.006 * u, 0.014 + 0.01 * u, 0.004 + 0.006 * u);
      o.material.opacity = 0.138 * strength * Math.sin(PI * u);
    }
  };
}
export function add(parent, geo, mat, at) {
  const o = new T.Mesh(geo, mat);
  parent.add(o);
  o.position.copy(at);
  return o;
}
