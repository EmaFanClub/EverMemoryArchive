import { stoolBlock } from "./stool.mjs";
// Measured in HD0 prefab space (metres, +z toward the entry). Keep paired surfaces in
// one source for feet, contacts, route choice, sight, camera clipping and keyboard input.

const surfaces = [
  [3.96, 2.29, 5.59, 4.36, "床垫"],
  [2.16, 1.04, 2.83, 2.96, "沙发座"],
  [1.57, 6.16, 1.93, 6.58, "座盖"],
];
function deckAt(x, z) {
  return surfaces.findIndex(([l, t, r, b]) => x >= l && x <= r && z >= t && z <= b);
}
function hdSmooth(v) {
  v = Math.min(1, Math.max(0, v));
  return v * v * (3 - 2 * v);
}
function hdHeight(x, z, id = deckAt(x, z)) {
  const ramp = (v, a, b) => hdSmooth((v - a) / (b - a));
  const strip = (v, a, b, h) => ramp(v, a - h, a + h) * (1 - ramp(v, b - h, b + h));
  if (id === 0)
    return (
      0.493 +
      0.034 * strip(x, 4.78, 5.47, 0.107) * strip(z, 2.43, 3.01, 0.092) +
      0.148 * strip(z, 4.02, 4.35, 0.132) +
      0.073 * strip(z, 3.89, 4.02, 0.082) * strip(x, 5.03, 5.45, 0.076)
    );
  if (id === 1)
    return 0.442 + 0.023 * strip(z, 1.24, 1.78, 0.071) + 0.148 * (1 - strip(z, 1.2, 2.8, 0.084));
  if (id === 2) return 0.428;
  if (x > 5.47 && z < 4.48) return 0.05 * strip(x, 5.62, 5.78, 0.072) - 0.148 * ramp(x, 5.76, 5.87);
  if (x > 4.4 && z > 5.35) return -0.12 * ramp(x, 4.52, 4.61) * ramp(z, 5.46, 5.55);
  if (x < 2.33 && z > 4.5)
    return (
      0.012 * strip(x, 0, 1, 0.019) * ramp(z, 5.634, 5.666) +
      0.008 * strip(x, 0.47, 1.07, 0.032) * strip(z, 5.2, 5.6, 0.031)
    );
  return 0.014 * strip(x, 0.65, 2.35, 0.039) * strip(z, 0.9, 3.1, 0.042);
}
const hdLevel = ([x, z]) => hdHeight(x, z);
function hdZone([x, z]) {
  if (x < 0.998 && z > 5.665) return "shower";
  if (x < 2.28 && z > 4.5) return "bath";
  if (x > 5.79 && z < 4.5) return "balcony";
  return "";
}

const body = 0.155,
  W = 7.15,
  H = 6.8,
  NX = 144,
  NZ = 137;
// [minX,minZ,maxX,maxZ,name,radius,occluderHeight]. Snow is ~0.30 m wide.
// Glass remains solid even when hidden by the generic renderer.
const blocks = [
  stoolBlock,
  [0, 4.4, 2.4, 4.5, "卫浴横墙", body, 2.55],
  [2.288, 4.5, 2.412, 4.795, "卫浴北门框", body, 2.55],
  [2.25, 5.505, 2.412, 6.8, "卫浴移门", body, 2.55],
  [0, 4.58, 0.47, 5.42, "洗手柜", body, 0.99],
  [1.25, 4.5, 1.75, 4.59, "毛巾架", 0.12, 1.28],
  [0, 5.656, 0.55, 5.664, "淋浴前玻璃", 0.143, 2.05],
  [0.975, 5.66, 1.005, 6.8, "淋浴侧玻璃", 0.143, 2.06],
  [1.54, 6.58, 1.96, 6.8, "水箱", 0.147, 0.79],
  [2.1, 6.52, 2.23, 6.8, "纸架", 0.13, 0.65],
  [2.47, 6.124, 4.51, 6.8, "厨房", body, 2.2],
  [5.238, 5.55, 5.6, 6.15, "鞋柜", body, 0.8],
  [5.38, 6.45, 5.6, 6.55, "伞架", body, 0.7],
  [3.43, 4.36, 5.6, 4.54, "床头墙", body, 1.15],
  [0.35, 3.778, 2.25, 4.4, "衣柜", body, 2.3],
  [0, 3, 0.373, 3.8, "书架", body, 1.9],
  [0, 1.1, 0.432, 2.9, "电视柜", body, 1.51],
  [0.27, 0.25, 0.745, 0.75, "花盆", body, 1.38],
  [1.2, 1.55, 1.7, 2.45, "茶几", body, 0.475],
  [2.828, 1.04, 3.052, 2.96, "沙发背", body, 0.795],
  [2.62, 1.33, 2.84, 1.77, "蓝靠垫", 0.128, 0.795],
  [2.62, 2.293, 2.84, 2.71, "棕靠垫", 0.128, 0.79],
  [2.69, 0.49, 2.81, 0.61, "落地灯", body, 1.55],
  [3.49, 3.955, 3.87, 4.36, "床头柜", body, 0.52],
  [3.3, 0.1, 4.9, 0.75, "电脑桌", body, 1.243],
  [0, 0, 5.6, 0.13, "窗框与帘", body, 2.4],
  [5.46, 3.74, 5.6, 4.34, "窗帘", 0.12, 2.38],
  [5.6, 0, 5.8, 0.625, "阳台北窗", body, 2.4],
  [5.6, 1.58, 5.8, 4.4, "阳台南窗", body, 2.4],
  [5.6, 4.4, 7.3, 6.8, "阳台端墙", body, 2.55],
  [6.36, 0.12, 7.03, 0.58, "阳台花盆", body, 0.9],
  [5.8, 4.13, 6.725, 4.5, "空调外机", body, 0.47],
  [6.99, 4.31, 7.14, 4.5, "排水管", body, 2.55],
];
const boxes = (back) =>
  blocks.concat([[3.804, 0.828 + back, 4.442, 1.527 + back, "椅子", body, 1.04]]);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// Quantize to micrometres so a cell on a closed expanded edge is never
