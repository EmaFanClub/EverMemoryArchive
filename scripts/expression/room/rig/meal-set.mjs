import { trayStops } from "../scene/dish-layout.mjs";
import { buildStool } from "./stool.mjs";
import * as T from "three";
import { V, PI } from "./math.mjs";
import { add, detach, localGeometry, vapour } from "./prop-parts.mjs";

// Counter top: 880 mm. Glass hob: 886 mm. Keep the bowls on its
// unheated front lip and the three slices on the original chopping board.
export const stove = V(4.12, 0.886, -6.316),
  rim = V(4.12, 0.955, -6.316);
export const marks = [V(4.001, 0.902, -6.186), V(4.239, 0.902, -6.186)];
export const rests = trayStops.map(([x, z]) => V(x, 0.537, -z));
export const board = (i) => V(3.883, 0.904, -6.207 - 0.042 * i);
const sub = (p, id) => {
  const g = new T.Group();
  g.name = "HD0.meal." + id;
  p.add(g);
  return g;
};
const mat = (color) => new T.MeshStandardMaterial({ color, roughness: 0.6, side: T.DoubleSide });
const box = (p, a, b, c, m, v) => add(p, new T.BoxGeometry(a, b, c), m, v);
const disk = (p, r, h, m, y) => add(p, new T.CylinderGeometry(r, r, h, 36), m, V(0, y, 0));
const band = (p, r, d, m, y) => {
  const mesh = add(p, new T.TorusGeometry(r, d, 6, 36), m, V(0, y, 0));
  mesh.rotation.x = PI / 2;
  return mesh;
};
function kitchen(root, room) {
  // Local HD0 mesh layout: grey jars and the adjacent burner are deliberately
  // excluded. Preserve the lid/knob as one moving part, handle with pan.
  const pan = sub(root, "pan"),
    lid = sub(root, "lid");
  const slices = [0, 1, 2].map((i) => sub(root, "slice" + i));
  const potOrigin = V(4.31, 0.886, -6.47),
    lidOrigin = V(4.31, 0.979, -6.47);
  const origins = [
    potOrigin,
    lidOrigin,
    ...slices.map((_, i) => V(3.73 + 0.012 * i, 0.9045, -6.43 - 0.022 * i)),
  ];
  for (const mesh of room?.children ?? []) {
    const n = mesh.material?.name;
    if (!["M_Tomato", "M_Stainless", "M_PlasticBlack"].includes(n)) continue;
    const g = mesh.geometry,
      a = g.attributes.position,
      skip = new Set(),
      groups = [[], [], [], [], []];
    for (let i = 0; i < a.count; i += 3) {
      const x = a.getX(i),
        y = a.getY(i),
        z = a.getZ(i);
      let k;
      if (n === "M_Tomato") {
        if (
          a.count !== 648 ||
          x < 3.7 ||
          x > 3.78 ||
          y < 0.897 ||
          y > 0.912 ||
          z < -6.5 ||
          z > -6.4
        )
          continue;
        k = 2 + Math.floor(i / 216);
      } else {
        if (x < 4.216 || x > 4.505 || z < -6.56 || z > -6.3 || y < 0.885 || y > 1.025) continue;
        k = +(n === "M_Stainless" ? Math.min(y, a.getY(i + 1), a.getY(i + 2)) > 0.9785 : y > 0.998);
      }
      skip.add(i);
      groups[k].push(i, i + 1, i + 2);
    }
    detach(g, skip);
    for (const [i, ids] of groups.entries())
      if (ids.length) {
        const part = add(
          [pan, lid, ...slices][i],
          localGeometry(g, ids, origins[i]),
          mesh.material,
          V(),
        );
        part.name = "HD0.meal.part." + i + "." + n;
      }
  }
  if (!pan.children.length) disk(pan, 0.082, 0.093, mat(0x615548), 0.046);
  if (!lid.children.length) {
    disk(lid, 0.082, 0.015, mat(0xb6aa9a), 0.006);
    disk(lid, 0.014, 0.025, mat(0x403530), 0.027);
  }
  pan.scale.setScalar(0.74);
  pan.position.copy(stove);
  // The handle points away from the near bowl and the flame controls.
  pan.rotation.y = -2.914;
  lid.scale.setScalar(0.74);
  for (const [i, s] of slices.entries()) {
    if (!s.children.length) disk(s, 0.022, 0.013, mat(0xed4930), 0);
    s.position.copy(board(i));
    s.scale.setScalar(0.88);
    const seed = mat(0xffcd7b);
    for (let d = 0; d < 4; d++) {
      const petal = add(
        s,
        new T.SphereGeometry(0.0032, 6, 4),
        seed,
        V(0.011 * Math.cos(d * 1.57), 0.0066, 0.011 * Math.sin(d * 1.57)),
      );
      petal.scale.set(1, 0.24, 0.6);
    }
  }
  return { pan, lid, slices };
}
// One instanced draw for the rice, diced tomato and herbs in each portion.
function rice(parent, id, r) {
  const g = sub(parent, id),
    base = mat(0xf3b563);
  const surface = disk(g, r, 0.006, base, 0);
  const n = 70,
    grains = new T.InstancedMesh(new T.SphereGeometry(1, 7, 4), mat(0xffffff), n);
  const dot = new T.Object3D();
  for (let i = 0; i < n; i++) {
    const u = Math.sqrt((i + 0.5) / n),
      a = i * 2.39996;
    dot.position.set(
      0.89 * r * u * Math.cos(a),
      0.003 + r * 0.12 * (1 - u * u),
      0.89 * r * u * Math.sin(a),
    );
    dot.rotation.set(0.3 * Math.sin(a), a, 0.1);
    const garnish = i % 7 === 0;
    dot.scale.set(0.132 * r, (garnish ? 0.082 : 0.05) * r, (garnish ? 0.114 : 0.065) * r);
    dot.updateMatrix();
    grains.setMatrixAt(i, dot.matrix);
    grains.setColorAt(
      i,
      new T.Color(garnish ? (i % 2 ? 0xb63519 : 0x79a444) : i % 3 ? 0xffdc95 : 0xfff0ca),
    );
  }
  g.add(grains);
  return { g, surface, grains };
}
function spoon(p, id, size) {
  const g = sub(p, id),
    silver = mat(0xedd6ad);
  const end = add(g, new T.SphereGeometry(0.012, 14, 7), silver, V());
  end.scale.set(1, 0.38, 1.26);
  const grip = box(g, 0.007, 0.006, 0.079, mat(0x90513b), V(0, 0.015, -0.045));
  grip.rotation.x = 0.29;
  const scoop = add(g, new T.SphereGeometry(0.011, 12, 7), mat(0xffb34e), V(0, 0.005, 0));
  scoop.scale.set(0.97, 0.65, 1.12);
  scoop.visible = false;
  g.scale.setScalar(size);
  return { g, scoop };
}
function dishes(root, i) {
  const m = mat(i ? 0xe99775 : 0x65b9af),
    cream = mat(0xfdeacb),
    oak = mat(0xac6a3d);
  const bowl = sub(root, "bowl" + i),
    tray = sub(root, "tray" + i);
  const profile = [
    [0, -0.019],
    [0.026, -0.019],
    [0.034, -0.014],
    [0.045, -0.002],
    [0.052, 0.023],
    [0.05, 0.024],
    [0.043, 0.007],
    [0.033, -0.007],
    [0, -0.01],
  ];
  add(
    bowl,
    new T.LatheGeometry(
      profile.map((q) => new T.Vector2(...q)),
      40,
    ),
    m,
    V(),
  );
  band(bowl, 0.051, 0.0025, cream, 0.023);
  band(bowl, 0.047, 0.0011, cream, 0.006);
  disk(bowl, 0.024, 0.005, cream, -0.0195);
  const food = rice(bowl, "rice" + i, 0.044);
  const utensil = spoon(root, "spoon" + i, 1);
  const residue = add(bowl, new T.SphereGeometry(0.006, 8, 6), mat(0xce6031), V(0.018, -0.006, 0));
  residue.scale.set(1, 0.2, 0.7);
  tray.position.copy(rests[i]);
  box(tray, 0.104, 0.09, 0.131, oak, V(0.019, -0.07, 0));
  box(tray, 0.147, 0.009, 0.145, mat(0xe2b387), V(0, -0.027, 0));
  disk(tray, 0.065, 0.002, cream, -0.023);
  return { bowl, food, utensil, tray, residue, steam: vapour(bowl, 5) };
}
export function mealSet(stage, room) {
  const root = sub(stage, "kitchen"),
    tools = kitchen(root, room);
  const stool = buildStool(root);
  const ring = new T.MeshBasicMaterial({ color: 0x72685e });
  const heat = band(root, 0.072, 0.002, ring, 0.887);
  heat.position.x = stove.x;
  heat.position.z = stove.z;
  add(root, new T.SphereGeometry(0.006, 10, 8), ring, V(4.186, 0.888, -6.255));
  const potFood = rice(root, "stew", 0.057);
  potFood.g.position.copy(stove);
  return {
    ...tools,
    stool,
    root,
    ring,
    potFood,
    steam: vapour(tools.pan, 11),
    ladle: spoon(root, "ladle", 1.61),
    dishes: [0, 1].map((i) => dishes(root, i)),
  };
}
