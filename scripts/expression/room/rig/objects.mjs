import { fixtures } from "./house-lights.mjs";
import { buildMemos } from "./memos.mjs";
import { waterStation } from "./dispenser.mjs";
import * as T from "three";
import { buildShelves } from "./shelves.mjs";
import { createVinyl } from "./vinyl.mjs";
import { V, arm, around, blend, yaw, pitch, ease, pulse, slerp } from "./math.mjs";
import { stand, capacity, levelAt } from "../scene/prop-layout.mjs";

// The static room pass intentionally skips transparent glass and water. Read just
// the original glass parts out of the existing interleaved buffer. Never
// fetch a second room, export a mesh or mutate its source vertices.
function glassParts(data, x, y, z, halfHeight) {
  if (!data) return {};
  const size = new DataView(data).getUint32(0, true);
  if (size + 4 > data.byteLength) return {};
  const index = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
  const off = 4 + Math.ceil(size / 4) * 4;
  const parts = {};
  for (const { name, start, count } of index.objects) {
    if (name !== "M_Glass" && name !== "M_Water") continue;
    const src = new Float32Array(data, off + 4 * start, count),
      pos = [],
      normals = [];
    for (let i = 0; i + 23 < src.length; i += 24) {
      let inside = true;
      for (let j = i; j < i + 24; j += 8) {
        if (
          Math.abs(src[j] - x) > 0.036 ||
          Math.abs(src[j + 1] - y) > halfHeight ||
          Math.abs(src[j + 2] - z) > 0.036
        )
          inside = false;
      }
      if (!inside) continue;
      for (let j = i; j < i + 24; j += 8) {
        pos.push(src[j] - x, src[j + 1] - y, src[j + 2] - z);
        normals.push(src[j + 3], src[j + 4], src[j + 5]);
      }
    }
    if (pos.length) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
      parts[name] = g;
    }
  }
  return parts;
}
function glass(stage, room) {
  const cup = new T.Group();
  cup.name = "HD0.cup";
  const data = room?.children.find((m) => m.geometry?.attributes.position?.data?.array)?.geometry
    .attributes.position.data.array.buffer;
  const shape = glassParts(data, 3.79, 0.47, -4.28, 0.051);
  const tint = (color, opacity) =>
    new T.MeshPhongMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      shininess: 90,
      specular: 0xffffff,
      side: T.DoubleSide,
    });
  function part(name, geometry, mat, order) {
    const mesh = new T.Mesh(geometry, mat);
    mesh.name = name;
    mesh.renderOrder = order;
    cup.add(mesh);
    return mesh;
  }
  const shell = part(
    "glass",
    shape.M_Glass ?? new T.CylinderGeometry(0.034, 0.031, 0.1, 28, 1, true),
    tint(0xbbe4ff, 0.24),
    3,
  );
  const top = part(
    "surface",
    shape.M_Water ?? new T.CircleGeometry(0.029, 30).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
    tint(0x92e5fd, 0.86),
    2,
  );
  const body = part(
    "water",
    new T.CylinderGeometry(0.029, 0.026, 0.065, 32, 1, true),
    tint(0x49b9ed, 0.54),
    1,
  );
  for (const h of [0.049, -0.047]) {
    const rim = part(
      "rim",
      new T.TorusGeometry(h > 0 ? 0.032 : 0.03, 0.00145, 7, 36),
      tint(0xe2f4ff, 0.85),
      4,
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = h;
  }
  stage.add(cup);
  return {
    cup,
    shell,
    votive: glassParts(data, 0.12, 1.24, -3.74, 0.041).M_Glass,
    update(n) {
      body.visible = top.visible = n > 0;
      body.scale.y = n / capacity;
      body.position.y = -0.045 + (0.0325 * n) / capacity;
      top.position.y = 0.065 * (n / capacity - 1);
    },
  };
}

