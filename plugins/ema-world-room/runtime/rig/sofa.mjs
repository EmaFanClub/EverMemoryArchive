import * as T from "three";
import {
  V,
  Q,
  PI,
  half,
  arm,
  pitch,
  bank,
  yaw,
  rot,
  around,
  blend,
  slerp,
  smooth,
  ease,
  clamp,
  mix,
  pulse,
} from "./math.mjs";
import { pillowFrame, support, pillowStroke } from "./sofa-pillow.mjs";
import { fabrics, lapThrow } from "./sofa-fabric.mjs";

const sideOf = (s, j) => ((s.places?.roles[j]?.slot ?? j) ? -1 : 1);
const participants = [0, 1];

function restingPose(s, j, g, cloth) {
  const r = s.places.roles[j],
    f = s.sofa,
    a = f.people[j];
  const slot = r.slot ?? j,
    side = sideOf(s, j),
    t = s.now;
  const join = smooth(f.lean),
    close = smooth(f.near);
  const nap = smooth(a.nap),
    look = smooth(a.window);
  const activity = s.activities?.actors[j];
  const reading = smooth(activity?.book?.open ?? 0);
  const listen = s.places.attend === 2 ? pulse(0, 0.42, 4.78, 5.75, t - s.places.calledAt) : 0;
  const breath = Math.sin(t * (j ? 1.29 : 1.52) + 2.05 * j);
  const listening =
    activity?.listening && !nap && s.vinyl?.phase === "playing" ? (reading ? 0.43 : 1) : 0;
  const pad = f.pads.reduce(
    (k, p) =>
      k +
      (p.who === j && p.at === "back" ? smooth(p.t) : 0) +
      (p.old === j && p.from === "back" ? 1 - smooth(p.t) : 0),
    0,
  );
  const settle = ease(0.56, 1, r.down);
  const lower = slot ? 0 : -0.037 * smooth(cloth) * settle;
  const tuck = 0.012 * Math.sin(PI * close) * settle;
  const shift = V(0.041 * pad * (1 - 0.75 * close) - 0.021 * close * side, lower + tuck, 0);
  g.hip.add(shift);
  for (let i = 0; i < 2; i++) {
    g.feet[i].p.add(shift);
    g.arms[i].p.add(shift);
    g.arms[i].p.y += 0.044 * smooth(a.cloth) * settle;
  }
  if (r.phase !== "idle") return;
  const back = 0.16 * pad + 0.064 * nap;
  const yawWindow = 0.69 * look;
  const k = Math.max(join, look, back * 4, reading, nap, listening) * (1 - 0.74 * listen);
  const incline = side * join * (slot ? 0.16 : 0.15);
  const peek = side * 0.22 * pulse(0.13, 0.52, 0.88, 1.62, close + join);
  const rest = rot(
    0.044 + 0.093 * reading - back + 0.009 * breath,
    yawWindow * 0.41 - peek * 0.42,
    incline,
  );
  g.spine = slerp(g.spine, g.q.clone().multiply(rest), clamp(k));
  const aim = rot(
    0.019 +
      (listening ? listening * (0.046 + 0.037 * Math.sin(s.vinyl.seconds * 3.47 + j * 0.32)) : 0) +
      0.396 * reading -
      0.127 * look +
      0.082 * nap -
      0.062 * pad +
      0.011 * breath,
    yawWindow - peek - 0.013 * Math.sin(t * 0.94) + 0.044 * reading * Math.sin(t * 1.71),
    side * (join * (slot ? 0.248 : 0.203) + 0.072 * nap) + 0.006 * breath,
  );
  g.head = slerp(g.head, g.q.clone().multiply(aim), clamp(k));
  g.sleep = nap * (1 - listen);
  g.low = mix(g.low ?? 0, 0.73, reading);
  g.eye = mix(g.eye ?? 0, 0.062 * Math.sin(t * 2), reading);
  g.smile = Math.max(g.smile ?? 0, 0.27 * join, 0.14 * nap, 0.26 * listening);
}

