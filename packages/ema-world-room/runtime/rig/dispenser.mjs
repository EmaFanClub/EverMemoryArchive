import * as T from "three";
import { tap, flowStart, flowEnd, capacity, levelAt, cupUnderTap } from "../scene/prop-layout.mjs";
import { V, ease, pitch, slerp } from "./math.mjs";

// An under-counter drinking tap: the standard sink is above Snow's arm reach.
// All positions are shared with the interaction marks; no Unity edits or fluids.
export function waterStation(stage) {
  const root = new T.Group();
  root.name = "HD0.drinkingTap";
  root.position.set(tap.x, tap.y, -tap.z);
  stage.add(root);
  const enamel = new T.MeshStandardMaterial({ color: 0xe6e2d8, roughness: 0.45 });
  const steel = new T.MeshStandardMaterial({ color: 0x80939c, roughness: 0.3, metalness: 0.32 });
  const deep = new T.MeshStandardMaterial({ color: 0x263849, roughness: 0.44 });
  const light = new T.MeshBasicMaterial({ color: 0xb2efe4 });
  function part(geometry, material, x, y, z) {
    const m = new T.Mesh(geometry, material);
    m.position.set(x, y, z);
    root.add(m);
    return m;
  }
  const box = (mat, w, h, d, y, z) => part(new T.BoxGeometry(w, h, d), mat, 0, y, z);
  const cylinder = (mat, r, h, y, z = 0) => part(new T.CylinderGeometry(r, r, h, 24), mat, 0, y, z);
  box(enamel, 0.177, 0.334, 0.045, -0.065, -0.099);
  box(deep, 0.15, 0.218, 0.007, -0.1, -0.074);
  box(enamel, 0.175, 0.061, 0.157, 0.051, -0.012);
  box(steel, 0.175, 0.012, 0.157, 0.014, -0.012);
  box(light, 0.052, 0.004, 0.003, 0.043, 0.067);
  cylinder(steel, 0.013, 0.022, 0.008);
  cylinder(deep, 0.009, 0.005, -0.002);
  box(enamel, 0.175, 0.015, 0.15, -0.23, -0.016);
  box(steel, 0.145, 0.004, 0.125, -0.22, -0.013);
  for (let i = -3; i <= 3; i++) box(deep, 0.117, 0.002, 0.005, -0.217, -0.01 + 0.013 * i);
  const stream = cylinder(
    new T.MeshBasicMaterial({ color: 0x8de3ff, transparent: true, opacity: 0.84 }),
    0.0034,
    1,
    0,
  );
  stream.name = "HD0.waterStream";
  stream.visible = false;
  const target = V(cupUnderTap.x, cupUnderTap.y, -cupUnderTap.z);
  return function pour(b, poses, at, facing, drawer = 0) {
    root.position.z = -tap.z - 0.234 * ease(0, 0.39, drawer);
    const j = b.job,
      active = j?.phase === "pour";
    stream.visible = active && j.t >= flowStart && j.t < flowEnd;
    light.color.setHex(stream.visible ? 0x83deff : 0xb2efe4);
    if (!active) return;
    const g = poses[j.actor],
      q = facing[j.actor],
      t = j.t;
    const k = ease(0.02, flowStart, t) * (1 - ease(flowEnd + 0.08, 2.8, t));
    at.lerp(target, k);
    at.y += 0.011 * Math.sin(k * Math.PI);
    g.spine = slerp(g.spine, q.clone().multiply(pitch(0.145)), k);
    g.head = slerp(g.head, q.clone().multiply(pitch(0.33)), k);
    if (stream.visible) {
      const length = tap.y - at.y + 0.045 - (0.065 * levelAt(b)) / capacity;
      stream.position.y = -length / 2;
      stream.scale.set(1 + 0.12 * Math.sin(35 * t), length, 1);
    }
  };
}
