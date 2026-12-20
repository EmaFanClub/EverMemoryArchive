import * as T from "three";
import { V, pitch, slerp, pulse } from "./math.mjs";
import { reach } from "./service.mjs";
import { add, detach, localGeometry } from "./prop-parts.mjs";
import { settable } from "../scene/climate-model.mjs";

const view = Symbol.for("HD0.climate.view");
const hue = { cool: 0x84ebff, dry: 0xb1abff, heat: 0xffb470, fan: 0x8bf3bc };
const ink = (color) => new T.MeshBasicMaterial({ color, toneMapped: false });
const named = (o, k) => {
  o.name = "HD0.climate." + k;
  return o;
};

// The wall unit shares merged draws with distant HD0 props. Identify both
// original fins by their two end planes. Only mask a full 12-triangle box.
function splitUnit(root, room, lamp) {
  const pivots = [];
  for (const mesh of room.children) {
    const name = mesh.material?.name;
    if (name !== "M_PlasticWhite" && name !== "M_LEDGreen") continue;
    const g = mesh.geometry,
      a = g.attributes.position,
      groups = [[], [], []];
    const inPart = (i) => {
      const x = a.getX(i),
        y = a.getY(i),
        z = a.getZ(i);
      if (name === "M_LEDGreen")
        return x > 0.26 && x < 0.263 && y > 2.295 && y < 2.301 && z > -3.697 && z < -3.689 ? 2 : -1;
      if (y < 2.23 || y > 2.262 || Math.abs(Math.abs(z + 3.4) - 0.365) > 0.0001) return -1;
      if ((x > 0.166 && x < 0.169) || (x > 0.231 && x < 0.234)) return 0;
      if ((x > 0.115 && x < 0.117) || (x > 0.184 && x < 0.185)) return 1;
      return -1;
    };
    for (let i = 0; i < a.count; i += 3) {
      const group = inPart(i);
      if (group >= 0 && inPart(i + 1) === group && inPart(i + 2) === group)
        groups[group].push(i, i + 1, i + 2);
    }
    groups.forEach((ids, i) => {
      if (ids.length !== 36) return;
      const at = i === 2 ? V(0.261, 2.298, -3.693) : V(i ? 0.15 : 0.2, 2.246, -3.4);
      const part = named(
        add(root, localGeometry(g, ids, at), i === 2 ? lamp : mesh.material.clone(), at),
        i === 2 ? "led" : "fin" + i,
      );
      if (i !== 2) pivots.push([part, i ? 0.175 : 0.4]);
      detach(g, new Set(ids));
    });
  }
  return (blade) => {
    // HD0 encloses the back edges behind a 2.22 m high solid sill.
    // The linkage must translate out of the slot before the fins rotate.
    const out = Math.min(1, blade / 0.17);
    for (const [part, bias] of pivots) {
      part.rotation.z = bias - blade;
      part.position.x = (bias === 0.4 ? 0.2 : 0.15) + out * (bias === 0.4 ? 0.046 : 0.048);
      part.position.y = 2.246 + out * (0.006 - 0.016 * Math.sin(blade));
    }
  };
}

function display(parent, at, size, material) {
  const panel = new T.Group();
  parent.add(panel);
  panel.position.copy(at);
  panel.rotation.y = Math.PI / 2;
  panel.scale.setScalar(size);
  const strokes = new T.BoxGeometry(1, 0.146, 0.04);
  const symbols = [
    "abcdef",
    "bc",
    "abged",
    "abgcd",
    "fgbc",
    "afgcd",
    "afgecd",
    "abc",
    "abcdefg",
    "abfgcd",
  ];
  const seg = [];
  for (const j of [0, 1]) {
    const x = j ? 0.73 : -0.73;
    for (const [k, dx, y, vert] of [
      ["a", 0, 1.08],
      ["b", 0.54, 0.54, 1],
      ["c", 0.54, -0.54, 1],
      ["d", 0, -1.08],
      ["e", -0.54, -0.54, 1],
      ["f", -0.54, 0.54, 1],
      ["g", 0, 0],
    ]) {
      const o = add(panel, strokes, material, V(x + dx, y, 0));
      if (vert) o.rotation.z = Math.PI / 2;
      seg.push([o, j, k]);
    }
  }
  add(panel, new T.RingGeometry(0.124, 0.21, 16), material, V(1.81, 0.929, 0));
  let last;
  return (n) => {
    panel.visible = n != null;
    if (!panel.visible || last === n) return;
    last = n;
    const digits = String(n).padStart(2, "0");
    for (const [o, j, k] of seg) o.visible = symbols[digits[j]].includes(k);
  };
}

