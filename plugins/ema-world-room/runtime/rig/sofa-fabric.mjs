import * as T from "three";
import { V, smooth, mix, clamp, ease } from "./math.mjs";

// The exporter batches by cloth material, not by item. Triangle centres
// keep the piping and curved corners of the actual HD0 cushions together.
// Recompute from attributes on reload; do not reintroduce the book cutouts.
const parts = [
  ["LinenNavy", 2.7383, 0.6, -1.55, 0.13, 0.198, 0.222],
  ["LinenRust", 2.7387, 0.6, -2.4999, 0.13, 0.189, 0.211],
  ["Knit", 2.43, 0.4475, -1.515, 0.211, 0.018, 0.276],
];
export function fabrics(room, root) {
  return parts.map(([cloth, x, y, z, w, h, d], id) => {
    const part = new T.Group();
    part.name = "sofa." + ["blue", "rust", "throw"][id];
    part.userData.sofa = id;
    part.position.set(x, y, z);
    part.userData.home = part.position.clone();
    root.add(part);
    for (const m of room.children) {
      if (m.material?.name?.replace(/^M_/, "") !== cloth) continue;
      const g = m.geometry,
        a = g.attributes.position;
      const selected = [],
        removed = new Set();
      for (let i = 0; i < a.count; i += 3) {
        const mid = (f) => (a[f](i) + a[f](i + 1) + a[f](i + 2)) / 3;
        if (
          Math.abs(mid("getX") - x) > w ||
          Math.abs(mid("getY") - y) > h ||
          Math.abs(mid("getZ") - z) > d
        )
          continue;
        selected.push(i, i + 1, i + 2);
        removed.add(i);
      }
      if (!selected.length) continue;
      const keep = [],
        idx = g.index;
      for (let k = 0; k < (idx?.count ?? a.count); k += 3) {
        const i = idx ? idx.getX(k) : k;
        if (!removed.has(i)) keep.push(i, i + 1, i + 2);
      }
      g.setIndex(keep);
      const geo = new T.BufferGeometry();
      for (const [k, attr] of Object.entries(g.attributes)) geo.setAttribute(k, attr);
      geo.setIndex(selected);
      const mesh = new T.Mesh(geo, m.material);
      mesh.position.set(-x, -y, -z);
      part.add(mesh);
    }
    return part;
  });
}

