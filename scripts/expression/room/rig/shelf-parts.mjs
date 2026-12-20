import * as T from "three";
import { V } from "./math.mjs";
// HD0: distinct front-spine centers in metres. Paper, binding, hinges and
// ornaments belong to the same volume. No model or baked export is shipped.
export const books = [
  // x, y, z, cover width/height, thickness, orientation
  [0.2233, 0.51605, -3.19632, 0.1454, 0.2321, 0.041, 0],
  [0.205, 0.53586, -3.38595, 0.1717, 0.2717, 0.0304, 0],
  [0.1867, 0.54624, -3.03524, 0.1976, 0.2925, 0.0245, 0],
  [0.164, 0.464, -3.6425, 0.158, 0.202, 0.02, 1],
  [0.164, 0.442, -3.643, 0.164, 0.21, 0.024, 1],
  [0.1714, 0.415, -3.637, 0.1914, 0.244, 0.03, 1],
  [0.17666, 1.589, -3.2078, 0.1895, 0.2554, 0.022, 1],
  [0.21136, 1.31569, -3.24458, 0.1558, 0.23138, 0.0292, 0],
  [1.4143, 0.433, -2.206, 0.1875, 0.2263, 0.03, 2],
  [1.4276, 0.408, -2.195, 0.184, 0.237, 0.02, 2],
  [1.4269, 0.386, -2.1967, 0.2173, 0.2701, 0.024, 2],
];
const others = [
  [0.17, 0.5515, -3.635],
  [0.02858, 0.88928, -3.11],
  [0.16, 0.13, -3.59],
  [0.12, 1.24, -3.74],
];
const source = [...books, ...others];
export function classify(m, x, y, z) {
  if (
    x > 1.278 &&
    x < 1.57 &&
    z < -2.079 &&
    z > -2.32 &&
    y >= 0.374 - 1e-6 &&
    (m === "Paper" || /^Book_[ABD]$/.test(m))
  )
    return m === "Book_D"
      ? 8
      : m === "Book_A"
        ? 9
        : m === "Book_B"
          ? 10
          : y > 0.418
            ? 8
            : y > 0.398
              ? 9
              : 10;
  if (x < 0 || x > 0.325 || z > -3.018 || z < -3.78) return -1;
  if (
    (m === "Ceramic" || m === "Black") &&
    x > 0.087 &&
    x < 0.154 &&
    z < -3.705 &&
    y > 1.254 &&
    y < 1.27
  )
    return 14;
  if (y > 0.3999 && y < 0.71) {
    if (z < -3.507) {
      if (m === "Stoneware" && y >= 0.474) return 11;
      if (m === "LinenNavy") return 4;
      if (m === "Book_C") return 5;
      if (m === "Book_A") return 3;
      if (m === "Paper") return y > 0.454 ? 3 : y > 0.43 ? 4 : 5;
    }
    if ((m === "Book_C" || m === "Brass" || m === "Paper") && Math.abs(z + 3.19632) < 0.02055)
      return 0;
    if ((m === "Book_D" || m === "Paper") && Math.abs(z + 3.38595) < 0.01524) return 1;
    if ((m === "LinenRust" || m === "Paper") && Math.abs(z + 3.03524) < 0.01229) return 2;
  }
  if ((m === "Book_B" || m === "Paper") && z > -3.35 && y > 1.57799 && y < 1.601) return 6;
  if (
    (m === "Book_C" || m === "Paper" || m === "Brass") &&
    Math.abs(z + 3.24458) < 0.01462 &&
    y > 1.199 &&
    y < 1.432
  )
    return 7;
  if ((m === "FrameBlack" || m === "Art") && y > 0.799 && y < 0.989 && z > -3.18) return 12;
  if ((m === "LinenGrey" || m === "Walnut") && z < -3.41 && y > 0.019 && y < 0.244) return 13;
  return -1;
}
const upright = new T.Quaternion();
const half = Math.PI / 2;
const flat = new T.Quaternion().setFromAxisAngle(V(1, 0, 0), half);
const sideways = flat.clone().multiply(new T.Quaternion().setFromAxisAngle(V(0, 1, 0), half));
export function mountParts(root, room) {
  const parts = source.map(([x, y, z, , , , orient], id) => {
    const g = new T.Group(),
      child = new T.Group();
    g.name = "shelf." + id;
    g.userData.shelf = id;
    const q = [upright, flat, sideways][orient || 0];
    child.quaternion.copy(q);
    g.quaternion.copy(q).invert();
    g.position.set(x, y, z);
    g.add(child);
    root.add(g);
    return g;
  });
  // The turntable has already removed triangles from the shared paper and
  // brass materials. Preserve its mask. Rebuild book groups from immutable
  // attributes rather than the last generation's already shortened index.
  for (const mesh of room.children) {
    const mat = mesh.material?.name?.replace(/^M_/, "");
    if (
      !/^(Paper|Brass|Book_[A-D]|LinenRust|LinenGrey|LinenNavy|FrameBlack|Art|Stoneware|Walnut|Black|Ceramic)$/.test(
        mat,
      )
    )
      continue;
    const g = mesh.geometry,
      a = g.attributes.position;
    const chunks = new Map(),
      removed = new Set();
    for (let i = 0; i < a.count; i += 3) {
      const x = (a.getX(i) + a.getX(i + 1) + a.getX(i + 2)) / 3;
      if (x > 1.57) continue;
      const y = (a.getY(i) + a.getY(i + 1) + a.getY(i + 2)) / 3;
      const z = (a.getZ(i) + a.getZ(i + 1) + a.getZ(i + 2)) / 3;
      const id = classify(mat, x, y, z);
      if (id < 0) continue;
      if (!chunks.has(id)) chunks.set(id, []);
      chunks.get(id).push(i, i + 1, i + 2);
      removed.add(i);
    }
    if (!removed.size) continue;
    const keep = [],
      idx = g.index;
    for (let j = 0; j < (idx?.count ?? a.count); j += 3) {
      const k = idx ? idx.getX(j) : j;
      if (!removed.has(k)) keep.push(k, k + 1, k + 2);
    }
    g.setIndex(keep);
    for (const [id, indices] of chunks) {
      const geo = new T.BufferGeometry();
      for (const [k, attr] of Object.entries(g.attributes)) geo.setAttribute(k, attr);
      geo.setIndex(indices);
      const p = new T.Mesh(geo, mesh.material);
      p.name = mat;
      p.position.copy(parts[id].position).negate();
      parts[id].children[0].add(p);
    }
  }
  return parts;
}
