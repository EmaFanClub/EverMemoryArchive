import { onStand } from "../scene/book-layout.mjs";
import * as T from "three";
import {
  V,
  Q,
  around,
  PI,
  pulse,
  yaw,
  half,
  rot,
  mix,
  ease,
  pair,
  leg,
  arm,
  Y,
  blend,
  pitch,
  clamp,
} from "./math.mjs";

export function createBook({ stage }) {
  // Bound to the same coordinate system as Low_Table: y=.374, eastern edge x=1.70.
  // X = right of reader, Y = up the page; local +Z is the page normal.
  const paperX = V(0, 0, -1),
    paperY = V(-Math.cos(0.49), Math.sin(0.49), 0),
    paperZ = paperX.clone().cross(paperY);
  const paperQ = Q().setFromRotationMatrix(new T.Matrix4().makeBasis(paperX, paperY, paperZ));
  const spinePoint = V(1.614, 0.436, -1.946),
    pageW = 0.132,
    pageH = 0.187;
  const leafAt = (x, y, z = 0) => around(spinePoint, paperQ, x, y, z);
  function makeBook(portable) {
    const group = new T.Group();
    group.name = portable || "HD0.paper";
    stage.add(group);
    group.position.copy(spinePoint);
    group.quaternion.copy(paperQ);
    group.visible = false;
    let edition,
      ink = "#234960";
    const covers = [];
    const hinge = () => {
      const pivot = new T.Group();
      group.add(pivot);
      return pivot;
    };
    const left = hinge(),
      right = hinge(),
      turner = hinge();
    function block(p, d, x, y, z, color) {
      const mesh = new T.Mesh(new T.BoxGeometry(...d), new T.MeshBasicMaterial({ color }));
      mesh.position.set(x, y, z);
      p.add(mesh);
      return mesh;
    }
    function sheet(parent, side, z, bottom = false, cover = false) {
      const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
      let map = null;
      if (canvas) {
        canvas.width = 420;
        canvas.height = 596;
        map = new T.CanvasTexture(canvas);
        map.colorSpace = T.SRGBColorSpace;
        map.anisotropy = 2;
      }
      const mesh = new T.Mesh(
        new T.PlaneGeometry(pageW, pageH),
        new T.MeshBasicMaterial({ map, color: map ? 0xffffff : 0xf2dfbc }),
      );
      mesh.position.set((side * pageW) / 2, 0, z);
      mesh.rotation.y = bottom ? PI : 0;
      parent.add(mesh);
      let seen = "";
      return (lines, num) => {
        if (!canvas || edition + ":" + num === seen) return;
        seen = edition + ":" + num;
        const c = canvas.getContext("2d");
        const g = c.createLinearGradient(side > 0 ? 0 : 420, 0, side > 0 ? 420 : 0, 0);
        if (cover) {
          g.addColorStop(
            0,
            portable ? new T.Color(ink).multiplyScalar(0.52).getStyle() : "#11313a",
          );
          g.addColorStop(1, ink);
          c.fillStyle = g;
          c.fillRect(0, 0, 420, 596);
          c.strokeStyle = "#c4a271";
          c.lineWidth = 2;
          for (let i of [18, 24]) c.strokeRect(i, i, 420 - i * 2, 596 - i * 2);
          c.fillStyle = "#f0cf92";
          c.textAlign = "center";
          if (num === 1) {
            c.font = portable ? "bold 56px SimSun,serif" : "40px SimSun,serif";
            c.fillText(portable ? edition : "共读", 210, 244, 334);
            c.font = "24px SimSun,serif";
            c.fillText("HD0", 210, 332);
          }
          for (let x of [80, 210, 340]) {
            const y = num === 2 ? 298 : x === 210 ? 143 : 456;
            c.beginPath();
            c.moveTo(x, y - 24);
            c.lineTo(x + 6, y - 5);
            c.lineTo(x + 21, y);
            c.lineTo(x + 5, y + 6);
            c.lineTo(x, y + 24);
            c.lineTo(x - 6, y + 6);
            c.lineTo(x - 20, y);
            c.lineTo(x - 5, y - 6);
            c.closePath();
            c.fill();
          }
        } else {
          g.addColorStop(0, "#a89075");
          g.addColorStop(0.087, "#f4e6cb");
          g.addColorStop(0.43, "#fff4d8");
          g.addColorStop(1, "#f3e2c4");
          c.fillStyle = g;
          c.fillRect(0, 0, 420, 596);
          c.fillStyle = "#947451";
          c.fillRect(37, 59, 346, 1);
          c.font = "19px SimSun,serif";
          c.fillText(num % 2 ? edition || "共读" : "书页", 39, 43);
          c.fillStyle = "#372b27";
          c.font = "25px SimSun,serif";
          lines.forEach((l, i) => c.fillText(l, 44, 105 + i * 42, 337));
          c.textAlign = "center";
          c.font = "20px Georgia";
          c.fillText(lines.length ? String(num) : "完", 210, 565);
        }
        map.needsUpdate = true;
      };
    }
    const sheets = [left, right].map((p, j) => {
      const k = j ? 1 : -1;
      block(p, [pageW + 0.005, pageH + 0.008, 0.004], (k * pageW) / 2, 0, -0.011, 0x183746);
      block(p, [pageW, pageH, 0.009], (k * pageW) / 2, 0, -0.0046, 0xeed8b2);
      const back = sheet(p, k, -0.0132, true, true);
      covers.push(back);
      return sheet(p, k, 0.00035);
    });
    block(group, [0.007, 0.196, 0.016], 0, 0, -0.008, 0x173443);
    block(group, [0.005, 0.049, 0.0015], 0.008, -0.106, 0.001, 0xae613d);
    block(group, [0.006, 0.006, 0.002], 0.008, -0.132, 0.001, 0xddbb7a);
    // A narrow desk cradle rests on the tabletop above the existing remote.
    if (!portable)
      for (let sign of [-1, 1]) {
        const stand = block(group, [0.012, 0.078, 0.009], 0, 0, 0, 0xa98055);
        stand.position.copy(
          V(1.552, 0.413, -1.946 + sign * 0.102)
            .sub(spinePoint)
            .applyQuaternion(paperQ.clone().invert()),
        );
        stand.quaternion.copy(paperQ.clone().invert());
        block(group, [0.018, 0.008, 0.027], sign * 0.102, -0.095, -0.004, 0xbd955e);
      }
    const recto = sheet(turner, 1, 0.0002),
      verso = sheet(turner, 1, -0.0002, true);
    if (!portable) block(group, [0.222, 0.009, 0.014], 0, 0.065, -0.018, 0x896544);
    if (!portable) block(group, [0.217, 0.01, 0.013], 0, -0.069, -0.019, 0x926a47);
    function show(r) {
      group.visible = onStand(r);
      if (!group.visible) return;
      if (edition !== (r.title || "")) {
        edition = r.title || "";
        if (portable && r.color) ink = new T.Color(r.color).multiplyScalar(0.52).getStyle();
        covers.forEach((paint, j) => paint([], j + 1));
      }
      const open = r?.open || 0;
      left.rotation.y = (PI - 0.024) * (1 - open) - 0.026 * open;
      right.rotation.y = 0.026 * open;
      turner.visible = !!(r?.newLines && r.fold > 0.001 && r.fold < 0.999);
      const current = r?.page || 0;
      for (let j = 0; j < 2; j++) {
        const swap = r?.newLines && ((j === 1) === r.dir > 0 ? r.fold > 0 : r.fold >= 1);
        const n = swap ? r.next : current;
        sheets[j]((swap ? r.newLines : r?.lines)?.[j] || [], 2 * n + j + 1 + (r ? 0 : 5000));
      }
      if (turner.visible) {
        turner.position.z = 0.0011;
        turner.rotation.y = -PI * (r.dir === 1 ? r.fold : 1 - r.fold);

        const old = r.page,
          newPage = r.next;
        recto((r.dir === 1 ? r.lines : r.newLines)[1], 2 * (r.dir === 1 ? old : newPage) + 2);
        verso((r.dir === 1 ? r.newLines : r.lines)[0], 2 * (r.dir === 1 ? newPage : old) + 1);
      }
    }
    // The actual hinge owns the contact coordinate system. Sample after
    // show() so the mesh and the hand agree in both reading directions.
    function contact(side, moving, along) {
      const panel = side > 0 ? right : left;
      const hinge = moving ? turner : panel;
      const q = group.quaternion.clone().multiply(hinge.quaternion);
      if (moving && side < 0) q.multiply(yaw(PI));
      const back = moving ? -.0002 : -.0132;
      const edge = around(group.position, group.quaternion, 0, 0, hinge.position.z * group.scale.z);
      edge.add(V(side*along*group.scale.x, -.5*pageH*group.scale.y, back*group.scale.z).applyQuaternion(q));
      q.multiply(rot(0,0,-side*PI/2));
      const lip = moving ? undefined : { overhang: .004 * group.scale.y, rise: .0042 * group.scale.z };
      return { edge, q, lip, thickness: (moving ? .0004 : .01355)*group.scale.z };
    }
    return { show, group, contact };
  }
  const leaves = makeBook();
  function turnUpBody(r, inner) {
    return r.phase === "turn" && r.dir === inner ? pulse(0, 0.58, 0.93, 1.45, r.time) : 0;
  }
  function readPose(base, w, j, r, t) {
    const down = r.down[j];
    if (down <= 0) return base;
    const inner = r.first === j ? -1 : 1;
    const phase = t * (j ? 2.08 : 1.94) + (j ? 1.62 : 0.2),
      air = Math.sin(phase),
      shift = Math.sin(phase * 0.47);
    const b = yaw(-half + inner * 0.205);
    const hip = V(w.x - 0.016 - 0.036 * turnUpBody(r, inner), 0.206 + 0.0024 * air, -w.z);
    const lean = 0.29 + 0.016 * air + 0.025 * shift;
    const spine = b.clone().multiply(rot(lean, inner * 0.17, inner * (-0.047 + 0.012 * shift)));
    const left = r.line < r.lines[0].length,
      beat = r.beat;
    let side = left ? 1 : -1;
    const readY = (left ? r.line : r.line - r.lines[0].length) / 10;
    const atTurn = r.phase === "turn",
      fold = r.fold;
    const turnUp = atTurn ? pulse(0.01, 0.34, 1.03, 1.43, r.time) : 0;
    const lifting = r.phase === "open" || r.phase === "close";
    const sweep = soften(beat, 0.06, 0.92) * (1 - soften(beat, 0.92, 1));
    const tiltLine = soften(beat, 0, 0.14);
    const sideTransition = !left && r.line === r.lines[0].length ? tiltLine : 1;
    if (!left) side = mix(1, -1, sideTransition);
    const readPos = atTurn
      ? mix(readY, 0, fold)
      : !left && sideTransition < 1
        ? mix(1, 0, sideTransition)
        : Math.max(0, readY - 0.1 * (1 - tiltLine));
    const lookPage = atTurn ? mix(side, 1, fold) : side;
    // The second look answers the first, rather than two mirrored head turns.
    const cue = (r.elapsed + 24 - (j ? 5.2 : 5.86)) % 24;
    const glance =
      pulse(0, 0.49, 1.32, 2.05, cue) * r.open * (atTurn ? 1 - ease(0, 0.35, r.time) : 1);
    const desired = 0.52 * inner + 0.147 * lookPage - 0.064 * (sweep - 0.5);
    const head = yaw(-half + mix(desired, inner * 1.17, glance) + 0.012 * shift).multiply(
      rot(
        mix(0.265 + 0.133 * readPos + 0.012 * air, 0.068, glance) - 0.05 * turnUp,
        0,
        inner * (-0.065 + 0.021 * shift),
      ),
    );
    const feet = pair((k, i) =>
      leg(
        b,
        k,
        around(hip, b, k * (0.045 + 0.004 * i), 0.064 - hip.y, -0.063 - 0.006 * i),
        2.16,
        V(k * 0.009, -0.4, 1),
      ),
    );
    const arms = pair((k, i) => {
      const rest = arm(
        b,
        k,
        around(hip, b, k * 0.093, 0.019, 0.108),
        -k * 0.36,
        -0.54,
        0.71,
        V(k * 0.7, -0.4, -0.91),
        Y,
        0.65,
      );
      if (k !== inner) return rest;
      // The person nearest the lifting edge turns that leaf; the other anchors the opposite margin.
      const turning = atTurn && r.dir === inner;
      const opening = lifting && inner === -1;
      const pinchTime = opening ? Math.sin(PI * r.open) : 0;
      const contact = turning ? turnUp : 0;
      // Trace the lifting edge, release it once over centre, retract over the settled page.
      const f = turning ? fold : opening ? r.open : 0;
      const release = turning ? ease(0.43, 1, f) : 0;
      const pinch = 0.108 - 0.011 * contact;
      const stroke = turning
        ? mix(Math.cos(PI * Math.min(0.54, f)), 1, release)
        : opening
          ? 1 - 0.55 * pinchTime
          : 1;
      const lift = turning ? Math.sin(PI * f) * pinch : pinchTime * 0.083;
      const restPulse = 0.0022 * shift + 0.001 * air;
      const grip = leafAt(
        inner * (pinch * stroke + restPulse),
        -0.079 + 0.011 * contact,
        0.0188 + lift + restPulse * 0.17,
      );
      if (opening) grip.x += 0.025 * pinchTime;
      const reach = arm(
        b,
        k,
        grip,
        k * (0.21 + 0.44 * contact),
        -0.185 + 0.35 * contact,
        0.93,
        V(k * 0.75, -1, -0.35),
        V(0.2 * k, 1, -0.7),
        0.36 - 0.18 * contact,
      );
      const progress = soften(down, 0.34, 0.96);
      return blend(rest, reach, progress);
    });
    const posture = {
      hip,
      q: b,
      spine,
      head,
      feet,
      arms,
      tail: b.clone().multiply(pitch(-0.46)),
      dress: b,
      motion: 0.15 * air,
      smile: 0.15 + 0.18 * glance,
      low: (0.23 + 0.125 * readPos) * (1 - glance),
      eye: clamp(0.14 * lookPage - 0.32 * (sweep - 0.5) + 0.04 * shift, -0.6, 0.6),
    };
    const out = blend(base, posture, down);
    const support = Math.sin(down * PI);
    out.hip.x -= 0.022 * support;
    for (const ft of out.feet) ft.p.y += 0.047 * support;
    out.spine.multiply(pitch(0.25 * support));
    return out;
  }
  function soften(v, a, b) {
    return ease(a, b, v);
  }
  function bookView(r, s) {
    const id = Symbol.for("HD0.paper.view");
    if (!r) {
      if (globalThis[id]) globalThis[id] = null;
      return;
    }
    const k = Math.min(r.down[0], r.down[1]);
    globalThis[id] = {
      age: r.age,
      x: s.p.x,
      y: s.p.z,
      leaving: r.phase === "leave" ? r.time : 0,
      seat: k,
      wide: r.wide && !document.querySelector("#dock")?.hidden,
      open: r.open,
      face: s.p.yaw,
    };
  }
  return { readPose, leaves, bookView, makeBook };
}
