import * as T from "three";
import {
  ease,
  mix,
  PI,
  yaw,
  pulse,
  V,
  pitch,
  rot,
  around,
  turn,
  pair,
  leg,
  arm,
  blend,
  clamp,
  Y,
  Q,
  norm,
  X,
} from "./math.mjs";

export function createWash({ actors, rigs, stage }) {
  // Two supported half-turns, not two mirrored hand waves. Positive local z
  // is forward. The brush uses the same elliptical section as the robe below.
  const robeX = 0.075,
    robeZ = 0.046;
  function bathMark(a, j) {
    const u = a.wash?.pair ?? 0,
      helper = u < 7.1 ? 0 : 1,
      r = u - helper * 6.58,
      lead = j === helper;
    const old = j ? 1.97 : 1.21;
    const gather = ease(0.12 + 0.19 * j, 1.63 + 0.14 * j, u);
    const swap = ease(6.14 + 0.22 * (1 - j), 7.86 + 0.19 * (1 - j), u);
    const finish = ease(12.74 + 0.11 * j, 14.18, u);
    const face = mix(mix(old, 0, gather), PI, swap) * (1 - finish) + finish * old;
    const axis = yaw(face),
      w = pulse(0.03, 1.64, 12.68, 14.2, u);
    const lift = pulse(1.52, 2.39, 5.46, 6.21, r);
    const rub = pulse(2.13, 2.56, 5.27, 5.79, r);
    const stride = Math.sin(PI * (u < 4 ? gather : u < 10 ? swap : finish));
    const side = helper ? -1 : 1;
    const hip = V(
      j ? 0.526 : 0.534,
      0.503 + 0.002 * Math.sin(3.5 * u + j) + 0.009 * stride,
      -6.224 + (j ? 0.194 : -0.194),
    );
    const wave = (r - 2.35) * (helper ? 5.59 : 6.04);
    const tilt =
      (lead ? 0.033 + 0.173 * lift : 0.036 + 0.066 * lift) +
      rub * (lead ? 0.016 : 0.009) * Math.sin(wave - 0.59);
    const spine = axis.clone().multiply(pitch(tilt));
    const look =
      side *
      (lead
        ? 0.26 * lift
        : 0.34 * lift +
          0.43 * pulse(1.55, 2.05, 2.62, 3.17, r) +
          0.52 * pulse(4.75, 5.35, 5.78, 6.26, r));
    const head = axis
      .clone()
      .multiply(
        rot(
          lead ? 0.21 * lift : 0.1 * lift + 0.044 * rub * Math.sin(wave - 0.48),
          look,
          0.023 * side * (lead ? 1 : -1) * lift,
        ),
      );
    return { w, u, helper, r, lead, axis, hip, spine, head, wave, side, lift, rub, stride };
  }
  function brushTarget(a) {
    const x = bathMark(a, a.wash.pair < 7.1 ? 1 : 0);
    const { wave: w, side: s, lift, spine: q, rub } = x;
    const dx = s * (0.024 + 0.018 * rub * Math.sin(w * 0.5 + 0.18));
    const dy = 0.13 + rub * 0.028 * Math.sin(w);
    const dz = -robeZ * Math.sqrt(1 - (dx / robeX) ** 2);
    const surface = around(x.hip, q, dx, dy, dz);
    const normal = turn(V(dx / (robeX * robeX), 0, dz / (robeZ * robeZ)).normalize(), q);
    const tip = surface.clone().addScaledVector(normal, 0.023 + 0.046 * (1 - lift));
    const grip = around(tip, q, 0.012 * s, 0.016 + 0.005 * Math.cos(w), -0.094);
    return { surface, normal, tip, grip, lift, side: s };
  }
  function washPair(f, s, j, a, k) {
    if (a.wash?.pair == null) return f;
    const p = bathMark(a, j);
    const { axis, hip, lead, spine, head, r, side, w, stride } = p;
    const g = w * k;
    const feet = pair((sign, i) => {
      const h = 0.069 + stride * 0.012 * (0.5 + 0.5 * Math.sin(p.u * 9 + i * PI));
      const toe = around(hip, axis, sign * 0.046, 0, 0.003 + 0.012 * sign * stride);
      toe.y = h;
      return leg(axis, sign, toe, 0, V(sign * 0.068, 0, 1));
    });
    if (!g) return f;
    const idle = pair((sign, i) => {
      // Put down the free hand before changing roles; the next receiver
      // folds her arm back in only after stepping into her own mark.
      const tuck = !lead && side === sign ? pulse(0.67, 1.64, 5.97, 6.86, r) : 0;
      const rock = Math.sin(p.u * 2.71 + i * 1.76);
      const target = around(
        hip,
        axis,
        sign * mix(0.118, 0.028, tuck),
        mix(-0.043, 0.074, tuck) + 0.006 * rock,
        mix(0.038 + 0.008 * rock, 0.14, tuck),
      );
      const pose = arm(
        axis,
        sign,
        target,
        -sign * mix(0.11, 0.88, tuck),
        mix(-0.96, -0.27, tuck),
        mix(0.26, 0.22, tuck),
        V(sign * 0.54, -0.55, -0.89),
        V(-sign * mix(1, 0.5, tuck), 0.06, -0.22),
        0.6,
      );
      if (!lead || side !== sign) return pose;
      const aim = brushTarget(a),
        up = pulse(1.36, 2.27, 5.56, 6.32, r);
      const hold = around(aim.grip, axis, 0.012 * sign, 0.008, -0.008);
      const hand = arm(
        axis,
        sign,
        hold,
        sign * 0.028,
        -0.26,
        0.96,
        V(sign * 0.98, -0.48, -0.1),
        V(-sign, 0.05, 0.02),
        2.05,
      );
      const reach = blend(pose, hand, up);
      reach.p.y += 0.031 * Math.sin(PI * up);
      return reach;
    });
    const res = blend(
      f,
      { hip, q: axis, spine, head, feet, arms: idle, dress: axis, tail: axis },
      g,
    );
    res.sleep = mix(f.sleep || 0, lead ? 0 : 0.55 * p.lift, g);
    res.smile = mix(0.18, lead ? 0.24 : 0.35, g);
    return res;
  }

  // A single, closed white towel wrap. The Snow head, hair and
  // skeleton are reused. No unclothed intermediate mesh or outfit state.
  function makeRinseStage() {
    const ivory = 0xfffdfa;
    function fabric(geo, color, parent, name = "") {
      const m = new T.Mesh(
        geo,
        new T.MeshLambertMaterial({
          color,
          emissive: new T.Color(color).multiplyScalar(0.2),
          side: T.DoubleSide,
        }),
      );
      m.name = name;
      parent.add(m);
      return m;
    }
    function sphere(parent, color, x, y, z) {
      const m = fabric(new T.SphereGeometry(1, 16, 12), color, parent);
      m.scale.set(x, y, z);
      return m;
    }
    // Continuous terry wrap. The outer lap and turned-down edge share the
    // underlying surface; the inner sheet remains closed through every pose.
    let noise = 4129;
    const bytes = new Uint8Array(128 * 128 * 4);
    for (let i = 0; i < bytes.length; i += 4) {
      noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
      const n = 222 + ((noise >>> 24) % 34);
      bytes.set([n, n, n, 255], i);
    }
    const nap = new T.DataTexture(bytes, 128, 128, T.RGBAFormat);
    nap.wrapS = nap.wrapT = T.RepeatWrapping;
    nap.magFilter = T.LinearFilter;
    nap.generateMipmaps = true;
    nap.minFilter = T.LinearMipmapLinearFilter;
    nap.needsUpdate = true;
    const terry = new T.MeshLambertMaterial({
      name: "Snow.whiteTerry",
      color: 0xffffff,
      map: nap,
      vertexColors: true,
      emissive: 0x909095,
      side: T.DoubleSide,
    });
    // Self-occlusion has to affect the soft ambient fill as well as direct light.
    terry.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "vec3 totalEmissiveRadiance = emissive;",
        "vec3 totalEmissiveRadiance = emissive * vColor.rgb;",
      );
    };
    function sheet(parent, name, rows, num, closed, sample) {
      const points = [],
        uv = [],
        tints = [],
        tri = [],
        stride = num + 1;
      rows.forEach((h, row) => {
        for (let i = 0; i <= num; i++) {
          const [x, y, z, light, u, v] = sample(h, i / num);
          points.push(x, y, z);
          uv.push(u, v);
          tints.push(
            light * (0.89 + 0.11 * light),
            light * (0.93 + 0.07 * light),
            light * (1.18 - 0.18 * light),
          );
          if (row && i) {
            const a = row * stride + i;
            tri.push(a - stride - 1, a - stride, a - 1, a - stride, a, a - 1);
          }
        }
      });
      if (closed) {
        const last = stride * (rows.length - 1);
        for (let i = 1; i < num - 1; i++) tri.push(0, i + 1, i, last, last + i, last + i + 1);
      }
      const geo = new T.BufferGeometry(),
        pos = new T.Float32BufferAttribute(points, 3);
      geo.setAttribute("color", new T.Float32BufferAttribute(tints, 3));
      geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      geo.setAttribute("position", pos);
      geo.setIndex(tri);
      geo.computeVertexNormals();
      const m = new T.Mesh(geo, terry);
      m.name = name;
      parent.add(m);
      return { m, geo, pos, rest: pos.array.slice() };
    }
    // Low-order cloth response. The four followers belong to this actor,
    // not to the shared material. No vertex history, time step loop or cloth solver.
    function fallResponse() {
      let stamp = NaN;
      const tracking = (d, b, angular = false) => {
        const k = d * d + b * b,
          delay = (2 * d) / k;
        let anchor = 0,
          lag = 0,
          speed = 0;
        return (value, dt) => {
          let delta = value - anchor;
          if (angular) delta = Math.atan2(Math.sin(delta), Math.cos(delta));
          anchor = value;
          if (!(dt >= 0 && dt <= 0.24) || Math.abs(delta) > (angular ? 1.1 : 0.12)) {
            speed = lag = 0;
          } else if (dt > 1e-6) {
            // Exact damped spring with a linearly moving anchor. Store the
            // velocity in world space so a stop leaves a little follow-through.
            const rate = delta / dt,
              x = lag + delay * rate,
              v = speed - rate;
            const e = Math.exp(-d * dt),
              s = (e * Math.sin(b * dt)) / b,
              c = e * Math.cos(b * dt);
            lag = x * (c + d * s) + v * s - delay * rate;
            speed = v * (c - d * s) - k * x * s + rate;
          }
          return lag;
        };
      };
      const middle = tracking(12, 17, true),
        edge = tracking(6.8, 8.1, true);
      const horizontal = tracking(8.1, 9.4),
        depth = tracking(8.1, 9.4);
      const forward = V(),
        anchor = V(),
        swing = V();
      return (pose, hipInv, now, fresh) => {
        const elapsed = fresh ? NaN : now - stamp;
        stamp = now;
        forward.set(0, 0, 1).applyQuaternion(pose.q);
        const heading = Math.atan2(forward.x, forward.z);
        const mid = 0.18 * Math.tanh(middle(heading, elapsed) / 0.18);
        const hem = 0.332 * Math.tanh(edge(heading, elapsed) / 0.332);
        anchor.set(0, 0.143, 0).applyQuaternion(pose.spine).add(pose.hip);
        swing.set(horizontal(anchor.x, elapsed), 0, depth(anchor.z, elapsed));
        swing.clampLength(0, 0.008).applyQuaternion(hipInv);
        return { mid, hem, swing };
      };
    }
    function makeTowel(g) {
      // A flat hanging end, a covered return on the right, and a narrow
      // turned-in selvage. Only the opaque inner wrap goes all the way round.
      const topY = 0.178,
        hemY = -0.065,
        span = topY - hemY;
      const levels = [
        -0.214, -0.211, -0.208, -0.203, -0.199, -0.194, -0.173, -0.149, -0.115, -0.084, -0.047,
        -0.014, 0.017, 0.05, 0.079, 0.104, 0.123, 0.14, 0.149, 0.155, 0.16,
      ].map((y) => topY - ((0.16 - y) / 0.374) * span);
      const depth = (y) => Math.min(1, Math.max(0, (topY - y) / span));
      const edge = (y) => 0.756 - 0.511 * depth(y) - 0.096 * Math.sin(PI * depth(y));
      function wrapPoint(y, t, panel, turn = 0) {
        const c = Math.cos(t),
          s = Math.sin(t),
          v = depth(y);
        const front = ease(-0.76, 0.32, c),
          face = ease(0.04, 0.92, c);
        const hip = ease(0.113 + 0.063 * (1 - front), 0.717, v),
          flare = hip + 0.21 * ease(0.67, 1, v);
        const drape = Math.max(hip, front);
        const u = edge(y) - t,
          lip = panel ? 1 - ease(0, 0.166, u) : 0;
        const hem = ease(0.81, 1, v),
          top = 1 - ease(0, 0.194, v);
        const wing = ease(0.7, 0.975, Math.abs(s)),
          grip = top * ease(-0.79, -0.22, c);
        // The rectangular face is nearly flat. Left and right turn towards
        // the sides in different places; the free corner hangs clear.
        const snug = 1 - ease(0.08, 0.58, v),
          cinch = ease(0.148, topY, y),
          diag = 4 * s * s * c * c * snug,
          cornerPad =
            (0.0105 * front * (1 - 0.68 * cinch) + (0.0045 + 0.003 * cinch) * (1 - front)) * diag;
        const rx =
          robeX -
          (0.005 + 0.003 * (1 - ease(0.025, 0.34, v))) * front +
          0.02 * flare -
          0.0075 * snug -
          (0.0045 * front + 0.0015 * (1 - front)) * cinch +
          cornerPad;
        const rz =
          robeZ +
          (0.004 - 0.004 * top) * front +
          0.024 * flare -
          (0.0075 - 0.0045 * front) * snug -
          (0.0085 * front - 0.0035 * (1 - front)) * cinch +
          cornerPad;
        const pull = Math.exp(-3.6 * v) * face;
        // Bias folds fan out from the tucked end instead of rigid fluting.
        const tension = v - (0.027 + 0.086 * u);
        const valley = Math.exp(-950 * tension * tension);
        const crest = Math.exp(-660 * (tension - 0.051) ** 2);
        const crease = (crest - 1.24 * valley + 0.35 * Math.sin(25 * v - 3 * u)) * pull;
        const fall = Math.sin(6 * t + 1.5 * v - 0.2) + 0.35 * Math.cos(10 * t - 0.4 - 2 * v);
        const billow = 0.0026 * fall * hip;
        const bend = (0.0041 * crease + 0.0014 * Math.sin(6 * t + v * 2)) * drape + billow;
        const tucked = top * ease(0.27, 0.74, t);
        const attached = ease(-1.925, -0.98, t);
        const lift = panel
          ? 0.0008 +
            (0.0031 + 0.002 * lip + 0.004 * lip * hem + 0.001 * top) *
              (1 - 0.65 * tucked) *
              attached
          : 0;
        const radius = bend + lift * (1 - turn) + 0.00032 * turn;
        const x =
          (rx + radius) * s * (1 + 0.077 * face - grip * (0.012 + 0.016 * wing)) +
          0.0036 * hip * face;
        const z =
          (rz + radius) *
          c *
          (1 + (0.24 + 0.16 * snug) * s * s * front + 0.14 * s * s * (1 - front) * snug);
        // A slightly rising top edge, a shallow return at the far corner,
        // and one soft upward turn where the overlapping layers separate.
        const upper = front * top * (-0.004 + 0.005 * s - 0.0025 * face) - 0.005 * wing * grip;
        const corner = panel ? 1 - ease(0.006, 0.7, u) : 0;
        const foot =
          hem * (0.015 * face + 0.0016 * Math.sin(3 * t + 0.38) + 0.0018 * Math.cos(2 * t - 0.2));
        const under =
          hem *
          (panel
            ? -0.003 + 0.01 * corner + 0.0045 * lip * ease(0.98, 1, v)
            : 0.004 - 0.006 * ease(0.06, 0.93, s) * front);
        const tuck = panel ? top * (0.0008 + lip * 0.0014) * attached - 0.002 * lip * (1 - lip) : 0;
        const seam = ease(0.952, 0.964, v) * (1 - ease(0.975, 0.985, v));
        const cast = panel ? 0 : Math.exp(-99 * (u + 0.035) ** 2);
        const side = panel ? 0.08 * Math.exp(-440 * (u - 0.072) ** 2) : 0;
        const wrap = Math.exp(-68 * (v - 0.277 - 0.04 * u * u) ** 2) * face;
        const grain =
          0.031 * Math.sin(6 * t + v * 0.87) * drape +
          0.167 * crease -
          0.064 * wrap +
          0.044 * fall * hip;
        const binding = Math.exp(-4200 * (v - 0.033) ** 2) * face;
        const tint =
          (1 +
            0.078 * face -
            0.044 * top +
            0.07 * lip +
            grain -
            0.116 * seam -
            side -
            0.084 * binding) *
          (panel ? 1 - 0.059 * hem : 1 - front * (0.15 + 0.54 * cast));
        return [x, y + upper + foot + under + tuck, z, tint, t * 0.52, v * 2.13 * (span / 0.374)];
      }
      const body = sheet(g, "wash.coat", levels, 88, false, (y, u) =>
        wrapPoint(y, (u - 0.5) * 2 * PI, false),
      );
      const lap = sheet(g, "wash.lap", levels, 64, false, (y, u) =>
        wrapPoint(y, mix(-1.92, edge(y), u), true),
      );
      // Actual side thickness with a shadow, not a painted vertical stripe.
      const fold = sheet(g, "wash.fold", levels, 6, false, (y, u) => {
        const pt = wrapPoint(y, edge(y) + 0.022 * Math.sin(u * PI), true, u);
        pt[3] *= 1 - 0.71 * ease(0.015, 0.83, u);
        return pt;
      });
      fold.m.userData.feature = "turned-edge";
      // Close the thickness of the top leaf into the inside, not a round
      // piping. The return broadens and rolls under at the tuck.
      const turn = sheet(g, "wash.return", [0, 0.16, 0.44, 0.72, 1], 64, false, (u, w) => {
        const t = mix(-1.92, edge(topY), w);
        const a = wrapPoint(topY, t, true),
          b = wrapPoint(topY, t, false);
        const roll = 0.0011 * ease(0, 0.4, w) + 0.0009 * ease(0.86, 1, w);
        return [
          mix(a[0], b[0], u),
          mix(a[1], b[1], u) + roll * Math.sin(PI * u),
          mix(a[2], b[2], u),
          1.13 - 0.3 * u,
          t * 0.52,
          u * 0.02,
        ];
      });
      const shells = [body, lap, fold, turn],
        p = V(),
        u = V();
      const response = fallResponse();
      // Same angular basis on the outer leaf, its turned edge, and the backing.
      // Prepare once. All loops use the original grid and buffer allocations.
      for (const mesh of shells) {
        const { geo, pos, rest } = mesh;
        mesh.light = geo.attributes.color.array.slice();
        mesh.weights = new Float32Array(7 * pos.count);
        for (let i = 0; i < pos.count; i++) {
          const t = geo.attributes.uv.getX(i) / 0.52;
          const y = rest[3 * i + 1],
            v = depth(y);
          const free = ease(0.217, 0.754, v);
          const tail = ease(0.471, 0.965, v);
          // Two broad, oblique folds travel across the fabric as the
          // support changes sides. The upper contact band stays pinned.
          const a = 4 * t + 2.9 * v,
            b = 7 * t - 1.8 * v;
          mesh.weights.set(
            [
              free,
              tail,
              Math.sin(t),
              Math.cos(t),
              0.75 * Math.sin(a) + 0.25 * Math.sin(b),
              0.74 * Math.cos(a) + 0.26 * Math.cos(b),
              ease(-0.065, 0.042, rest[3 * i + 2]),
            ],
            7 * i,
          );
        }
      }
      return (pose, rel, now, fresh) => {
        const inv = pose.spine.clone().invert(),
          hipQ = inv.clone().multiply(pose.q);
        const hipInv = pose.q.clone().invert();
        const chest = rel("Chest").applyQuaternion(inv);
        const pinX = chest.x,
          pinZ = chest.z + 0.008;
        const { mid, hem, swing } = response(pose, hipInv, now, fresh);
        const lift = ["L", "R"].map((k) =>
          ease(0.085, 0.256, rel("LowerArm" + k).applyQuaternion(inv).y),
        );
        const sway = hipQ.y * 0.014 + (lift[0] - lift[1]) * 0.001;
        const knees = ["L", "R"].map((k) => rel("LowerLeg" + k).applyQuaternion(hipInv));
        const forward = Math.min(0.074, Math.max(0, ...knees.map((p) => p.z - 0.028)));
        const pull = clamp(hem * 3.1 + 18 * swing.x + 0.26 * (lift[0] - lift[1]), -1, 1);
        const load = clamp(
          2.1 * Math.abs(hem - mid) + 37 * swing.z + 0.22 * (lift[0] + lift[1]),
          -0.75,
          1,
        );
        // Motion only adds ease and downward slack; do not lift the
        // hem to clear the legs. Preserve the protected overlap at the top.
        for (const { geo, pos, rest, weights: w, light } of shells) {
          const color = geo.attributes.color;
          for (let i = 0; i < pos.count; i++) {
            const k = i * 7,
              j = i * 3,
              hang = w[k],
              tail = w[k + 1];
            p.fromArray(rest, j);
            const pin = 1 - hang;
            if (!hang) {
              pos.setXYZ(i, p.x + pinX, p.y, p.z + pinZ);
              continue;
            }
            const twist = mid * hang + (hem - mid) * tail;
            const sn = twist * (1 - (twist * twist) / 6),
              cs = 1 - twist * twist * 0.5;
            const wave = hang * (pull * w[k + 4] + load * w[k + 5]);
            const foldDepth = 0.0029 * wave;
            const x = p.x + foldDepth * w[k + 2],
              z = p.z + foldDepth * w[k + 3];
            p.x = (x * cs + z * sn) * (1 + 0.035 * tail) + sway * hang + swing.x * tail;
            p.z = z * cs - x * sn + forward * tail * w[k + 6] + swing.z * tail;
            p.y -= tail * (0.0022 * Math.abs(pull) + 0.0017 * wave + 0.0018 * Math.abs(load));
            u.copy(p).applyQuaternion(hipQ);
            p.x += pinX * pin;
            p.z += pinZ * pin;
            p.lerp(u, hang);
            pos.setXYZ(i, p.x, p.y, p.z);
            const shade = 1 + 0.092 * wave;
            color.setXYZ(i, light[j] * shade, light[j + 1] * shade, light[j + 2] * shade);
          }
          color.needsUpdate = pos.needsUpdate = true;
          geo.computeVertexNormals();
        }
      };
    }
    function tube(parent, color, r1, r2) {
      const m = fabric(new T.CylinderGeometry(r2, r1, 1, 18), color, parent);
      return (a, b) => {
        m.position.copy(a).lerp(b, 0.5);
        m.scale.y = Math.max(0.0001, a.distanceTo(b));
        m.quaternion.setFromUnitVectors(Y, b.clone().sub(a).normalize());
      };
    }
    const layers = actors.map((a, j) => {
      if (a.motionOnly) return () => {};
      const g = new T.Group();
      a.base.add(g);
      g.name = "wash.robe";
      g.visible = false;
      g.scale.setScalar(1 / a.base.scale.x);
      const torso = new T.Group();
      g.add(torso);
      const drape = makeTowel(torso);
      // Reuse the Snow head, neck, shoulder line, arms and lower legs. All
      // costume changes are atomic. The fully closed wrap replaces the middle.
      const skin = a.meshes.Body_base,
        geom = skin.geometry,
        ix = geom.index.array;
      const fingers = new T.BufferGeometry(),
        indices = [];
      const handBones = skin.skeleton.bones.map((b) =>
        /^(Hand|Thumb|Index|Middle|Ring|Little|LowerArm|UpperArm|Elbow)/.test(b.name),
      );
      const mask = Array.from({ length: geom.attributes.position.count }, () => true);
      for (let i = 0; i < ix.length; i += 3)
        if (mask[ix[i]] || mask[ix[i + 1]] || mask[ix[i + 2]])
          indices.push(ix[i], ix[i + 1], ix[i + 2]);
      for (const [key, attr] of Object.entries(geom.attributes)) fingers.setAttribute(key, attr);
      fingers.setIndex(indices);
      // Body_base uses Body + opaque knit in the daily wardrobe. Reuse the
      // original Body texture only on the existing arm and lower-leg faces.
      // Keep the wash light tint: the default cool ambient tint looks blue here.
      const baseMat = Array.isArray(skin.material)
        ? skin.material.find((m) => m.name === "Body")
        : skin.material;
      const handTone = new T.MeshLambertMaterial({
        color: 0xffece9,
        emissive: 0xa18b85,
        side: T.DoubleSide,
      });
      let surface = handTone;
      if (baseMat?.map && fingers.hasAttribute("uv")) {
        // The small wrist helper has no source UVs. Keep it untextured, and
        // never change the shared atlas or either character's everyday material.
        surface = handTone.clone();
        surface.name = "Snow.washBody";
        surface.map = baseMat.map;
        surface.emissiveMap = baseMat.emissiveMap ?? baseMat.map;
        surface.color.setHex(0xfff7f6);
        surface.emissive.setHex(0xa09490);

        // Visibility belongs to the mesh driver, not to material selection.
        // Partition the private index once, without adding/removing faces,
        // changing winding, or writing to Body_base's shared attributes.
        const limbBone = skin.skeleton.bones.map(
          (b, i) => handBones[i] || /^(LowerLeg|Knee|Foot|Toes)/.test(b.name),
        );
        const { skinIndex: si, skinWeight: sw } = geom.attributes;
        const onLimb = new Uint8Array(si.count);
        for (let i = 0; i < si.count; i++) {
          let weight = 0;
          for (let j = i * 4; j < i * 4 + 4; j++) if (limbBone[si.array[j]]) weight += sw.array[j];
          onLimb[i] = Number(weight > 0.49);
        }
        const ordered = fingers.index.array;
        let offset = 0;
        for (const slot of [0, 1]) {
          const start = offset;
          for (let i = 0; i < indices.length; i += 3) {
            const x = indices[i],
              y = indices[i + 1],
              z = indices[i + 2];
            if ((onLimb[x] | onLimb[y] | onLimb[z]) !== slot) continue;
            ordered[offset++] = x;
            ordered[offset++] = y;
            ordered[offset++] = z;
          }
          if (offset > start) fingers.addGroup(start, offset - start, slot);
        }
        surface = [handTone, surface];
      }
      const hands = new T.SkinnedMesh(fingers, surface);
      hands.name = "wash.hands";
      hands.bind(skin.skeleton, skin.bindMatrix);
      hands.frustumCulled = false;
      skin.parent.add(hands);
      hands.visible = false;
      const hair = Object.values(a.B)
        .filter((b) => b.parent?.name === "Hair_Root" && b.name.startsWith("Back_Hair_"))
        .map((b) => [b, b.scale.clone()]);
      const bun = new T.Group();
      g.add(bun);
      sphere(bun, 0xdce4fc, 0.068, 0.056, 0.045);
      const tie = fabric(new T.TorusGeometry(0.051, 0.007, 8, 26), ivory, bun);
      tie.rotation.x = 1.35;
      tie.position.y = -0.021;
      const limbs = pair((sign, i) => {
        const k = i ? "R" : "L";
        // The stock arm was hidden by wide cuffs. Preserve wrist volume at
        // sharp turns instead of showing a pinched joint from linear skinning.
        const joint = new T.Mesh(new T.SphereGeometry(1, 14, 10), handTone);
        g.add(joint);
        joint.scale.set(0.0086, 0.015, 0.0086);
        return (pose, rel) => {
          // A long cuff used to mask extreme wrist roll. Limit the visible
          // hand flex, preserving the solved elbow and wrist positions.
          const wrist = a.B["Hand" + k],
            fore = a.B["LowerArm" + k];
          const middle = rel("MiddleProximal" + k),
            tip = rel("Hand" + k);
          const dir = middle.sub(tip).normalize(),
            axis = tip.sub(rel("LowerArm" + k)).normalize();
          const angle = dir.angleTo(axis),
            limit = 0.47;
          if (angle > limit) {
            const lift = Q().slerp(Q().setFromUnitVectors(dir, axis), 1 - limit / angle);
            const local = fore.getWorldQuaternion(Q());
            wrist.quaternion.premultiply(local.clone().invert().multiply(lift).multiply(local));
            wrist.updateMatrixWorld(true);
          }
          joint.position.copy(norm(rel("Hand" + k), rel("LowerArm" + k), 0.042));
          joint.quaternion.setFromUnitVectors(Y, axis);
        };
      });
      // Keep the source costume untouched. Only a complete wrap is ever
      // substituted; original per-mesh visibility is reinstated on all exits.
      const legacy = [
        "Body_base",
        "Dress",
        "Sleeve",
        "Socks",
        "Rabbit_Tail",
        "Butterfly_Front",
        "Underwear_Tops",
        "ShoulderFrill＆Ribbon",
        "Hair_Ribbon",
      ]
        .map((k) => a.meshes[k])
        .filter(Boolean);
      let shown = null;
      return (pose, wear, pin, now) => {
        const fresh = !shown;
        hands.visible = wear;
        if (shown || wear)
          for (const [b, start] of hair) {
            b.scale.copy(start).multiplyScalar(1 - 0.705 * pin);
            b.updateMatrixWorld(true);
          }
        if (wear && !shown) {
          shown = legacy.map((o) => o.visible);
          g.visible = true;
        }
        if (!wear && shown) {
          legacy.forEach((o, n) => (o.visible = shown[n]));
          g.visible = false;
          shown = null;
        }
        if (!wear) return;
        for (const m of legacy) m.visible = false;
        const rel = (key) => rigs[j].pos(key).sub(pose.hip);
        bun.visible = pin > 0.01;
        bun.scale.setScalar(pin);
        bun.position.copy(around(rel("Head"), pose.head, 0, 0.076, -0.099));
        bun.quaternion.copy(pose.head);
        torso.quaternion.copy(pose.spine);
        drape(pose, rel, now, fresh);
        for (const fn of limbs) fn(pose, rel);
        g.updateMatrixWorld(true);
      };
    });
    const brush = new T.Group();
    brush.name = "wash.brush";
    stage.add(brush);
    const head = new T.Group();
    brush.add(head);
    const bristle = sphere(head, ivory, 0.042, 0.036, 0.023);
    bristle.name = "wash.bristle";
    const back = sphere(head, 0xd59d68, 0.044, 0.039, 0.012);
    back.position.z = 0.018;
    const grip = tube(brush, 0xd49a67, 0.011, 0.009);
    const bubbles = [];
    for (let i = 0; i < 8; i++) {
      const q = i * 2.399;
      const o = sphere(head, i % 3 ? 0xfffefa : 0xcde3fb, 0.009, 0.009, 0.009);
      o.position.set(0.037 * Math.cos(q), 0.032 * Math.sin(q), -0.005);
      bubbles.push(o);
    }
    return (s, poses) => {
      const a = s.daily,
        clock = a?.id === "wash" ? a.wash : null;
      const pin =
        clock?.robe && clock.pair != null ? pulse(0.03, 1.17, 13.14, 14.18, clock.pair) : 0;
      for (let j = 0; j < 2; j++) {
        const local = s.night ? s.night.slots[j]?.wash : clock;
        layers[j](poses[j], !!local?.robe, pin, s.now);
      }
      brush.visible = false;
      if (!clock?.robe || clock.pair == null || a.k < 0.79) return;
      const x = brushTarget(a),
        j = clock.pair < 7.1 ? 0 : 1,
        r = clock.pair - 6.58 * j;
      const weight = pulse(1.04, 1.6, 6.06, 6.51, r) * ease(0.79, 0.98, a.k);
      if (weight <= 0) return;
      brush.visible = true;
      brush.userData.helper = j;
      const sign = j ? -1 : 1,
        pose = poses[j];
      const centre = rigs[j].pos(sign > 0 ? "MiddleProximalL" : "MiddleProximalR");
      centre.addScaledVector(turn(X, pose.q), -0.008 * sign * x.lift);
      centre.y -= 0.005 * x.lift;
      const behind = centre
        .clone()
        .addScaledVector(turn(V(0.072 * sign, 0.038, 0.034), pose.q), weight);
      head.position.copy(behind).lerp(x.tip, x.lift);
      head.quaternion.setFromUnitVectors(V(0, 0, 1), x.normal);
      head.scale.setScalar(weight);
      const end = head.position.clone().addScaledVector(x.normal, 0.016 * weight);
      grip(norm(end, centre, 1.25), end);
      for (let n = 0; n < bubbles.length; n++)
        bubbles[n].scale.setScalar(0.01 * x.lift * (0.75 + 0.25 * Math.sin(n * 5 + r * 8)));
      brush.updateMatrixWorld(true);
    };
  }
  let rinseStage = null;
  function dressBath(s, me, self) {
    if (!rinseStage && s.daily?.id !== "wash" && !s.night?.slots.some((a) => a?.id === "wash"))
      return;
    (rinseStage ??= makeRinseStage())(s, [me, self]);
  }
  return { washPair, dressBath };
}