const dock = () => V(stand.x, stand.y, -stand.z);
export function createObjects(stage) {
  let model, lights, memos, projection, player, library, pour;
  let drinking;
  function grip(g, q, at, k = 1) {
    const hand = around(at, q, 0.037, -0.006, -0.008);
    const next = arm(q, 1, hand, -0.28, 0.09, 0.96, V(0.7, -0.84, -0.75), V(1, 0.15, 0), 0.68);
    g.arms[0] = blend(g.arms[0], next, k);
  }
  function pose(s, poses) {
    if (!stage.parent) return; // staging validation runs before the scene attaches
    if (!model) {
      const room = stage.parent.getObjectByName("HD0");
      model = glass(stage, room);
      pour = waterStation(stage);
      lights = fixtures(stage.parent, room, stage);
      player = createVinyl(stage, room);
      library = buildShelves(stage, room, s.library?.spines, model.votive);
      memos = buildMemos(stage, room);
      projection = { room, cup: model.cup, deck: player?.root, library: library?.root };
    }
    player?.update(s.vinyl, s.now);
    library?.update(s, poses[0]);
    const { cup } = model;
    drinking = null;
    const b = s.objects ?? { lights: [true, true], owner: -1, sips: capacity };
    lights(b.lights, b.night, s.household?.levels);
    memos(s, poses);
    model.update(levelAt(b));
    const j = b.job;
    const phase = j?.phase,
      t = j?.t;
    const facing = [yaw(s.p.yaw), yaw(s.a.yaw)];
    const hold = (i) => around(poses[i].hip, facing[i], 0.094, 0.113, 0.161);
    const reach = [0, 0];
    if (b.owner >= 0) reach[b.owner] = 1;
    let at = b.owner < 0 ? dock() : hold(b.owner),
      tilt = 0;
    const i = j?.actor;
    if (phase === "take" || phase === "put") {
      const u = phase === "take" ? t : 1.62 - t;
      const lean = pulse(0, 0.69, 0.84, 1.62, u),
        g = poses[i],
        q = facing[i];
      const k = ease(0.76, 1.62, u);
      reach[i] = ease(0.08, 0.76, u);
      g.hip.copy(around(g.hip, q, 0, -0.026 * lean, 0.035 * lean));
      g.spine = slerp(g.spine, q.clone().multiply(pitch(0.4)), lean);
      g.head = slerp(g.head, q.clone().multiply(pitch(0.53)), lean);
      at = dock().lerp(hold(i), k);
      at.y += 0.042 * Math.sin(Math.PI * k);
    } else if (["give", "waiting", "accept", "decline"].includes(phase)) {
      const k =
        phase === "give" ? ease(0, 0.95, t) : phase === "decline" ? 1 - ease(0, 0.95, t) : 1;
      const take = phase === "accept" ? ease(0.72, 1.7, t) : 0;
      const middle = poses[0].hip.clone().lerp(poses[1].hip, 0.5);
      middle.y += 0.143;
      at = hold(i)
        .lerp(middle, k)
        .lerp(hold(1 - i), take);
      at.y += 0.016 * Math.sin(Math.PI * (k + take));
      reach[i] = 1 - ease(0.04, 0.87, take);
      reach[1 - i] = phase === "accept" ? ease(0.01, 0.72, t) : 0;
      for (const [n, g] of poses.entries())
        g.head = slerp(g.head, facing[n].clone().multiply(pitch(0.235)), k * (1 - take));
    } else if (phase === "sip") {
      const sip = pulse(0, 0.85, 1.42, 2.2, t);
      tilt = pulse(0.55, 1.06, 1.24, 1.69, t) * 0.51;
      const g = poses[i];
      drinking = { i, sip, q: facing[i] };
      g.head = slerp(g.head, facing[i].clone().multiply(pitch(0.08 - 0.29 * tilt)), sip);
    }
    pour(b, poses, at, facing, s.stoolReturn?.sink ? 1 : s.meal?.cleanup?.drawer);
    const f = s.activities?.flow;
    const target = j?.actor ?? f?.actor;
    if (typeof document !== "undefined") {
      const w = target ? s.a : s.p;
      globalThis[Symbol.for("HD0.contacts.view")] =
        target == null
          ? null
          : {
              x: w.x,
              z: w.z,
              site:
                j?.kind === "memo"
                  ? "fridge"
                  : j?.serial && w.z > 4.82
                    ? "water"
                    : j
                      ? "night"
                      : f?.phase === "returning"
                        ? null
                        : f?.site,
            };
    }
    for (const [n, k] of reach.entries()) {
      if (k <= 0) continue;
      const q = facing[n],
        g = poses[n];
      grip(g, q, at, k);
    }
    cup.position.copy(at);
    cup.quaternion.copy(facing[i ?? b.owner] ?? yaw(0)).multiply(pitch(-tilt));
    globalThis[Symbol.for("HD0.objects.scene")] = projection;
  }
  function afterDraw(rigs, poses, t) {
    if (!drinking || !stage.parent) return;
    // Snow's mouth is measured from Head in the existing rig. Solve the near
    // edge of the tilted rim after the animated spine has moved the head.
    const { i, q, sip } = drinking,
      g = poses[i],
      cup = model.cup;
    const lips = around(rigs[i].pos("Head"), g.head, 0, 0.00218, 0.06103);
    const edge = V(0, 0.049, -0.032).applyQuaternion(cup.quaternion);
    cup.position.lerp(lips.sub(edge), sip);
    grip(g, q, cup.position);
    rigs[i].draw(g, t);
  }
  return { pose, afterDraw };
}
