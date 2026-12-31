import * as T from "three";
import { drawSleeve } from "../scene/cover.mjs";
import { V, ease, yaw, pitch } from "./math.mjs";
const half = Math.PI / 2;
const slots = [1.71455, 3.19784, 1.83855];
const colors = [0x95cfff, 0xf29c75, 0x95d4ac];
const platter = V(0.215, 0.5635, -1.54),
  table = V(0.201, 0.466, -2.335);
const choose = (mat, x, y, z) => {
  const i = slots.findIndex((n) => Math.abs(z + n) < 0.00304);
  if (
    (mat === "M_Paper" || mat === "M_Records") &&
    y < 0.427 &&
    i >= 0 &&
    x < 0.4 &&
    (i !== 1 || y < 0.336)
  )
    return "hide";
  if (mat === "M_Walnut" && x >= 0.402 - 1e-5 && x < 0.422 && y >= 0.104 && y < 0.426)
    return z > -2 ? "left" : "right";
  if (mat === "M_Brass" && x > 0.419 && y < 0.401) return z > -2 ? "left" : "right";
  if (y < 0.526 || x > 0.396 || z < -1.825 || z > -1.37) return "";
  if (mat === "M_Acrylic") return "lid";
  if (mat === "M_Vinyl" || mat === "M_VinylTop") return "hide";
  if (
    mat === "M_Felt" ||
    (mat === "M_Aluminium" && Math.hypot(x - platter.x, z - platter.z) < 0.153)
  )
    return "wheel";
  if (
    (mat === "M_Stainless" && z < -1.563) ||
    (mat === "M_Steel" && y > 0.574 && x < 0.099) ||
    mat === "M_Brass" ||
    mat === "M_PlasticBlack"
  )
    return "arm";
  return "";
};
// Classify connected hardware in the interleaved HD0 mesh by its measured
// bounds, never by export indices. Keep the static triangles in the existing
// draw call. On reactivation the original vertex attributes are still intact.
function separate(room, groups) {
  const materials = new Set([
    "M_Paper",
    "M_Records",
    "M_Walnut",
    "M_Brass",
    "M_Acrylic",
    "M_Vinyl",
    "M_VinylTop",
    "M_Aluminium",
    "M_Felt",
    "M_Stainless",
    "M_Steel",
    "M_PlasticBlack",
  ]);
  for (const mesh of room.children) {
    const name = mesh.material?.name;
    if (!materials.has(name) || mesh.userData.fixture) continue;
    const src = mesh.geometry,
      a = src.attributes.position;
    // Rebuild our own moving hardware on remount but never put triangles
    // already claimed by another prop (phone, remote, book) back in HD0.
    const remaining=src.index && new Set();
    if(remaining)for(let i=0;i<src.index.count;i+=3)remaining.add(src.index.getX(i));
    const batches = new Map();
    for (let j = 0; j < a.count; j += 3) {
      const x = (a.getX(j) + a.getX(j + 1) + a.getX(j + 2)) / 3;
      const y = (a.getY(j) + a.getY(j + 1) + a.getY(j + 2)) / 3;
      const z = (a.getZ(j) + a.getZ(j + 1) + a.getZ(j + 2)) / 3;
      let part = "";
      if (
        x >= -0.002 &&
        x < 0.434 &&
        y < 0.63 &&
        z <= -1.092 &&
        (z >= -2.909 || (z >= -3.201 && z <= -3.194 && y < 0.336))
      ) {
        part = choose(name, x, y, z);
        if (
          name === "M_Walnut" &&
          (Math.min(a.getX(j), a.getX(j + 1), a.getX(j + 2)) < 0.4019 ||
            Math.max(a.getX(j), a.getX(j + 1), a.getX(j + 2)) < 0.4199)
        )
          part = "";
      }
      if(!part&&remaining&&!remaining.has(j))continue;
      if (!batches.has(part)) batches.set(part, []);
      batches.get(part).push(j, j + 1, j + 2);
    }
    if (batches.size === 1 && batches.has("")) continue;
    src.setIndex(batches.get("") ?? []);
    for (const [id, idx] of batches) {
      if (!id || id === "hide") continue;
      const g = new T.BufferGeometry();
      for (const [key, attr] of Object.entries(src.attributes)) g.setAttribute(key, attr);
      g.setIndex(idx);
      const mat =
        id === "lid"
          ? new T.MeshPhongMaterial({
              color: 0xc8e8ff,
              side: T.DoubleSide,
              opacity: 0.135,
              transparent: true,
              depthWrite: false,
              shininess: 73,
            })
          : mesh.material;
      const p = new T.Mesh(g, mat);
      p.name = id + "." + name;
      p.position.copy(groups[id].position).negate();
      groups[id].add(p);
      if (id === "lid") {
        const outline = new T.LineSegments(
          new T.EdgesGeometry(g, 32),
          new T.LineBasicMaterial({ color: 0xd0edff, transparent: true, opacity: 0.49 }),
        );
        outline.position.copy(p.position);
        groups[id].add(outline);
      }
    }
  }
}
export function createVinyl(stage, room) {
  if (!room) return null;
  const root = new T.Group();
  root.name = "HD0.turntable";
  stage.add(root);
  function pivot(name, x, y, z) {
    const group = new T.Group();
    group.name = name;
    group.position.set(x, y, z);
    root.add(group);
    return group;
  }
  const lid = pivot("lid", 0.041, 0.536, -1.6);
  const wheel = pivot("wheel", 0.215, 0.55, -1.54);
  const arm = pivot("arm", 0.115, 0.58, -1.75);
  const left = pivot("left", 0.411, 0.262, -1.103),
    right = pivot("right", 0.411, 0.262, -2.897);
  separate(room, { lid, arm, wheel, left, right });
  function mesh(parent, name, g, m, x = 0, y = 0, z = 0) {
    const obj = new T.Mesh(g, m);
    obj.name = name;
    obj.position.set(x, y, z);
    parent.add(obj);
    return obj;
  }
  const jackets = slots.map((z, n) => {
    const g = pivot("jacket" + n, 0.232, 0.26, -z);
    let map;
    if (typeof document !== "undefined") {
      map = new T.CanvasTexture(drawSleeve(document.createElement("canvas"), n));
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 4;
    }
    const edge = new T.MeshLambertMaterial({ color: colors[n] });
    const front = map ? new T.MeshBasicMaterial({ map }) : edge;
    mesh(g, "sleeve", new T.BoxGeometry(0.315, 0.315, 0.0038), [
      edge,
      edge,
      edge,
      edge,
      front,
      front,
    ]);
    g.userData.album = n;
    return g;
  });
  const disc = pivot("record", ...platter.toArray());
  const groove = new T.MeshPhongMaterial({ color: 0x12121c, specular: 0x5e5268, shininess: 47 });
  mesh(disc, "vinyl", new T.CylinderGeometry(0.147, 0.147, 0.004, 96), groove);
  const ringMat = new T.MeshStandardMaterial({
    color: 0x302b3a,
    roughness: 0.46,
    side: T.DoubleSide,
  });
  for (let j = 0; j < 15; j++) {
    const r = 0.054 + j * 0.00625;
    mesh(
      disc,
      "grooves",
      new T.RingGeometry(r, r + (j % 4 ? 0.00046 : 0.0014), 84),
      ringMat,
      0,
      0.00214,
    ).rotation.x = -half;
  }
  const ink = new T.MeshBasicMaterial();
  mesh(disc, "paper label", new T.CylinderGeometry(0.047, 0.047, 0.0048, 64), ink);
  mesh(
    disc,
    "mark",
    new T.BoxGeometry(0.015, 0.005, 0.006),
    new T.MeshBasicMaterial({ color: 0xfff9cb }),
    0.03,
    0,
    0,
  );
  const led = mesh(
    root,
    "pilot",
    new T.SphereGeometry(0.004, 12, 8),
    new T.MeshBasicMaterial(),
    0.365,
    0.544,
    -1.78,
  );
  const flat = yaw(half).multiply(pitch(-half));
  let prev = 0,
    lastSecond = null,
    grooveTime = 0,
    angle = 0;
  function update(v, time) {
    const i = v?.selected ?? 0;
    const span = Math.max(0, Math.min(0.1, time - prev));
    prev = time;
    const k = ease(0, 1, v?.lid || 0);
    lid.rotation.z = k * 1.19;
    lid.position.x = 0.041 + 0.071 * k;
    left.rotation.y = -0.92 * ease(0, 1, v?.door || 0);
    right.rotation.y = -left.rotation.y;
    if (v?.phase === "playing" || v?.phase === "lowering")
      grooveTime = v.length > 0 ? v.seconds / v.length : 0;
    const prog = grooveTime;
    const u = ease(0.07, 0.8, v?.arm || 0);
    arm.rotation.y = 0.28 * (1 - u) + (0.025 - 0.35 * prog) * u;
    arm.position.y = 0.5875 + 0.012 * (1 - ease(0.71, 1, v?.arm || 0));
    // 33 1/3 rpm, following the audio clock. On a seek move the needle,
    // not the label; preserve angular position over pause/resume.
    const speed = (Math.PI * 2 * 100) / 180;
    if (v?.phase === "playing") {
      const elapsed = v.seconds - (lastSecond ?? v.seconds);
      angle += speed * (elapsed >= 0 && elapsed < 0.5 ? elapsed : span);
      lastSecond = v.seconds;
    } else {
      lastSecond = null;
      if (v?.spin > 0) angle += span * speed * v.spin;
    }
    wheel.rotation.y = -angle;
    led.material.color.set(!v?.power ? 0x332229 : v.phase === "playing" ? 0x89fff0 : 0xffa559);
    const move = v?.move,
      where = v?.where ?? "shelf";
    const kind = move?.kind,
      t = move?.progress || 0;
    let sleeve = where === "shelf" ? 0 : 1;
    let on = where === "deck" ? 1 : 0;
    if (kind === "take") sleeve = t;
    if (kind === "place") on = t;
    if (kind === "unload") on = 1 - t;
    if (kind === "return") {
      if (where === "deck") {
        on = Math.max(0, 1 - t * 1.92);
        sleeve = Math.min(1, (1 - t) * 2.087);
      } else sleeve = 1 - t;
    }
    for (const [n, jacket] of jackets.entries()) {
      const amt = n === i ? sleeve : 0;
      const draw = ease(0, 0.36, amt),
        lift = ease(0.32, 0.76, amt),
        set = ease(0.62, 1, amt);
      const front = n === i ? 0.056 * (1 - draw) : 0;
      jacket.position.set(
        0.232 + 0.379 * draw + front - 0.41 * set - (n === 1 ? 0.072 * (1 - draw) : 0),
        0.26 + 0.383 * lift - 0.177 * set - (n === 1 ? 0.0825 * (1 - lift) : 0),
        -slots[n] + (-2.335 + slots[n]) * ease(0.41, 0.82, amt),
      );
      jacket.quaternion.identity().slerp(flat, ease(0.42, 0.87, amt));
      if (n === i && kind === "flip" && where === "sleeve") {
        jacket.position.y += 0.194 * Math.sin(Math.PI * t);
        jacket.rotateX(Math.PI * ease(0, 1, t));
      }
    }
    const flip = kind === "flip" ? Math.sin(t * Math.PI) : 0;
    const slide = ease(0, 0.4, on),
      rise = ease(0.36, 0.58, on);
    const travel = ease(0.5, 0.84, on),
      lower = ease(0.82, 1, on);
    disc.visible = on > 0.001;
    disc.position.set(
      table.x + (platter.x - table.x) * travel + 0.048 * Math.sin(Math.PI * travel),
      0.462 + 0.192 * rise - 0.0905 * lower + flip * 0.19,
      table.z + 0.33 * slide + 0.465 * travel,
    );
    disc.rotation.set(0, -angle, kind === "flip" ? Math.PI * ease(0, 1, t) : 0, "YXZ");
    const side = (v?.side || 0) ^ (kind === "flip" && t > 0.5 ? 1 : 0);
    ink.color.set(colors[i]);
    if (side) ink.color.offsetHSL(0.1, -0.15, -0.17);
  }
  return { root, update };
}
