import * as T from "three";
import { lamps } from "../scene/prop-layout.mjs";

// Centimetre-scale local fittings, not a full-frame exposure effect. HD0
// batches the same LED material across the desk, switches and ceiling.
const boxes = [
  ...lamps.map((p) => [...p, 0.086, 0.08, 0.089]),
  [2.75, 1.39, -0.55, 0.23, 0.17, 0.23],
  [5.05, 2.535, -6.15, 0.072, 0.02, 0.072],
  [3.8, 2.535, -5.6, 0.072, 0.02, 0.072],
  [1.15, 2.535, -5.6, 0.072, 0.02, 0.072],
  [6.3, 2.48, -2, 0.066, 0.04, 0.066],
  [3.47, 1.497, -6.61, 0.356, 0.012, 0.148],
];
function circuit(x, y, z) {
  if (Math.abs(x - 5.587) < 0.006 && Math.abs(z + 5.38) < 0.009 && Math.abs(y - 1.1) < 0.046)
    return y > 1.117 ? 3 : y < 1.083 ? 2 : 4;
  if (Math.abs(x - 2.413) < 0.006 && Math.abs(z + 5.68) < 0.009 && Math.abs(y - 1.15) < 0.009)
    return 5;
  return boxes.findIndex(
    ([i, j, k, l, h, w]) => Math.abs(x - i) < l && Math.abs(y - j) < h && Math.abs(z - k) < w,
  );
}

function splitLamp(mesh) {
  // A running room retains the HD0 geometry when the rig is hot-swapped.
  // Repartition on mounting (not each frame); reuse the original unscaled
  // material even after the two-bedside or an older household split.
  const cached = mesh.userData.circuits?.materials;
  const base = cached?.[2] ?? mesh.userData.bedside?.base ?? mesh.material;
  if (!["M_LED", "M_LampShade", "M_LEDSoft", "M_BulbGlow", "M_GlassFrost"].includes(base?.name))
    return;
  const g = mesh.geometry,
    a = g.attributes.position;
  const ranges = [];
  const n = g.index?.count ?? a.count;
  for (let i = 0; i < n; i += 3) {
    const j = g.index ? g.index.getX(i) : i;
    const group = 1 + circuit(a.getX(j), a.getY(j), a.getZ(j));
    const previous = ranges.at(-1);
    if (previous?.group === group) previous.count += 3;
    else ranges.push({ start: i, count: 3, group });
  }
  if (!ranges.some((r) => r.group)) return;
  g.clearGroups();
  for (const r of ranges) g.addGroup(r.start, r.count, r.group);
  const materials = cached ?? [base.clone(), base.clone(), base];
  if (!cached) {
    materials[1].emissive.multiplyScalar(0.19);
    materials[0].emissive.set(0);
    materials[0].color.multiplyScalar(0.42);
  }
  mesh.material = Array(boxes.length + 1).fill(base);
  mesh.userData.circuits = { materials };
  return { mesh, materials };
}

export function fixtures(scene, room, stage) {
  const draws = room?.children.map(splitLamp).filter(Boolean) ?? [];
  const sources = [
    [4, 1.01, -4.16],
    [5.31, 1.06, -4.16],
    [2.76, 1.36, -0.48],
    [4.85, 1.68, -6.56],
    [3.05, 1.74, -4.99],
  ].map(([x, y, z]) =>
    scene.children.filter(
      (m) =>
        (m.isPointLight || m.isSprite) &&
        Math.abs(m.position.x - x) < 0.01 &&
        Math.abs(m.position.z - z) < 0.05 &&
        Math.abs(m.position.y - y) < 0.065,
    ),
  );
  // Move the original shower fill here so switching off cannot leave a second light on.
  for (const [name, x, y, z, power, range, color] of [
    ["bath", 1.15, 2.24, -5.62, 2.03, 3.4, 0xffe5c7],
    ["balcony", 6.3, 2.04, -2, 2.7, 2.45, 0xffd59e],
    ["counter", 3.47, 1.445, -6.49, 0.79, 1.15, 0xffedcf],
  ]) {
    const light = new T.PointLight(color, power, range, 1.6);
    light.name = "HD0.light." + name;
    light.position.set(x, y, z);
    stage.add(light);
    sources.push([light]);
  }
  let last = "";
  return (lights, night = [false, false], levels = {}) => {
    const values = [
      ...lights.map((on, i) => (on ? (night[i] ? 1 : 2) : 0)),
      levels.floor ?? 2,
      levels.entry ?? 2,
      levels.kitchen ?? 2,
      levels.bath ?? 0,
      levels.balcony ?? 0,
      levels.counter ?? 1,
    ];
    const key = values.join("");
    if (key === last) return;
    last = key;
    values.forEach((n, i) => {
      for (const m of sources[i]) {
        const gain = n === 1 ? 0.18 : 1;
        m.visible = n > 0;
        m.userData.bedsidePower ??= m.isSprite ? m.material.opacity : m.intensity;
        if (m.isSprite) m.material.opacity = m.userData.bedsidePower * gain;
        else m.intensity = m.userData.bedsidePower * gain;
      }
      for (const { mesh, materials } of draws) mesh.material[i + 1] = materials[n];
    });
  };
}
