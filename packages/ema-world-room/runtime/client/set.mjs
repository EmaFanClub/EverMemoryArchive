import * as T from "three";
import { room, V, glow } from "./room.mjs";
import { loadPartner, decodePartner } from "../rig/partner.ts";
import { loadSnow } from "../rig/avatar.mjs";
export async function setup(canvas, mount) {
  const width = 900,
    height = 540;
  const r = new T.WebGLRenderer({
    canvas: canvas,
    antialias: true,
    alpha: false,
    powerPreference: "low-power",
    preserveDrawingBuffer: false,
  });
  r.setSize(width, height, false);
  const gl = r.getContext(),
    ext = gl.getExtension("WEBGL_debug_renderer_info");
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(45, width / height, 0.013, 130);
  // A portable mount is complete: never probe a private developer asset, even
  // when a file is missing or invalid. Reuse buffers, never actor instances.
  let hd0, assets;
  if (mount) {
    const decode = pack => decodePartner(pack.data, pack.id);
    assets = Object.assign([], { partner: decode(mount.partner) });
    if (mount.player) assets.player = decode(mount.player);
    hd0 = await room(scene, mount.world);
  } else {
    let partner;
    const same = document.documentElement.hasAttribute("data-match-appearance");
    [hd0, assets, partner] = await Promise.all([room(scene), same ? [] : loadSnow(), loadPartner(document.documentElement.dataset)]);
    if (same && !partner) throw Error("缺少同款外观");
    if (partner) assets.partner = partner;
  }
  const stage = new T.Group();
  scene.add(stage);
  const { PI, sin, cos, min, max } = Math;
  const clamp = (x) => min(1, max(0, x)),
    mix = (x, y, t) => x + (y - x) * t;
  const ease = (a, b, t) => {
    let u = clamp((t - a) / (b - a));
    return u * u * (3 - 2 * u);
  };
  const group = (x, y, z) => {
    let q = new T.Group();
    scene.add(q);
    q.position.set(x, y, z);
    return q;
  };
  const hinge = group(4.62, 0, -6.86),
    chair = group(4.12, 0, -1.15);
  for (const m of hd0.all.children.slice()) {
    const part = m.userData.fixture;
    if (part === "Door") hinge.attach(m);
    if (part === "Chair") {
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i);
        if (y > 0.52) pos.setY(i, 0.52 + (y - 0.52) * 0.265);
      }
      pos.needsUpdate = true;
      chair.attach(m);
    }
    if (part === "Keys") {
      m.position.z = -0.108;
      m.position.x = -0.054;
    }
    if (part === "Cushion") m.position.set(0.484, 0, 0.019);
  }
  function box(s, p, color, basic = false) {
    let m = new T.Mesh(
      new T.BoxGeometry(...s),
      basic ? new T.MeshBasicMaterial({ color }) : new T.MeshLambertMaterial({ color }),
    );
    m.position.set(...p);
    scene.add(m);
    return m;
  }
  box([2, 0.02, 2], [5, -0.13, -7.78], 0x513a38);
  box([2.8, 3, 0.02], [5, 1.2, -8.55], 0x473643);
  box([1, 0.02, 1], [5, 2.15, -7.4], 0xcca16c);
  for (let i = 0; i < 13; i++) box([0.033, 2.45, 0.016], [4.05 + i * 0.16, 1.1, -8.526], 0xd39564);
  const entryLamp = new T.PointLight(0xffbf79, 2.6, 3);
  entryLamp.position.set(4.85, 1.68, -6.56);
  scene.add(entryLamp);
  const hallLamp = new T.PointLight(0xffbb87, 1.7, 3);
  hallLamp.position.set(3.05, 1.74, -4.99);
  scene.add(hallLamp);
  const deskLamp = new T.PointLight(0x89e5ff, 0.159, 0.91);
  deskLamp.position.set(4.1, 0.96, -0.57);
  scene.add(deskLamp);
  const monitor = document.createElement("canvas");
  monitor.width = 768;
  monitor.height = 420;
  const ctx = monitor.getContext("2d"),
    screenMap = new T.CanvasTexture(monitor);
  screenMap.colorSpace = T.SRGBColorSpace;
  const screen = new T.Mesh(
    new T.PlaneGeometry(0.598, 0.326),
    new T.MeshBasicMaterial({ map: screenMap }),
  );
  screen.position.set(4.099, 1.009, -0.264);
  screen.rotation.y = PI;
  scene.add(screen);
  function game(t) {
    const g = ctx.createLinearGradient(0, 0, 0, 420);
    g.addColorStop(0, "#131248");
    g.addColorStop(1, "#584ba1");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 768, 420);
    function dot(x, y, s, c) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x, y, s, 0, PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 132; i++) {
      let x = (i * 957 + 9000 - t * (12 + (i % 56))) % 790;
      dot(x, (i * 109) % 420, (i % 3) * 0.68 + 0.6, "#ffffffad");
    }
    dot(587, 139, 87, "#a598fa");
    dot(610, 116, 74, "#ccb4fe");
    for (let i = 0; i < 3; i++) {
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#e4d3ff94";
      ctx.beginPath();
      ctx.ellipse(589, 130, 130 + i * 9, 23, -0.44, 0, PI);
      ctx.stroke();
    }
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(0, 420);
      for (let x = 0; x < 820; x += 7)
        ctx.lineTo(
          x,
          318 + 28 * i + sin(x * 0.02 + t * (1 + i)) * 18 + cos(x * 0.024 + t * (1 + i)) * 12,
        );
      ctx.lineTo(810, 420);
      ctx.fillStyle = ["#665093", "#363072", "#1c2355"][i];
      ctx.fill();
    }
    if (t < 26.78) {
      const y = 202 + sin(2.3 * t) * 69;
      for (let i = 0; i < 18; i++)
        dot(224 - i * 11, y + sin(i * 0.54 + t * 5) * i * 0.88, 9 - i * 0.41, "#82ffe7a7");
      ctx.save();
      ctx.translate(223, y);
      ctx.rotate(cos(t * 2.3) * 0.29);
      ctx.fillStyle = "#fdd99a";
      ctx.beginPath();
      ctx.moveTo(-19, 0);
      ctx.lineTo(-54, -22);
      ctx.lineTo(-44, 0);
      ctx.lineTo(-54, 22);
      ctx.fill();
      ctx.fillStyle = "#9cfaff";
      ctx.beginPath();
      ctx.ellipse(0, 0, 40, 24, 0, 0, PI * 2);
      ctx.fill();
      dot(15, -5, 5, "#2a3867");
      ctx.restore();
      for (let i = 0; i < 6; i++) {
        let x = 224 + ((i * 133 + 13300 - t * 241) % 800),
          v = 202 + 69 * sin(2.3 * t + x * 0.011 - 2.464);
        if (x > 240) {
          ctx.save();
          ctx.translate(x, v);
          ctx.rotate(PI / 4);
          ctx.fillStyle = "#ffdb72";
          ctx.fillRect(-12, -12, 24, 24);
          ctx.restore();
          dot(x, v, 6, "white");
        }
      }
      ctx.fillStyle = "#fff";
      ctx.font = "bold 26px Segoe UI";
      ctx.fillText("STAGE  03", 32, 46);
      ctx.fillText(("000000" + Math.floor(5210 + t * 51)).slice(-6), 616, 47);
      ctx.fillStyle = "#9dfff1";
      ctx.fillRect(36, 378, 690 * (0.25 + t / 36), 9);
    } else {
      ctx.fillStyle = "#101532b3";
      ctx.fillRect(0, 0, 768, 420);
      ctx.fillStyle = "#ffe9a4";
      ctx.textAlign = "center";
      ctx.font = "bold 68px Segoe UI";
      ctx.fillText("STAGE CLEAR", 384, 224);
      ctx.font = "bold 28px Segoe UI";
      ctx.fillStyle = "#cbefff";
      ctx.fillText("★     ★     ★", 384, 282);
      ctx.textAlign = "start";
    }
    screenMap.needsUpdate = true;
  }
  function softShadow() {
    const c = document.createElement("canvas");
    c.width = c.height = 96;
    const a = c.getContext("2d"),
      g = a.createRadialGradient(48, 48, 0, 48, 48, 48);
    g.addColorStop(0, "#0b0a28ed");
    g.addColorStop(0.55, "#130d24a0");
    g.addColorStop(1, "#090d2100");
    a.fillStyle = g;
    a.fillRect(0, 0, 96, 96);
    const m = new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshBasicMaterial({
        map: new T.CanvasTexture(c),
        transparent: true,
        depthWrite: false,
      }),
    );
    m.rotation.x = -PI / 2;
    scene.add(m);
    return m;
  }
  const shade = [0, 1].map(() => [softShadow(), softShadow(), softShadow()]);
  return { scene, assets, r, cam, stage, game, chair, hd0, hinge, deskLamp, shade };
}
