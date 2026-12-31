import * as T from "three";
import { V, Y, PI } from "./math.mjs";
import { add, detach, localGeometry } from "./prop-parts.mjs";
import { linens, spread } from "../scene/laundry-model.mjs";
const color = (c, props = {}) =>
  new T.MeshStandardMaterial({ color: c, roughness: 0.65, ...props });
function node(root, key) {
  const g = new T.Group();
  root.add(g);
  g.name = "HD0.laundry." + key;
  return g;
}
const box = (g, m, x, y, z, p) => add(g, new T.BoxGeometry(x, y, z), m, p);
function link(g, m, r) {
  const rod = add(g, new T.CylinderGeometry(r, r, 1, 10), m, V());
  return (a, b) => {
    rod.visible = !!a;
    if (!a) return;
    const d = b.clone().sub(a);
    rod.position.copy(a).lerp(b, 0.5);
    rod.scale.y = d.length();
    rod.quaternion.setFromUnitVectors(Y, d.normalize());
  };
}
// Select by room coordinates as well as material: the bed and the sofa
// share linen materials. Keep the existing index masks for hot reloads.
function originals(room, sets) {
  for (const mesh of room.children) {
    const name = mesh.material?.name;
    if (!["M_Linen", "M_LinenRust", "M_BathMat"].includes(name)) continue;
    const g = mesh.geometry,
      a = g.attributes.position,
      ids = [];
    const id = name === "M_Linen" ? "towel" : name === "M_LinenRust" ? "kitchen" : "mat";
    for (let i = 0; i < a.count; i += 3) {
      const x = a.getX(i),
        z = a.getZ(i);
      if (id === "towel" && (x < 1.29 || x > 1.71 || z < -4.61 || z > -4.49)) continue;
      if (id === "kitchen" && (x < 3.94 || x > 4.18 || z > -6.11 || z < -6.17)) continue;
      ids.push(i, i + 1, i + 2);
    }
    if (!ids.length) continue;
    const m = mesh.material.clone();
    const part = add(sets[id].home, localGeometry(g, ids, V()), m, V());
    part.userData.tint = m.color.clone();
    detach(g, new Set(ids));
  }
}
const hues = {
  towel: [0xfff8ed, 0x69a4ab],
  kitchen: [0xd68d67, 0xf9e5c4],
  mat: [0x89acb2, 0xe0cdaa],
  shirt: [0x678acb, 0xf6efe4],
};
// A bent grid with two pressed hems. The lower edge lags behind the top
// in a breeze. The stored HD0 mesh and this moving surface are exclusive.
function fabric(parent, p) {
  const nx = 20,
    ny = 20,
    geo = new T.PlaneGeometry(1, 1, nx, ny);
  const weave = new T.MeshStandardMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    roughness: 0.92,
  });
  const mesh = add(parent, geo, weave, V());
  mesh.frustumCulled = false;
  const c = hues[p.id].map((x) => new T.Color(x)),
    rgb = [];
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const stripe = p.id === "shirt"
        ? (j <= 1 && Math.abs(i - nx / 2) <= 3) || (j === 5 && (i <= 3 || i >= nx - 3)) || j === ny - 1
        : j === 2 || j === ny - 2 || ((i === 1 || i === nx - 1) && p.id === "mat");
      rgb.push(
        ...c[+stripe]
          .clone()
          .multiplyScalar((i + j) % 2 ? 0.965 : 1)
          .toArray(),
      );
    }
  geo.setAttribute("color", new T.Float32BufferAttribute(rgb, 3));
  const attr = geo.attributes.position;
  return (fold, wind, time, wet, twist, flat) => {
    const w = p.width,
      h = p.height;
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        const across = i / nx - 0.5, v = j / ny;
        const shirt = p.id === "shirt";
        // Short sleeves, a narrower torso and a rounded neck. Deform the
        // actual hit surface so the space below the sleeves stays empty.
        const u = shirt ? across * (j < 3 ? .76 + .08 * j : j <= 6 ? 1 : .66) : across;
        const half = Math.abs(u);
        const wave =
          v *
          (0.012 * Math.sin(23 * u + v * 1.4) +
            wind * 0.041 * Math.sin(time * 2.6 + u * 3 - v * 2.4));
        const neck = shirt ? .047 * Math.max(0, 1 - (across * 6) ** 2) * Math.max(0, 1 - v * 5) : 0;
        const down = h * v + neck;
        const press = Math.min(1, fold * 1.41);
        // Fold both lower corners up, then bring the sides in.
        const a = PI * 0.945 * press;
        const tail = Math.max(0, down - h * 0.5);
        const drop = down + tail * (Math.cos(a) - 1);
        const flap = Math.max(0, half - 0.25) * w;
        const b = (Math.max(0, fold - 0.28) / 0.72) * PI * 0.92;
        const x = (u * w + Math.sign(u) * flap * (Math.cos(b) - 1)) * (1 - fold * 0.23);
        const y = -drop * (1 - fold * 0.37) - 0.013 * v * Math.cos(u * PI) * (1 - flat);
        const z =
          wave * (1 - flat) * (1 - fold) +
          tail * Math.sin(a) +
          flap * Math.sin(b) +
          0.045 * fold * Math.sin(PI * v);
        const r = twist * (v - 0.36);
        attr.setXYZ(
          j * (nx + 1) + i,
          x * Math.cos(r) - z * Math.sin(r),
          y,
          (x * Math.sin(r) + z * Math.cos(r)) * (1 - 0.882 * flat),
        );
      }
    attr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.boundingSphere = null;
    weave.color.setScalar(1 - 0.29 * wet);
  };
}
export function laundryProps(stage, room) {
  const root = node(stage, "root"),
    sets = {};
  globalThis[Symbol.for("HD0.laundry.mesh")] = root;
  const steel = color(0xabbac0, { metalness: 0.27 }),
    oak = color(0xd9b586),
    teal = color(0x6cb8b6);
  for (const p of linens) {
    const g = node(root, p.id);
    g.userData.linen = p.id;
    const home = node(g, p.id + ".home"),
      cloth = node(g, p.id + ".cloth");
    const shape = fabric(cloth, p);
    if (p.id === "shirt") {
      // A separate support below the fixed white towel, inside the rail footprint.
      box(g, steel, .022, .035, .078, V(1.5, .762, -4.539));
      box(g, oak, .344, .022, .022, V(1.5, .715, -4.557));
      box(g, steel, .016, .062, .016, V(1.5, .74, -4.557));
    }
    const hanger = node(g, p.id + ".hanger");
    const span = spread(p);
    const cords = [-1, 1].map((d) => {
      const clip = node(hanger, p.id + ".peg" + d);
      clip.position.z = d * span;
      box(clip, oak, 0.022, 0.058, 0.017, V(0, -0.016, 0));
      box(clip, teal, 0.025, 0.011, 0.018, V(0, -0.013, 0));
      const hook = add(
        g,
        new T.TorusGeometry(0.023, 0.005, 6, 16),
        steel,
        V(6.78, 2.075, -p.slot + d * span),
      );
      return { clip, hook, line: link(g, steel, 0.0028) };
    });
    box(hanger, steel, 0.015, 0.014, p.width + 0.018, V());
    const grip = box(hanger, teal, 0.03, 0.035, 0.066, V(-0.016, 0.004, 0));
    sets[p.id] = {
      home,
      cloth,
      shape,
      hanger,
      grip,
      place(y) {
        hanger.position.set(6.78, y, -p.slot);
        for (const { clip, hook, line } of cords)
          line(hook.position, clip.position.clone().add(hanger.position));
      },
    };
  }
  originals(room, sets);
  const tub = node(root, "tub"),
    water = color(0x80c8da, { transparent: true, opacity: 0.68 });
  const porcelain = color(0xe0eeef),
    foam = color(0xe9fdff);
  const bowl = add(
    tub,
    new T.CylinderGeometry(0.162, 0.132, 0.113, 36, 1, true),
    porcelain,
    V(0, -0.055, 0),
  );
  bowl.material.side = T.DoubleSide;
  add(tub, new T.CylinderGeometry(0.134, 0.134, 0.01, 32), teal, V(0, -0.11, 0));
  // Two hinged braces support the bowl at Snow's working height.
  for (const d of [-1, 1]) {
    box(tub, steel, 0.018, 0.015, 0.224, V(0.075 * d, -0.123, 0.094));
    box(tub, teal, 0.029, 0.141, 0.021, V(0.075 * d, -0.06, 0.197));
  }
  const rim = add(tub, new T.TorusGeometry(0.161, 0.008, 9, 40), teal, V());
  rim.rotation.x = PI / 2;
  const surface = add(tub, new T.CylinderGeometry(0.154, 0.154, 0.006, 36), water, V(0, -0.023, 0));
  const foamPuffs = Array.from({ length: 16 }, (_, i) =>
    add(surface, new T.SphereGeometry(0.006 + 0.003 * (i % 3), 7, 5), foam, V()),
  );
  const feed = node(root, "supply"),
    hose = [link(feed, steel, 0.007), link(feed, steel, 0.007)],
    jet = link(feed, water, 0.006);
  const tip = add(feed, new T.CylinderGeometry(0.022, 0.016, 0.038, 12), teal, V());
  const joint = link(root, steel, 0.007);
  const line = link(root, steel, 0.007),
    claw = link(root, teal, 0.014);
  const damp = add(
    root,
    new T.CircleGeometry(1, 28),
    color(0x82b3c6, { transparent: true, opacity: 0.38, depthWrite: false }),
    V(0.775, 0.009, -5.42),
  );
  damp.rotation.x = -PI / 2;
  return { root, sets, tub, feed, tip, jet, hose, surface, foamPuffs, line, joint, claw, damp };
}
