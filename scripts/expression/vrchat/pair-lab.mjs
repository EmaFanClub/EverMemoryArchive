import { pairScores, fitHorizHug } from "../../../packages/ema-action-motion/dist/index.js";
import { profile, rehearse } from "./pair-rehearsal.mjs";
const $ = (s) => document.querySelector(s);
const canvas = $("canvas"),
  c = canvas.getContext("2d");
let index = 0,
  clip,
  playing = true,
  auto = true,
  clock = 0,
  before = 0,
  yaw = 0,
  drag = 0,
  pivot = 0;
const tau = 2 * Math.PI;
const el = (x, y, w, h, color, angle = 0) => {
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, tau);
  c.fillStyle = color;
  c.fill();
};
function line(a, b, width, color) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(a[0], a[1]);
  c.lineTo(b[0], b[1]);
  c.stroke();
}
const add = (point, x, y, z) => [point[0] + x, point[1] + y, point[2] + z];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const polar = (p, r, angle) => add(p, r * Math.sin(angle), 0, r * Math.cos(angle));
function backdrop(lit) {
  const bg = c.createLinearGradient(0, 0, 0, 896);
  for (const [n, a, b] of [
    [0, "#101e37", "#0b162a"],
    [0.44, "#2c5166", "#162f49"],
    [0.65, "#5b777f", "#234052"],
    [0.651, "#243d50", "#172d41"],
    [1, "#0c1d2f", "#091626"],
  ])
    bg.addColorStop(n, lit ? a : b);
  c.fillStyle = bg;
  c.fillRect(0, 0, 1280, 896);
  const halo = c.createRadialGradient(1014, 228, 27, 1014, 228, 215);
  halo.addColorStop(0, "#fae4b832");
  halo.addColorStop(1, "#f6d19a00");
  el(1014, 228, 215, 215, halo);
  el(1014, 228, 43, 43, lit ? "#ffebbf" : "#d7e5fc");
  for (let i = 1; i < 85; i++)
    el(
      (i * 495.494) % 1280,
      (i * i * 833.22) % 480,
      0.5 + (i % 7) * 0.19,
      0.5 + (i % 7) * 0.19,
      i % 3 ? "#edffff75" : "#aecfff8a",
    );
  for (let i = 0; i < 67; i++) {
    const x = i * 21 - 9,
      y = 525 + 48 * Math.sin(i * 0.43 + 13) * Math.sin(i * 0.97);
    c.fillStyle = i % 2 ? "#192e42ad" : "#193347ab";
    c.fillRect(x, y, 23, 585 - y);
    if (i % 3) el(x + 10, y + 7, 2, 2, "#ffdfafaa");
  }
  for (const x of [116, 1164]) line([x, 0], [x, 580], 12, "#142b40");
  for (const y of [276, 576]) line([0, y], [1280, y], 11, "#11263ccc");
  for (let i = 0; i <= 7; i++) {
    const y = 586 + i * i * 6.5;
    line([0, y], [1280, y], 1, "#c5e2ef12");
  }
  for (let i = -9; i < 10; i++) line([640 + 90 * i, 585], [640 + 184 * i, 896], 1, "#c5e2ef12");
  el(640, 685, 519, 117, "#87c8ca11");
  el(640, 685, 503, 111, "#8ed4d81a");
  el(640, 685, 499, 109, "#162f41");
}
const teal = ["#9ef7e6", "#51b3b2", "#245466", "#d8fff6"];
const peach = ["#ffe1b9", "#de9576", "#774760", "#fff5df"];
function paint(frame) {
  const { pose: p, id, room } = frame;
  const { marks: m, rig } = clip;
  const h = rig.partnerEye;
  const unit = h / profile.partnerEye;
  const a = Math.cos(yaw),
    b = Math.sin(yaw),
    k = 522;
  const cx = id === "W04" ? 0.1 : m.origin[0] * 0.42,
    cz = id === "P03" ? 0.55 : id[0] === "W" ? 0.17 : m.origin[2] * 0.46;
  const project = ([x, y, z]) => {
    const depth = -(x - cx) * b + (z - cz) * a;
    return [640 + k * ((x - cx) * a + (z - cz) * b), 695 - k * y + depth * k * 0.213, depth];
  };
  backdrop(room.light);
  const queue = [];
  function draw(v, fn, offset = 0) {
    queue.push([project(v)[2] + offset, fn]);
  }
  function sphere(v, r, color, offset = 0) {
    const [x, y] = project(v),
      R = r * k;
    draw(
      v,
      () => {
        const g = c.createRadialGradient(x - R * 0.34, y - R * 0.58, 1, x, y, R);
        g.addColorStop(0, color[3]);
        g.addColorStop(0.67, color[0]);
        g.addColorStop(1, color[1]);
        el(x, y, R, R, g);
      },
      offset,
    );
  }
  function bone(v, w, r, pal, off = 0) {
    const A = project(v),
      B = project(w);
    draw(
      mix(v, w, 0.5),
      () => {
        line(A, B, k * r * 2 + 3, pal[2]);
        line(A, B, k * r * 2, pal[1]);
        line([A[0], A[1] - r * k * 0.4], [B[0], B[1] - r * k * 0.4], k * r * 1.24, pal[0]);
      },
      off,
    );
  }
  function shade(pos, size) {
    const [x, y] = project([pos[0], 0, pos[2]]);
    for (let i = 0; i < 5; i++)
      el(x, y + 4, size * k * (1 - i * 0.105), size * k * 0.213 * (1 - i * 0.1), "#040e1c2a");
  }
  function surface(v, w, depth, color, off = 0) {
    const points = [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [1, -1],
    ].map(([x, z]) => project(add(v, (x * w) / 2, 0, (z * depth) / 2)));
    draw(
      v,
      () => {
        c.beginPath();
        for (const p of points) c.lineTo(p[0], p[1]);
        c.closePath();
        c.fillStyle = color;
        c.fill();
        c.strokeStyle = "#ffffff57";
        c.lineWidth = 2;
        c.stroke();
      },
      off,
    );
  }
  function head(v, s, pal, yaw2, pitch) {
    sphere(v, s, pal);
    const back = Math.cos(yaw2 + yaw);
    if (back > -0.17) {
      const [x, y] = project(v),
        r = k * s,
        turn = Math.sin(yaw2 + yaw);
      draw(
        v,
        () => {
          const u = x + turn * r * 0.62,
            up = y - r * Math.min(0.28, Math.max(-0.33, pitch * 0.55));
          el(u, up, r * (0.59 + 0.13 * back), r * 0.39, pal[2]);
          for (const s of [-1, 1]) el(u + s * r * 0.28, up, r * 0.055, r * 0.132, pal[3]);
        },
        0.003,
      );
    }
  }
  function limb(l, lower, color, r, hand) {
    bone(l.base, l.joint, r, color);
    bone(l.joint, l.tip, r * 0.83, color, 0.002);
    sphere(l.joint, r * 1.02, color, 0.003);
    sphere(l.tip, r * 0.88, color, 0.006);
    if (lower) bone(l.tip, add(l.tip, 0, -0.01, 0.06), r * 0.8, color, 0.002);
    if (hand && l.open > 0.02) {
      const palm = add(l.tip, 0.006, -0.038 * l.open * (1 - l.palmUp), 0.051 * l.open);
      bone(l.tip, palm, 0.018, color, 0.009);
      sphere(add(mix(l.tip, palm, 0.53), -0.016, 0, 0.009), 0.011, color, 0.014);
    }
  }
  shade(p.pelvis, 0.25);
  shade(m.origin, 0.152);
  for (const leg of [p.leftLeg, p.rightLeg]) limb(leg, true, teal, 0.045, false);
  bone(p.pelvis, p.chest, 0.103, teal);
  bone(p.left.base, p.right.base, 0.053, teal);
  bone(p.chest, p.eye, 0.041, teal);
  for (const arm of [p.left, p.right]) limb(arm, false, teal, 0.031, true);
  head(p.eye, 0.113, teal, p.headYaw, p.headPitch);
  const rear = id === "P31" || id === "P17",
    seat = id === "P31";
  const partner = (x, y, z) => add(m.origin, x * h, y * h, z * h);
  const hips = partner(0, seat ? 0.57 : 0.52, 0),
    shoulder = partner(0, 0.775, 0);
  for (const side of [-1, 1]) {
    const knee = partner(side * 0.113, 0.294, seat ? 0.43 : -0.04);
    const ankle = partner(side * 0.11, 0.058, seat ? 0.43 : 0);
    bone(add(hips, side * 0.036 * unit, 0, 0), knee, 0.027 * unit, peach);
    bone(knee, ankle, 0.023 * unit, peach);
    bone(ankle, add(ankle, 0, -0.004 * unit, (rear ? 0.032 : -0.032) * unit), 0.023 * unit, peach);
    const base = add(shoulder, side * 0.074 * unit, 0, 0);
    const tip =
      (id === "P09" || id === "W07") && side > 0
        ? m.palm
        : partner(side * 0.214, 0.412, rear ? 0.026 : -0.052);
    const joint = add(mix(base, tip, 0.49), side * 0.016 * unit, -0.026 * unit, 0.008 * unit);
    bone(base, joint, 0.019 * unit, peach);
    bone(joint, tip, 0.018 * unit, peach);
    sphere(tip, 0.021 * unit, peach, 0.01);
  }
  bone(hips, shoulder, 0.067 * unit, peach);
  head(partner(0, 1, 0), 0.079 * unit, peach, rear ? 0 : Math.PI, 0.42);
  if (seat) {
    surface(add(m.seat, 0.185, -0.055, 0), 0.79, 0.31, "#81635b", -0.03);
    for (const x of [-0.115, 0.5])
      bone(add(m.seat, x, -0.074, 0), add(m.seat, x, -0.3, 0), 0.02, peach, -0.08);
  }
  if (p.book) {
    const center = p.book.position;
    const pal = ["#f5dec0", "#b6896c", "#68545c", "#fff3de"];
    if (id === "W04") surface(add(m.shelf, 0, -0.043, 0), 0.32, 0.2, "#856a5f", -0.04);
    const w = 0.217 - 0.108 * p.book.closed;
    surface(add(center, 0, -0.008, 0), w + 0.018, 0.17, "#925c54", 0.015);
    surface(center, w, 0.153, "#ffedcd", 0.018);
    if (id === "W02") {
      const ang = p.book.turn * Math.PI;
      const edge = add(center, 0.097 * Math.cos(ang), 0.1 * Math.sin(ang) + 0.004, 0);
      for (let i = -7; i <= 7; i++)
        bone(
          add(center, 0, 0, i * 0.01),
          add(edge, 0, 0, i * 0.01),
          0.005,
          pal,
          0.15 - i * 0.01 * a,
        );
    }
    if (id === "W03") {
      const top = add(center, 0.018, 0.14 - 0.118 * p.book.bookmark, 0);
      bone(top, add(top, 0, -0.015, 0.09), 0.007, peach, 0.11);
    }
  }
  if (p.phones)
    for (const point of p.phones) {
      sphere(point, 0.037, peach, 0.02);
      sphere(add(point, 0, 0.007, 0.01), 0.018, teal, 0.03);
    }
  if (id === "W13") {
    bone([m.lamp[0], 0.035, m.lamp[2]], m.lamp, 0.012, peach);
    const bulb = add(m.lamp, 0, 0.128, 0);
    if (room.light) {
      const [x, y] = project(bulb),
        light = c.createRadialGradient(x, y, 0, x, y, 147);
      light.addColorStop(0, "#ffb97b90");
      light.addColorStop(1, "#ffb97b00");
      el(x, y, 147, 147, light);
    }
    sphere(bulb, 0.082, room.light ? peach : ["#7491a6", "#50677a", "#395264", "#b8cad4"]);
    sphere(m.lamp, 0.024, peach, 0.004);
  }
  for (const [, fn] of queue.sort((l, r) => l[0] - r[0])) fn();
}
const phases = {
  offer: "准备",
  enter: "进入动作",
  verify: "核对落点",
  commit: "等待房间回执",
  hold: "保持",
  release: "收势",
  reset: "核对复位",
  done: "已复位",
};
const buttons = [];
function open(i, rig = profile) {
  index = (i + pairScores.length) % pairScores.length;
  const score = pairScores[index],
    id = score.id;
  clip = rehearse(id, { rig });
  $("#rig").textContent =
    "本轮眼高　HORIZ　" +
    rig.actorEye.toFixed(3) +
    " m　 /　 SNOW　" +
    rig.partnerEye.toFixed(3) +
    " m";
  yaw =
    id === "P17" || id === "P31" || id === "P05"
      ? 0.15
      : id === "W07" || id === "P09" || id === "P25"
        ? 2.08
        : id[0] === "W"
          ? 0.64
          : id === "P19"
            ? 0.49
            : 1.1;
  clock = 0;
  before = 0;
  $("h1").textContent = score.name;
  $("#code").textContent = id + "　/　" + (id[0] === "P" ? "TOGETHER" : "ROOM");
  $("#scope").textContent =
    id === "P19" || id === "P07"
      ? "实机覆盖：仅 Horiz 的手臂通道。此处为动作谱预览，并非客户端录像。"
      : id[0] === "P"
        ? "这是按两人比例排练的目标动作。当前客户端未验证这套完整动作。"
        : "这是模拟房间。这里的物件仅在本轮排练生效，不写入真实世界。";
  buttons.forEach((el, j) => el.setAttribute("aria-pressed", i === j ? "true" : "false"));
  $("#seek").max = clip.frames.length - 1;
  render();
}
function render() {
  const i = Math.min(clip.frames.length - 1, Math.round(clock * 60));
  const frame = clip.frames[i];
  paint(frame);
  $("#seek").value = i;
  $("#phase").textContent = phases[frame.phase];
  $("#time").textContent = frame.at.toFixed(1) + " / " + clip.frames.at(-1).at.toFixed(1) + " s";
  const state = frame.room;
  const messages = {
    turn: "翻到第 " + state.page + " 页",
    mark: "书签 · 第 " + state.bookmark + " 页",
    shelve: "书已归架",
    remove: "耳机已摘下",
    give: "已递出一边",
    switch: state.light ? "灯已打开" : "灯已关上",
  };
  $("#status").textContent =
    frame.reason === "stopped"
      ? "已打断 · 不续演"
      : frame.applied
        ? messages[clip.entry.effect]
        : frame.observed
          ? "模拟落点通过"
          : "几何排练";
  $("#play").textContent = playing ? "暂停" : i === clip.frames.length - 1 ? "重播" : "播放";
}
function tick(now) {
  if (playing) {
    clock += before ? Math.min((now - before) / 1000, 0.12) : 0;
    if (clock >= clip.frames.at(-1).at + 0.65) {
      if (auto) open((index + 1) % pairScores.length);
      else playing = false;
    }
    render();
  }
  before = now;
  requestAnimationFrame(tick);
}
pairScores.forEach((s, i) => {
  const el = document.createElement("button");
  const code = document.createElement("small");
  code.textContent = s.id;
  el.append(code, s.name);
  el.onclick = () => {
    playing = true;
    open(i);
  };
  $(s.id.startsWith("P") ? "#pair" : "#room").append(el);
  buttons.push(el);
});
$("#play").onclick = () => {
  if (!playing && clock >= clip.frames.at(-1).at) {
    open(index, clip.rig);
  }
  playing = !playing;
  render();
};
$("#auto").onclick = () => {
  auto = !auto;
  $("#auto").setAttribute("aria-pressed", String(auto));
};
$("#stop").onclick = () => {
  if (auto) $("#auto").click();
  if (clock >= clip.frames.at(-1).at) return;
  clip = rehearse(clip.entry.id, { stop: clock, rig: clip.rig });
  $("#seek").max = clip.frames.length - 1;
  playing = true;
  render();
};
$("#seek").oninput = (event) => {
  clock = Number(event.target.value) / 60;
  playing = false;
  render();
};
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId);
  drag = e.clientX;
  pivot = yaw;
};
canvas.onpointermove = (e) => {
  if (canvas.hasPointerCapture(e.pointerId)) {
    yaw = pivot + (drag - e.clientX) * 0.009;
    render();
  }
};
document.addEventListener("keydown", (event) => {
  if (event.target.matches("input,button")) return;
  if (event.key === " ") {
    event.preventDefault();
    $("#play").click();
  }
  if (event.key === "ArrowRight") open((index + 1) % pairScores.length);
  if (event.key === "ArrowLeft") open((index + pairScores.length - 1) % pairScores.length);
});
// The next run takes new measurements. Never resize a live hold in place.
function nextHug() {
  const rig = { ...profile, partnerEye: Number($("#snow-eye").value) / 1000 };
  const id = fitHorizHug(rig);
  $("#metres").textContent = rig.partnerEye.toFixed(3) + " m";
  $("#fit").disabled = !id;
  $("#fit").textContent = id
    ? "试演 · " + pairScores.find((s) => s.id === id).name
    : "当前站位够不到";
  return { id, rig };
}
$("#snow-eye").oninput = nextHug;
$("#fit").onclick = () => {
  const { id, rig } = nextHug();
  if (!id) return;
  if (auto) $("#auto").click();
  playing = true;
  open(
    pairScores.findIndex((s) => s.id === id),
    rig,
  );
};
nextHug();
open(6);
requestAnimationFrame(tick);
