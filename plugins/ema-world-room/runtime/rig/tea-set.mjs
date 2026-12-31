import { detach, localGeometry, add, vapour } from "./prop-parts.mjs";
import * as T from "three";
import { V, PI } from "./math.mjs";

// Use the actual HD0 electric kettle, and the stoneware and cork patterns
// from the low table for a second, colour-coded pair. Desk/coffee/bedside
// drinks never share liquid, ownership or triangles with the new infusion.
const K = V(3.77, 0.896, -6.63),
  M = V(1.37, 0.4255, -1.76);
export const base = V(3.418, 0.545, -6.024);
export const marks = [V(3.534, 0.57, -6.015), V(3.65, 0.57, -6.015)];
export const rests = [V(2.31, 0.537, -1.51), V(2.31, 0.537, -2.616)];
export const scale = 0.69,
  ceramic = 0.8;
const group = (parent, name) => {
  const g = new T.Group();
  g.name = "HD0.tea." + name;
  parent.add(g);
  return g;
};
const matte = (color) => new T.MeshStandardMaterial({ color, roughness: 0.62 });
function extract(room) {
  const shapes = {};
  for (const mesh of room?.children ?? []) {
    const name = mesh.material?.name;
    if (!["M_PaintWhite", "M_PlasticBlack", "M_Stoneware", "M_Cork"].includes(name)) continue;
    const g = mesh.geometry,
      a = g.attributes.position,
      skip = new Set();
    const pick = {};
    const kettle = name === "M_PaintWhite" || name === "M_PlasticBlack";
    for (let k = 0; k < a.count; k += 3) {
      const x = a.getX(k),
        y = a.getY(k),
        z = a.getZ(k);
      let id;
      if (kettle) {
        if (x < 3.68 || x > 3.889 || z < -6.72 || z > -6.54 || y < 0.879 || y > 1.084) continue;
        const h = (y + a.getY(k + 1) + a.getY(k + 2)) / 3;
        id =
          name === "M_PaintWhite"
            ? "shell"
            : h < 0.896
              ? "base"
              : h > 1.066 && x < 3.807
                ? "lid"
                : "trim";
        skip.add(k);
      } else {
        if (Math.abs(x - M.x) > 0.055 || Math.abs(z - M.z) > 0.077 || Math.abs(y - M.y) > 0.053)
          continue;
        id = name === "M_Cork" ? "mat" : "cup";
      }
      (pick[id] ??= []).push(k, k + 1, k + 2);
    }
    detach(g, skip);
    for (const [id, indices] of Object.entries(pick)) {
      const origin = kettle ? K : id === "mat" ? V(1.37, 0.3765, -1.76) : M;
      const shape = localGeometry(g, indices, origin);
      shapes[id] = new T.Mesh(shape, mesh.material);
      shapes[id].name = "HD0.tea." + id;
    }
  }
  return shapes;
}
const tube = (root, id, color, r) => {
  const mat = new T.MeshBasicMaterial({
    color,
    opacity: 0.83,
    transparent: true,
    depthWrite: false,
  });
  const seg = add(root, new T.CylinderGeometry(r, r * 0.88, 1, 10), mat, V());
  seg.name = "HD0.tea." + id;
  seg.visible = false;
  return (a, b) => {
    seg.visible = !!a;
    if (!a) return;
    seg.position.copy(a).lerp(b, 0.5);
    seg.scale.y = a.distanceTo(b);
    seg.quaternion.setFromUnitVectors(V(0, 1, 0), a.clone().sub(b).normalize());
  };
};
export function teaSet(stage, room) {
  const root = group(stage, "service"),
    shapes = extract(room);
  const oak = matte(0x85563e),
    edge = matte(0xd8b284),
    brass = matte(0xd7a169);
  // Snow's existing lower tap is 74 cm high. A fold-down ledge sits beside
  // its drip tray, not on the original adult-height worktop.
  add(root, new T.BoxGeometry(0.388, 0.026, 0.166), oak, V(3.547, 0.517, -6.041));
  add(root, new T.BoxGeometry(0.39, 0.005, 0.167), edge, V(3.547, 0.53, -6.041));
  for (const x of [3.39, 3.7]) {
    const brace = add(root, new T.BoxGeometry(0.014, 0.019, 0.176), brass, V(x, 0.453, -6.052));
    brace.rotation.x = -0.69;
  }
  const pot = group(root, "pot"),
    dock = group(root, "dock"),
    cap = group(pot, "cap");
  pot.scale.setScalar(scale);
  dock.scale.setScalar(scale);
  pot.position.copy(base);
  dock.position.copy(base);
  if (shapes.shell) pot.add(shapes.shell);
  if (shapes.trim) pot.add(shapes.trim);
  if (shapes.lid) cap.add(shapes.lid);
  if (shapes.base) dock.add(shapes.base);
  const led = add(
    root,
    new T.SphereGeometry(0.005, 10, 8),
    new T.MeshBasicMaterial(),
    V(3.419, 0.54, -5.964),
  );
  const tagMat = matte(0xffedbb);
  add(root, new T.BoxGeometry(0.232, 0.021, 0.022), oak, V(3.593, 0.699, -6.094));
  const items = group(root, "crockery");
  const cups = marks.map((v, i) => {
    const mug = group(items, "mug" + i);
    mug.position.copy(v);
    const shell = shapes.cup?.clone(),
      tint = i ? 0xf2b796 : 0x9bd3cb;
    if (shell) {
      shell.scale.setScalar(ceramic);
      shell.material = matte(tint);
      shell.material.side = T.DoubleSide;
      mug.add(shell);
    }
    const rim = add(
      mug,
      new T.TorusGeometry(0.0333, 0.0017, 7, 40),
      matte(0xfff0cb),
      V(0, 0.036, 0),
    );
    rim.rotation.x = PI / 2;
    const tag = group(items, "tag" + i);
    add(tag, new T.BoxGeometry(0.02, 0.02, 0.003), tagMat, V(0, 0, 0));
    add(tag, new T.SphereGeometry(0.004, 9, 6), matte(i ? 0xa7462d : 0x246a64), V(0, 0, 0.002));
    const sachet = add(items, new T.BoxGeometry(0.025, 0.026, 0.01), matte(0xbda67c), V());
    const string = tube(items, "thread" + i, 0xffe6ad, 0.0008);
    const tea = add(mug, new T.CircleGeometry(0.0317, 36), matte(0x9d4717), V(0, -0.027, 0));
    tea.rotation.x = -PI / 2;
    tea.name = "HD0.tea.surface";
    const stand = group(items, "saucer" + i);
    stand.position.copy(rests[i]);
    // Small oak sofa caddies, resting on the cushion beyond each outer hand.
    add(stand, new T.BoxGeometry(0.138, 0.098, 0.136), oak, V(0, -0.098, 0));
    add(stand, new T.BoxGeometry(0.148, 0.009, 0.142), edge, V(0, -0.047, 0));
    if (shapes.mat) {
      const mat = shapes.mat.clone();
      mat.position.y = -0.04;
      stand.add(mat);
    }
    return { mug, tea, stand, tag, sachet, string, steam: vapour(mug, 6) };
  });
  return {
    root,
    items,
    pot,
    cap,
    led,
    cups,
    steam: vapour(pot, 10),
    fill: tube(root, "tap", 0x91d2f7, 0.0033),
    pour: tube(root, "stream", 0xffd393, 0.0036),
  };
}