// classified differently by point and slab tests (e.g. 3.955 - .155).
const hdCoord = (x) => Math.round(x * 1e6) / 1e6;
const expand = ([x, z, r, t, k, v = body]) => [
  hdCoord(x - v),
  hdCoord(z - v),
  hdCoord(r + v),
  hdCoord(t + v),
  k,
];
const edges = surfaces.map((q) => expand([...q, 0.14]));
function scope(start, end, rects) {
  const add = edges.filter((e) => !inside(start, e) && !inside(end, e));
  return rects.concat(add);
}
function inside([x, z], [l, t, r, b]) {
  return x >= l && x <= r && z >= t && z <= b;
}

function obstruction(p, rects) {
  const [x, z] = p;
  if (x < body || x > W - body || z < body || z > H - body) return "墙外或贴墙";
  return rects.find(([a, b, c, d]) => x >= a && x <= c && z >= b && z <= d)?.[4] || "";
}
// Segment vs. closed inflated AABB (slab test). Do not smooth paths through corners.
function crosses([x, z], [r, t], [a, b, c, d]) {
  let X = r - x,
    Z = t - z,
    t0 = 0,
    t1 = 1;
  if (!X) {
    if (x < a || x > c) return false;
  } else {
    let u = (a - x) / X,
      v = (c - x) / X;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    if (t0 > t1 + 1e-10) return false;
  }
  if (!Z) return z >= b && z <= d;
  let u = (b - z) / Z,
    v = (d - z) / Z;
  return Math.max(t0, Math.min(u, v)) <= Math.min(t1, Math.max(u, v)) + 1e-10;
}
function clear(a, b, rects) {
  return !obstruction(a, rects) && !obstruction(b, rects) && !rects.some((q) => crosses(a, b, q));
}
const grids = new Map();
function grid(back) {
  if (grids.has(back)) return grids.get(back);
  const obstacles = boxes(back).map(expand),
    pts = [],
    adj = [],
    colors = [];
  for (let j = 0; j < NZ; j++)
    for (let i = 0; i < NX; i++) {
      const p = [i / 20, j / 20];
      pts.push(obstruction(p, obstacles) ? null : p);
      adj.push([]);
      colors.push(-1);
    }
  pts.forEach((p, i) => {
    if (!p) return;
    for (let d of [1, NX, NX + 1, NX - 1]) {
      let k = i + d;
      if (pts[k] && clear(p, pts[k], obstacles)) {
        adj[i].push(k);
        adj[k].push(i);
      }
    }
  });
  const groups = [];
  pts.forEach((q, i) => {
    if (!q || colors[i] >= 0) return;
    let queue = [i],
      n = groups.length;
    colors[i] = n;
    for (let j = 0; j < queue.length; j++)
      for (let k of adj[queue[j]])
        if (colors[k] === -1) {
          colors[k] = n;
          queue.push(k);
        }
    groups.push(queue);
  });
  let mesh = { obstacles, pts, adj, colors, groups };
  grids.set(back, mesh);
  return mesh;
}
function pickNode(p, g) {
  let index = -1,
    best = 1e5;
  if (obstruction(p, g.obstacles)) return -1;
  let x = Math.round(p[0] * 20),
    z = Math.round(p[1] * 20);
  for (let u = x - 2; u <= x + 2; u++)
    for (let v = z - 2; v <= z + 2; v++) {
      let i = u + NX * v,
        q = g.pts[i];
      if (!q) continue;
      const d = distance(p, q);
      if (d < best && clear(p, q, g.obstacles)) {
        index = i;
        best = d;
      }
    }
  return index;
}
function flood(start, g) {
  const i = pickNode(start, g),
    prev = new Int32Array(g.pts.length).fill(-1);
  if (i < 0) return null;
  let queue = [i];
  prev[i] = i;
  for (let j = 0; j < queue.length; j++)
    for (const k of g.adj[queue[j]])
      if (prev[k] === -1) {
        prev[k] = queue[j];
        queue.push(k);
      }
  return function (target) {
    const end = pickNode(target, g);
    if (end < 0 || prev[end] < 0) return null;
    if (clear(start, target, g.obstacles)) return [start, target];
    let ps = [target];
    for (let k = end; k !== i; k = prev[k]) ps.push(g.pts[k]);
    ps.push(g.pts[i], start);
    ps.reverse();
    let out = [start];
    for (let k = 0; k < ps.length - 1;) {
      let j = ps.length - 1;
      while (j > k && !clear(ps[k], ps[j], g.obstacles)) j--;
      if (j === k) return null;
      out.push(ps[j]);
      k = j;
    }
    return out;
  };
}

export {
  hdZone,
  deckAt,
  boxes,
  expand,
  distance,
  hdLevel,
  clear,
  obstruction,
  surfaces,
  hdHeight,
  scope,
  blocks,
  grid,
  flood,
  pickNode,
};