function kit(stage, room) {
  const root = named(new T.Group(), "root");
  stage.add(root);
  globalThis[Symbol.for("HD0.climate.mesh")] = root;
  root.userData.climate = "unit";
  const led = ink(0x163531),
    lit = ink(0x9efbf0),
    white = ink(0xe5fffc),
    dark = ink(0x172e35);
  const tilt = splitUnit(root, room, led);
  const target = display(root, V(0.263, 2.351, -3.637), 0.015, lit);
  const panel = named(new T.Group(), "panel");
  panel.userData.climate = "panel";
  root.add(panel);
  panel.position.set(2.25, 0.669, -4.006);
  const shell = new T.MeshStandardMaterial({ color: 0xfff6e7, roughness: 0.54 });
  const rect = (w, h, r, x, y, d, mat) => {
    const b = new T.Shape(),
      u = w / 2,
      v = h / 2;
    b.moveTo(-u + r, -v);
    b.lineTo(u - r, -v);
    b.quadraticCurveTo(u, -v, u, -v + r);
    b.lineTo(u, v - r);
    b.quadraticCurveTo(u, v, u - r, v);
    b.lineTo(-u + r, v);
    b.quadraticCurveTo(-u, v, -u, v - r);
    b.lineTo(-u, -v + r);
    b.quadraticCurveTo(-u, -v, -u + r, -v);
    const o = add(
      panel,
      new T.ExtrudeGeometry(b, {
        depth: d,
        curveSegments: 5,
        bevelSize: 0.0015,
        bevelThickness: 0.001,
        bevelSegments: 2,
      }),
      mat,
      V(x, y, 0),
    );
    o.rotation.y = Math.PI / 2;
    return o;
  };
  rect(0.159, 0.196, 0.018, 0, 0, 0.028, shell);
  rect(0.142, 0.097, 0.013, 0.029, 0.034, 0.002, dark);
  const reading = display(panel, V(0.033, 0.036, 0.017), 0.022, white);
  const bars = [0, 1, 2].map((i) =>
    add(
      panel,
      new T.BoxGeometry(0.002, 0.008 + 0.008 * i, 0.006),
      lit,
      V(0.033, 0.019 + 0.004 * i, -0.035 - 0.009 * i),
    ),
  );
  const button = named(new T.Group(), "button");
  panel.add(button);
  button.position.set(0.04, -0.045, 0.032);
  const key = add(button, new T.CylinderGeometry(0.025, 0.027, 0.013, 32), dark, V());
  key.rotation.z = Math.PI / 2;
  const ring = add(
    button,
    new T.RingGeometry(0.011, 0.013, 32, 1, 0.61, Math.PI * 2 - 1.22),
    lit,
    V(0.0068, 0, 0),
  );
  ring.rotation.order = "YXZ";
  ring.rotation.y = Math.PI / 2;
  ring.rotation.z = Math.PI / 2;
  add(button, new T.BoxGeometry(0.002, 0.013, 0.0025), lit, V(0.007, 0.009, 0));
  for (const dz of [-0.018, -0.031, -0.044])
    add(panel, new T.BoxGeometry(0.001, 0.003, 0.006), dark, V(0.03, -0.045, dz));
  return (c, press) => {
    tilt(c?.blade || 0);
    const on = c?.power,
      setting = on && settable(c.mode);
    led.color.set(on ? 0x6bffc1 : 0x152525);
    lit.color.set(on ? hue[c.mode] : 0x9cabb5);
    target(setting ? c.setting : null);
    reading(setting ? c.setting : Math.round(c?.temperature ?? 28.5));
    button.position.x = 0.04 - 0.005 * press;
    bars.forEach((b, i) => {
      b.visible = c?.flow > [0.01, 0.41, 0.78][i];
    });
  };
}

export function createClimate(stage) {
  let paint;
  return (s, poses) => {
    globalThis[view] = null;
    if (!paint) {
      const room = stage.parent?.getObjectByName("HD0");
      if (!room) return;
      paint = kit(stage, room);
    }
    const c = s.climate,
      v = c?.job;
    const t = v?.phase === "press" ? v.t : 0;
    const press = pulse(1.04, 1.16, 1.4, 1.56, t);
    paint(c, press);
    if (!c) return;
    if (v && v.phase !== "away") {
      const w = v.maker ? s.a : s.p;
      globalThis[view] = { x: w.x, z: w.z };
    } else if (
      ((c.by != null && s.now - c.changed < 7.5) ||
        (s.rehearsal?.id === "climate" &&
          s.rehearsal.status === "running" &&
          c.changed != null &&
          (!c.power || (c.remaining > 0 && c.remaining < 5)))) &&
      !s.daily &&
      !s.hug
    )
      globalThis[view] = { unit: true };
    if (!t) return;
    const g = poses[v.maker],
      k = pulse(0.08, 0.85, 1.62, 2.39, t);
    g.head = slerp(g.head, g.q.clone().multiply(pitch(0.22)), k);
    g.spine = slerp(g.spine, g.q.clone().multiply(pitch(0.078)), k);
    const shift = pulse(0.72, 1.15, 1.43, 1.77, t);
    reach(g, 0, V(2.343 - 0.051 * shift, 0.624, -3.974), k, 0.22);
  };
}
