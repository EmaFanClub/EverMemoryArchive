import {roomMeshes} from "./room-meshes.mjs";
import * as T from "three";
import { atmosphere } from "./atmosphere.mjs";
export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const STAR = 0xffd188;
export function glow(scene, pos, size, tint, alpha) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const c = canvas.getContext("2d"),
    g = c.createRadialGradient(48, 48, 0, 48, 48, 48);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.22, "#ffffff70");
  g.addColorStop(0.54, "#ffffff1c");
  g.addColorStop(1, "#ffffff00");
  c.fillStyle = g;
  c.fillRect(0, 0, 96, 96);
  const o = new T.Sprite(
    new T.SpriteMaterial({
      map: new T.CanvasTexture(canvas),
      color: tint,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      opacity: alpha,
    }),
  );
  o.position.copy(pos);
  o.scale.set(size, size, 1);
  scene.add(o);
  return o;
}
function shadow(scene, x, y, z, w, d, alpha = 0.52) {
  const can = document.createElement("canvas");
  can.width = can.height = 128;
  const c = can.getContext("2d"),
    g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [t, col] of [
    [0, "#090622"],
    [0.56, "#0b071dd0"],
    [1, "#07092900"],
  ])
    g.addColorStop(t, col);
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  const s = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(can),
      transparent: true,
      opacity: alpha,
      depthWrite: false,
    }),
  );
  s.rotation.x = -Math.PI / 2;
  s.position.set(x, y, z);
  scene.add(s);
  return s;
}
export async function room(scene, world) {
  scene.background = new T.Color(0x233963);
  scene.fog = new T.FogExp2(0x243673, 0.0033);
  let data = world?.data;
  const manager = new T.LoadingManager();
  if (world) {
    manager.setURLModifier(world.texture);
  } else {
    const response = await fetch("room.bin");
    if (!response.ok) throw Error("HD0 资源不可用");
    data = await response.arrayBuffer();
  }
  const {all,head,groups} = roomMeshes(data,new T.TextureLoader(manager));
  scene.add(all);
  const skyLight = new T.HemisphereLight(0xa1bdf7, 0xd09d85, 0.96);
  scene.add(skyLight);
  const moon = new T.DirectionalLight(0xb4d8ff, 1.1);
  moon.position.set(4, 5, 1);
  scene.add(moon);
  for (const [x, y, z, intensity, hue, range] of [
    [4, 1.01, -4.16, 2.95, 0xffad54, 3.7],
    [5.31, 1.06, -4.16, 2.2, 0xffb957, 2.8],
    [2.76, 1.36, -0.48, 3.6, 0xffb45a, 3.3],
    [3.98, 1.4, -1.1, 1.4, 0x83b3ff, 2.5],
    [1.4, 1.8, -2.2, 2.3, 0xffd5a1, 5],
    [3.28, 2.24, -2.93, 1.6, 0xffd9b9, 3.1],
  ]) {
    const light = new T.PointLight(hue, intensity, range, 1.6);
    light.position.set(x, y, z);
    scene.add(light);
    if (hue === 0xffad54 || hue === 0xffb957) glow(scene, V(x, y, z + 0.043), 1.05, hue, 0.36);
  }
  shadow(scene, 2.58, 0.018, -2, 1.72, 2.9);
  shadow(scene, 4.74, 0.008, -3.26, 2.4, 3.1);
  shadow(scene, 1.42, 0.017, -2, 0.94, 1.68);
  shadow(scene, 4.21, 0.01, -0.85, 2, 1.35);

  const rain = new Float32Array(6 * 880),
    stars = new Float32Array(3 * 510);
  let seed = 617;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < rain.length; i += 6) {
    let x = 6.1 + rand() * 3.7,
      z = rand() * 19 - 12,
      y = rand() * 9 - 3;
    rain.set([x, y, z, x - 0.008, y + 0.088, z - 0.011], i);
  }
  for (let i = 0; i < stars.length; i += 3)
    stars.set([10 + rand() * 27, rand() * 9 - 5, rand() * 60 - 31], i);
  const rg = new T.BufferGeometry(),
    sg = new T.BufferGeometry();
  rg.setAttribute("position", new T.Float32BufferAttribute(rain, 3));
  sg.setAttribute("position", new T.Float32BufferAttribute(stars, 3));
  const precip = new T.LineSegments(
    rg,
    new T.LineBasicMaterial({
      color: 0x90c5ff,
      transparent: true,
      opacity: 0.29,
      depthWrite: false,
    }),
  );
  scene.add(precip);
  const lights = new T.Points(
    sg,
    new T.PointsMaterial({
      color: 0xffd391,
      size: 0.044,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }),
  );
  scene.add(lights);
  return {
    all,
    models: head.models,
    groups,
    tick: atmosphere(scene, all, skyLight, moon, precip, lights),
  };
}