// The folded throw is one piece, including when two people share it. A
// narrow curved strip takes its material from that same knit, no simulation.
// Keep the free edge hanging from the knees, not glued flat to both legs.
export function lapThrow(root, folded) {
  const surface = folded.children[0]?.material;
  if (!surface) return () => {};
  const yarn = surface.clone();
  yarn.side = T.DoubleSide;
  const cols = 42,
    rows = 22,
    geo = new T.PlaneGeometry(1, 1, cols, rows);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.83, uv.getY(i) * 1.7);
  const cloth = new T.Mesh(geo, yarn);
  cloth.name = "sofa.sharedKnit";
  cloth.visible = false;
  cloth.frustumCulled = false;
  cloth.userData.sofa = 2;
  root.add(cloth);
  const hem = new T.MeshStandardMaterial({ color: 0x928071, roughness: 0.93, side: T.DoubleSide });
  const hemGeo = new T.PlaneGeometry(1, 1, cols, 1);
  const edge = new T.Mesh(hemGeo, hem);
  cloth.add(edge);
  edge.frustumCulled = false;
  let left,
    right,
    time = 0;
  return (s, poses, frame) => {
    const a = s.sofa?.people;
    const tuck = frame ? ease(0.03, 0.45, frame.u) : 0;
    const wrap = frame ? ease(0.14, 0.76, frame.u) : 0;
    const weight = (j) => Math.max(a?.[j].cloth || 0, frame?.guest === j ? tuck : 0);
    const strength = Math.max(weight(0), weight(1));
    folded.visible = !strength;
    cloth.visible = !!strength;
    if (!strength) {
      left = right = undefined;
      time = s.now;
      return;
    }
    const seats = [];
    for (const j of [0, 1])
      if (weight(j) > 0) seats.push({ j, hip: poses[j].hip, k: smooth(weight(j)) });
    seats.sort((a, b) => a.hip.z - b.hip.z);
    const first = seats[0],
      last = seats.at(-1);
    const k = 1 - Math.exp(-10 * clamp(s.now - time, 0, 0.08));
    time = s.now;
    let low = first.hip.z - 0.211,
      high = last.hip.z + 0.211;
    if (first !== last) {
      low = mix(last.hip.z - 0.211, low, first.k);
      high = mix(first.hip.z + 0.211, high, last.k);
      if (low > high - 0.3) {
        low = first.hip.z - 0.211;
        high = last.hip.z + 0.211;
      }
    }
    left = mix(left ?? low, low, k);
    right = mix(right ?? high, high, k);
    const pos = geo.attributes.position,
      trim = hemGeo.attributes.position;
    const amount = smooth(strength);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols,
        z = mix(left, right, u);
      const w = first === last ? 0 : ease(first.hip.z + 0.074, last.hip.z - 0.074, z);
      const x = mix(first.hip.x, last.hip.x, w);
      const rest = mix(first.hip.y, last.hip.y, w);
      const dz = Math.min(...seats.map((q) => Math.abs(q.hip.z - z)));
      const slack = ease(0.083, 0.2, dz),
        wrinkle = 0.005 * Math.sin(u * 27 + 0.53) + 0.003 * Math.cos(u * 48.5);
      for (let i = 0; i <= rows; i++) {
        const v = i / rows,
          over = ease(0.52, 0.82, v),
          front = ease(0.48, 1, v);
        const drop = slack * (0.034 + 0.062 * v);
        let px = x + 0.031 - 0.343 * (1 - Math.pow(1 - v, 2.42)) + 0.01 * front + wrinkle * over;
        let py =
          rest +
          0.063 +
          0.009 * Math.sin(Math.PI * v * 1.31) -
          0.223 * front -
          drop +
          wrinkle * (1 - over) +
          0.003 * Math.cos(u * 13 + v * 6);
        let pz = z;
        if (wrap) {
          // A single strip follows the knees as they swing up. Keep its
          // bound edge below the shoulders and never cover the face.
          const { host, d } = frame;
          const root = poses[host].hip;
          const along = d > 0 ? 1 - u : u;
          const from = 0.185 + 0.035 * v;
          const reach = mix(from, 0.723, along);
          const fold =
            0.008 * Math.sin(15 * along + v * 2.8) + 0.004 * Math.cos(27 * along - 4 * v);
          const knees = ease(0.204, 0.316, reach) * (1 - ease(0.428, 0.59, reach));
          const bow = Math.exp(-(((reach - 0.338) / 0.103) ** 2));
          const back = 2.514 + 0.082 * bow,
            front = 2.043 - 0.058 * knees;
          const x0 = mix(back, front, v) + fold;
          const peak = 0.65 - 0.049 * along + 0.042 * knees + fold;
          const knot = bow * Math.exp(-(((x0 - 2.432) / 0.131) ** 2));
          const y0 =
            peak +
            0.063 * knot -
            0.234 * ease(front + 0.119, front, x0) -
            0.176 * ease(back - 0.088, back, x0) -
            0.106 * ease(0.91, 1, along);
          px = mix(px, x0, wrap);
          py = mix(py, y0, wrap);
          pz = mix(z, root.z - d * reach, wrap);
        }
        const xx = mix(2.43 + (0.5 - v) * 0.41, px, amount),
          yy = mix(0.467, py, amount) + 0.14 * Math.sin(amount * Math.PI);
        const zz = mix(-1.515 + (u - 0.5) * 0.544, pz, amount);
        pos.setXYZ(i * (cols + 1) + c, xx, yy, zz);
        if (i >= rows - 1) trim.setXYZ((i - rows + 1) * (cols + 1) + c, xx - 0.0013, yy, zz);
      }
    }
    pos.needsUpdate = trim.needsUpdate = true;
    geo.computeVertexNormals();
    hemGeo.computeVertexNormals();
  };
}
