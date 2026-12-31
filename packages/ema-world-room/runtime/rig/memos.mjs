import * as T from "three";
import { memoPoints } from "../scene/home.mjs";
import { V, yaw, arm, blend, pulse, slerp, pitch } from "./math.mjs";

// The original pins are at 1.45 m. Move those two paper/magnet pairs
// as units, down to the lower door, within Snow's reach. Keep every
// other triangle, including shelf and record masks on the same material.
const pins = [
  [2.66, 1.45, -6.1757],
  [2.82, 1.33, -6.1757],
];
const specs = { M_Paper: 0, M_Book_A: 1, M_PlasticRed: 0, M_PlasticBlue: 1 };
function mount(room, groups) {
  for (const mesh of room?.children ?? []) {
    const name = mesh.material?.name;
    if (!Object.hasOwn(specs, name)) continue;
    const i = specs[name],
      g = mesh.geometry,
      p = g.attributes.position;
    const magnet = name.startsWith("M_Plastic"),
      [x, y, z] = pins[i];
    const chosen = [],
      hidden = new Set();
    for (let k = 0; k < p.count; k += 3) {
      if (
        Math.abs(p.getX(k) - x) > 0.055 ||
        Math.abs(p.getY(k) - y) > 0.091 ||
        Math.abs(p.getZ(k) - z) > 0.005
      )
        continue;
      chosen.push(k, k + 1, k + 2);
      hidden.add(k);
    }
    if (!chosen.length) continue;
    const remain = [],
      ind = g.index;
    for (let k = 0; k < (ind?.count ?? p.count); k += 3) {
      const a = ind ? ind.getX(k) : k;
      if (!hidden.has(a))
        remain.push(a, ind ? ind.getX(k + 1) : k + 1, ind ? ind.getX(k + 2) : k + 2);
    }
    g.setIndex(remain);
    const part = new T.BufferGeometry();
    for (const [key, attr] of Object.entries(g.attributes)) part.setAttribute(key, attr);
    part.setIndex(chosen);
    const m = new T.Mesh(part, mesh.material);
    m.name = magnet ? "magnet" : "paper";
    if (magnet) m.position.set(-x, 0.046 - y, 0.002 - z);
    else {
      const [cx, cy, w, h] = i ? [2.8191, 1.3135, 0.0933, 0.0696] : [2.6624, 1.4161, 0.0818, 0.105];
      m.scale.set(0.124 / w, 0.125 / h, 1);
      m.position.set(-cx * m.scale.x, -cy * m.scale.y, 6.1797);
    }
    groups[i].add(m);
  }
}

function artwork(group, i) {
  if (typeof document === "undefined") return () => {};
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const face = new T.Mesh(new T.PlaneGeometry(0.124, 0.125), new T.MeshBasicMaterial({ map }));
  face.position.z = 0.001;
  face.name = "handwriting";
  group.add(face);
  let previous;
  return (memo) => {
    if (!memo || previous === memo) return;
    previous = memo;
    const accent = i ? "#376899" : "#b34f42";
    ctx.fillStyle = i ? "#d7ebf7" : "#ffefc7";
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 512, 8);
    ctx.font = "bold 25px sans-serif";
    ctx.fillText(memo.by ? "Astra" : "我", 33, 64);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.strokeRect(433, 34, 40, 40);
    if (memo.done) {
      ctx.lineWidth = 9;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(439, 49);
      ctx.lineTo(454, 64);
      ctx.lineTo(486, 22);
      ctx.stroke();
    }
    ctx.fillStyle = memo.done ? "#586978" : "#253042";
    ctx.font = 'bold 48px "Kaiti","Microsoft YaHei",sans-serif';
    ctx.textAlign = "left";
    const words = Array.from(memo.text);
    for (let n = 0; n < 4; n++) {
      ctx.fillText(words.slice(8 * n, 8 * n + 8).join(""), 34, 153 + n * 91, 441);
      ctx.fillStyle = "#485c741f";
      ctx.fillRect(34, 175 + n * 91, 444, 2);
      ctx.fillStyle = memo.done ? "#586978" : "#253042";
    }
    if (memo.done) {
      ctx.fillStyle = accent;
      ctx.font = "bold 25px sans-serif";
      ctx.fillText((memo.checkedBy ? "Astra" : "我") + "  ✓", 368, 488);
    }
    map.needsUpdate = true;
  };
}
export function buildMemos(stage, room) {
  const papers = memoPoints.map((p, i) => {
    const g = new T.Group();
    g.name = "HD0.memo." + i;
    g.position.set(...p);
    g.visible = false;
    stage.add(g);
    return g;
  });
  mount(room, papers);
  const draw = papers.map(artwork);
  return (s, poses) => {
    const job = s.objects?.job;
    const j = job?.kind === "memo" && job.phase === "memo" ? job : null;
    for (const [i, p] of papers.entries()) {
      const moving = j?.slot === i;
      const memo = s.household?.memos[i];
      const travel = moving && (j.op === "post" || j.op === "remove");
      const k = travel ? pulse(0.06, 0.83, 1.03, 1.72, j.t) : 1;
      p.visible =
        !!memo ||
        !!(
          moving &&
          ((j.op === "post" && !j.committed && k > 0.05) ||
            (j.op === "remove" && j.committed && k > 0.05))
        );
      if (!p.visible) continue;
      draw[i](memo ?? j.value);
      p.position.set(...memoPoints[i]);
      const away = !memo && travel ? 1 - k : 0;
      p.position.y -= 0.102 * away;
      p.position.z += 0.128 * away;
      p.rotation.set(0.26 * away, 0, (i ? 0.035 : -0.045) * k);
      p.scale.setScalar(1 - away ** 4);
    }
    if (!j) return;
    const w = j.actor ? s.a : s.p,
      pose = poses[j.actor];
    const [x, y, z] = memoPoints[j.slot];
    const f = yaw(w.yaw),
      side = w.x < x ? 1 : 0,
      sign = side ? -1 : 1;
    const t = j.t,
      k = pulse(0, 0.78, 1.06, 1.78, t);
    const lean = Math.min(1, Math.max(0, (Math.abs(x - w.x) - 0.14) / 0.12));
    // Shift weight over the planted feet for the opposite magnet. Never
    // scale arm bones. The target is the pad of the fingertips, not the wrist.
    pose.hip.x += Math.sign(x - w.x) * 0.039 * k * lean;
    pose.hip.z -= 0.021 * k * lean;
    const target = V(x + sign * (0.003 + 0.004 * lean), y + 0.041, z + 0.038);
    const reach = arm(
      f,
      sign,
      target,
      -sign * 0.17,
      0.12,
      0.99,
      V(sign * 0.64, -1, -0.48),
      V(0, 1, 0.1),
      0.18,
    );
    pose.arms[side] = blend(pose.arms[side], reach, k);
    pose.spine = slerp(pose.spine, f.clone().multiply(pitch(0.09 + 0.115 * lean)), k);
    pose.head = slerp(pose.head, f.clone().multiply(pitch(0.25)), pulse(0, 0.5, 1.26, 1.84, t));
  };
}