function endPoint(s, poses, obj, who, kind) {
  if (who < 0 || kind === "home") return { p: obj.userData.home.clone(), q: Q(), size: V(1, 1, 1) };
  const g = poses[who],
    side = sideOf(s, who);
  if (kind === "back")
    return {
      p: around(g.hip, g.q, 0.009 * side, 0.098, -0.145),
      q: bank(0.02),
      size: V(0.74, 0.92, 0.9),
    };
  const top = s.sofa.people[who].cloth;
  return {
    p: around(
      g.hip,
      g.q,
      0.011 * side,
      0.096 + 0.042 * top + 0.003 * Math.sin(s.now * 1.6 + who),
      0.158,
    ),
    q: bank(0.078).multiply(pitch(side * 0.097)),
    size: V(0.535, 0.505, 0.664),
  };
}
function shapePad(s, poses, pad, item) {
  const old = endPoint(s, poses, item, pad.old, pad.from);
  const dest = endPoint(s, poses, item, pad.who, pad.at);
  const t = smooth(pad.t),
    pass = pad.old >= 0 && pad.who >= 0 && pad.old !== pad.who;
  const lift = Math.sin(Math.PI * t);
  const p = old.p.clone().lerp(dest.p, t);
  const q = old.q.clone().slerp(dest.q, t);
  const reach = pass ? 0.214 : 0.19;
  if (pad.t < 1) {
    // Slide a back support behind the shoulders, not through the readers.
    if (pass && pad.from === "back" && pad.at === "back") {
      p.x = mix(p.x, 2.616, lift);
      p.y += 0.082 * lift;
    } else if (pass) {
      p.x = mix(p.x, 2.08, lift);
      p.y = mix(p.y, 0.71, lift);
      q.multiply(pitch(0.15 * lift));
    } else {
      const j = pad.who < 0 ? pad.old : pad.who;
      const side = sideOf(s, j);
      const behind = pad.at === "back" || pad.from === "back";
      p.y += lift * (behind ? 0.14 : 0.112);
      p.z += lift * side * (behind ? 0.251 : 0.22);
      q.multiply(pitch(-0.28 * lift * side));
    }
  }
  item.position.copy(p);
  item.quaternion.copy(q);
  item.scale.copy(old.size).lerp(dest.size, t);
  item.scale.x *= 1 - 0.14 * lift;
  for (const j of participants) {
    const newGrip = pad.who === j && pad.at === "lap";
    const oldGrip = pad.old === j && pad.from === "lap";
    let contact = Math.max(
      newGrip ? ease(pass ? 0.34 : 0.15, pass ? 0.65 : 0.74, t) : 0,
      oldGrip ? 1 - ease(pass ? 0.42 : 0.34, pass ? 0.76 : 0.82, t) : 0,
    );
    if (!contact) continue;
    const g = poses[j],
      b = g.q;
    const overlap = pass ? lift : 0;
    for (let i = 0; i < 2; i++) {
      const sign = i ? -1 : 1;
      const rim = around(p, q, -0.078, -0.004, sign * 0.101);
      const near = around(g.hip, b, sign * 0.076, 0.14, reach);
      rim.lerp(near, overlap * 0.24);
      const grip = arm(
        b,
        sign,
        rim,
        -sign * 0.64,
        0.1,
        0.63,
        V(sign * 1.02, -0.68, -0.6),
        V(sign, 0.28, -0.48),
        0.95,
      );
      g.arms[i] = blend(g.arms[i], grip, contact);
    }
    if (pass && lift) {
      const delta = p.z - g.hip.z;
      g.head = slerp(
        g.head,
        b.clone().multiply(rot(0.19, clamp(delta * 3, -0.65, 0.65), 0)),
        lift * contact,
      );
    }
  }
}
export function createSofa(stage) {
  let root, pads, cloth;
  function pose(s, poses) {
    if (!stage.parent) return;
    if (!root) {
      const room = stage.parent.getObjectByName("HD0");
      if (!room) return;
      root = new T.Group();
      root.name = "HD0.sofa";
      stage.add(root);
      pads = fabrics(room, root);
      cloth = lapThrow(root, pads[2]);
    }
    const env = globalThis[Symbol.for("HD0.objects.scene")];
    if (env) env.sofa = root;
    const f = s.sofa;
    if (!f) return;
    const cover = Math.max(f.people[0].cloth, f.people[1].cloth);
    for (const j of participants) {
      const r = s.places?.roles[j];
      if (r?.site === "sofa" && r.down > 0) restingPose(s, j, poses[j], cover);
    }
    const frame = pillowFrame(s);
    root.userData.framing = frame ? frame.d * frame.carry : 0;
    if (frame) support(s, poses, frame);
    for (const p of f.pads) shapePad(s, poses, p, pads[p.id]);
    cloth(s, poses, frame);
  }
  function hat(s, obj) {
    if (!obj) return;
    if (s.sofa?.pillow?.guest === 0 && s.sofa.pillow.k > 0.16) obj.visible = false;
    if (!s.sofa?.near) return;
    const k = smooth(s.sofa.near);
    obj.rotation.x -= 0.13 * k;
    obj.rotation.z -= sideOf(s, 0) * 0.39 * k;
    obj.position.y += 0.014 * k;
    obj.updateMatrixWorld(true);
  }
  return { pose, hat, stroke: pillowStroke };
}
