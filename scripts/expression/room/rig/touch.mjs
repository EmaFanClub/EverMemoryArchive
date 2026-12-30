import { bedCheek } from "./bed.mjs";
import * as T from "three";
import {
  ease,
  mix,
  Y,
  Q,
  arm,
  around,
  V,
  blend,
  turn,
  X,
  PI,
  Z,
  pitch,
  rot,
  slerp,
  yaw,
  pulse,
} from "./math.mjs";

// Return the exact action, not its name: a subsequent identical motion must
// never inherit an earlier frame's solved contact.
export function drawnContact(s, side, palm, kiss) {
  const x = s.house?.affection;
  if (!x?.contact || x.cancelled || x.phase !== "reaching") return;
  if (x.side) return side;
  if (x.kind === "hug")
    return s.hug?.phase === "hold" && s.hug.response > 0.9 ? x : undefined;
  if (s.pat !== x.layer || x.layer?.weight < 0.95) return;
  if (x.kind === "pat" && palm?.j === 1 && palm.hand > 0.95) return x;
  if (x.kind === "kiss" && kiss?.j === 1 && kiss.lip.distanceTo(kiss.mark) < 0.005) return x;
}

export function createTouch({ actors, rigs }) {
  // An upper-body layer. Run after walking, seats, hug, pages and pad placement.
  // Body sizes here are for the two 78 cm Snow rigs, in metres. No arm scaling.
  const hairRest = actors.map((actor) => actor.B.Hair_Root?.quaternion.clone());
  function softenPat(s, poses) {
    const h = s.touches ? s.touches.pat : s.pat;
    if (!h || !h.weight || h.kind === "kiss") return;
    const j = h.giver,
      k = 1 - j,
      g = poses[j],
      r = poses[k],
      mode = h.context;
    const live=s.house?.affection;
    const gap=g.hip.distanceTo(r.hip);
    const desk = mode === "desk",
      sofa = mode === "sofa" || (live && mode === "seated"),
      book = mode === "book",
      hug = mode === "hug",
      side = desk || sofa || book;
    // Choose the inner arm from the actual relative orientation: the
    // window seat can belong to either person and the bed faces another way.
    const sign = live && sofa ? (r.hip.clone().sub(g.hip).dot(turn(X,g.q))>0?1:-1) : book ? (s.reading?.first === j ? -1 : 1) : side ? (j ? 1 : -1) : hug ? 1 : -1;
    // The cheek solver owns head alignment. Fade out only the pat's torso
    // shifts as it takes over; the hand remains attached to the final head.
    const shared = ease(0.025, 0.82, s.touches?.kiss?.weight || 0);
    const u = h.weight,
      lean = ease(0.015, 0.919, u) * (1 - shared),
      hand = ease(0.132, 1, u),
      touch = ease(0.7, 1, u);
    const time = h.time,
      slow = Math.sin(time * 5.52 - 0.55);
    const sweep = (t) => 0.5 - 0.5 * Math.cos(t * 5.52 - 0.19 * Math.sin(t * 5.52));
    const rub = (h.nuzzle || 0) * touch;
    // Let her take the lead: pause the sweep and slide the hair under
    // the planted hand while the tilt and the smile catch up.
    const stroke = mix(sweep(time) * (1 - 0.14 * ease(0.68, 1.16, time)), 0.73, rub);
    // The shoulder leads; the head yields a little later, not on the same beat.
    const follow = sweep(Math.max(0, time - 0.085)),
      breath = 2 * follow;
    const toward = r.hip.clone().sub(g.hip);
    toward.y = 0;
    toward.normalize();
    const roll = Y.clone().cross(toward).normalize();
    const incline = (f, v) => f.spine.premultiply(Q().setFromAxisAngle(roll, v * lean));
    const shift = (f, v, all) => {
      const off = toward.clone().multiplyScalar(v * lean);
      f.hip.add(off);
      if (all) for (const o of f.arms) o.p.add(off);
      if (all || desk) for (const o of f.feet) o.p.add(off);
    };
    if (hug && j === 0) {
      // The upper hugging arm clears the lower one before it reaches up.
      // Her other arm remains around the back throughout.
      const side = r.q,
        base = r.arms[1];
      const open = arm(
        side,
        -1,
        around(r.hip, side, -0.219, 0.199, 0.039),
        -0.8,
        0.08,
        0.52,
        V(-0.75, 0.12, -0.64),
        V(-0.49, 0.09, -1),
        0.31,
      );
      const rest = arm(
        side,
        -1,
        around(r.hip, side, -0.105, 0.023, -0.086),
        0.11,
        -0.92,
        0.26,
        V(-0.26, -0.12, -1),
        V(-1, 0.16, 0.04),
        0.47,
      );
      const free = ease(0, 0.27, u),
        move = blend(blend(base, open, free), rest, ease(0.235, 0.494, u));
      if (free > 0 && free < 1) {
        move.p.addScaledVector(turn(X, side), -0.045 * Math.sin(PI * free));
        move.p.addScaledVector(turn(Z, side), 0.07 * Math.sin(PI * free));
      }
      // Once the hand has passed her shoulder, slide her free arm back
      // around the waist. It returns along the outside on withdrawal.
      const close = ease(0.61, 0.99, u) * shared;
      const low = blend(move, base, close);
      low.p.add(turn(V(-0.138, -0.018, 0.056).multiplyScalar(Math.sin(PI * close)), side));
      low.p.y -= 0.058 * close * ease(0, 1, (s.hug || s.nearPair)?.armLevel ?? 1);
      r.arms[1] = low;
    }
    if (!hug) {
      if (sofa) {
        const distance = live
          ? Math.max(0, Math.min(.32, gap - (mode === "seated" ? .33 : .374)))
          : j ? .244 : .192;
        shift(g,distance,true);
        if (j) shift(r, -0.013, true);
        // Weight comes off the cushion in two small pushes, not a root slide.
        const scoot = Math.sin(2 * PI * lean);
        g.hip.y += 0.009 * scoot * scoot;
        g.spine.multiply(pitch(0.087 * scoot * scoot));
      } else if (desk) {
        shift(g, j ? 0.108 : 0.158, !j);
        if (j) {
          // The other hand slides to the nearer keys as she leans sideways.
          const type = 1 - (g.lapRest || 0);
          g.arms[1].p.addScaledVector(toward, (0.184 * type + 0.113 * (1 - type)) * lean);
          g.arms[1].p.z -= 0.011 * type * lean;
          const keys = turn(V(-0.23, -0.37, 1).normalize(), g.q);
          g.arms[1].dir.lerp(keys, type * lean).normalize();
        }
      } else if (book) shift(g, 0.021, false);
      else shift(g, 0.014, false);
      incline(
        g,
        (sofa ? (live && gap<.4 ? .23 : j ? 0.48 : 0.57) : desk ? 0.52 : book ? 0.25 : 0.13) + 0.022 * stroke * touch,
      );
      incline(r, sofa ? (live && gap<.4 ? -.20 : j ? -0.43 : -0.375) : desk ? -0.37 : book ? -0.18 : -0.14);
      if (side) {
        // Keep enough of the partner's fringe turned toward the reaching hand
        // even if a page glance or listening pose happens at the same time.
        const rest = r.q
          .clone()
          .multiply(
            rot(sofa ? 0.026 : desk ? 0.005 : 0.24, -sign * (book ? 0.21 : desk ? 0.03 : 0.085), 0),
          );
        r.head = slerp(r.head, rest, (book ? 0.67 : desk ? 0.68 : 0.56) * lean);
        g.spine.premultiply(yaw(sign * (book ? 0.24 : desk ? 0.39 : 0.45) * lean));
        g.head = slerp(
          g.head,
          g.q
            .clone()
            .multiply(rot(book ? 0.085 : -0.035, sign * (book ? 0.72 : 1.06), -sign * 0.058)),
          lean,
        );
        g.eye = mix(g.eye || 0, -sign * 0.39, lean);
        g.head.multiply(rot(0.019 * follow * touch, sign * 0.025 * stroke * touch, 0));
        g.low = mix(g.low || 0, 0.04, lean);
      }
      // The recipient can keep looking at the page or screen. A small dip
      // follows the hand rather than starting on the button press.
      const dip = (sofa ? 0.22 : desk ? 0.21 : book ? 0.11 : 0.52) * lean + 0.024 * breath * touch;
      const nuzzle = desk || book ? 0.071 * (1 - follow) : 0.014;
      r.head.multiply(
        rot(
          dip,
          side ? -sign * (desk ? (j ? 0.026 : 0.38) : book ? 0.21 : 0.07) * lean : 0,
          side ? sign * (0.39 * lean + (0.031 + nuzzle) * touch) : 0.075 * lean,
        ),
      );
      if (!side) g.head.multiply(pitch(-0.195 * lean));
    } else r.head.multiply(rot(0.19 * lean, -sign * 0.17 * lean, sign * 0.26 * lean));
    if (rub > 0) {
      const tip = side ? 0.112 : hug ? 0.057 : 0.064;
      r.head.multiply(rot(-0.074 * rub, sign * 0.075 * rub, sign * tip * rub));
      if (!hug) incline(r, -0.025 * rub);
      r.eye = mix(r.eye || 0, -sign * 0.58, rub);
    }
    g.patCuff = (sofa && j ? 1.14 : 1) * ease(0.09, 0.64, u);
    // Fold the near ear away from the cuff; the two ears can also meet
    // when reaching up from the lower sofa cushion.
    r.patEar = {
      side: sign > 0 ? "R" : "L",
      bend: (0.76 + 0.031 * slow) * (hug && j ? ease(0.07, 0.66, u) : ease(0.15, 0.82, u)),
    };
    if (sofa && j) g.patEar = { side: "L", bend: 0.16 * lean };
    const answer = pulse(0.04, 0.24, 0.61, 1.02, time) + 0.52 * pulse(1.16, 1.34, 1.47, 1.85, time);
    r.sleep = Math.max(r.sleep || 0, (desk || book ? 0.55 : 0.94) * answer * touch, 0.98 * rub);
    r.smile = mix(r.smile || 0, 0.77 + 0.105 * slow + 0.107 * rub, touch);
    g.smile = mix(g.smile || 0, 0.53 + 0.09 * slow, lean);
    return {
      j,
      k,
      g,
      r,
      shared,
      peck: s.touches?.kiss,
      sign,
      hand: hug && !j ? ease(0.35, 1, u) : hand,
      lean,
      touch,
      stroke,
      mode,
    };
  }
  function strokeSnow(a) {
    const { j, k, g, r, sign, hand, stroke: t, mode } = a;
    const side = mode === "sofa" || mode === "book" || mode === "desk",
      hug = mode === "hug";
    const i = sign > 0 ? 0 : 1,
      near = -sign;
    const q = r.head,
      centre = rigs[k].pos("Head");
    // Fit both the palm heel and the pads to the curved fringe of Snow.
    // Coordinates in mm in a mirrored Head frame; n is the back of the hand.
    // Three measured positions per arc. The outer bangs are asymmetric.
    const front = !side && !hug,
      left = sign > 0;
    const b = 4 * t * (1 - t);
    const at = (start, mid, end) => mix(start, end, t) + b * (mid - (start + end) * 0.5);
    const wristAt = (x, y, z) => around(centre, q, near * x * 0.001, y * 0.001, z * 0.001);
    const axis = (x, y, z) => turn(V(near * x, y, z).normalize(), q);
    const wrist = front
      ? wristAt(22 - 15 * t, 110 + 11 * t, 73.8 - 2 * t)
      : left
        ? wristAt(at(79, 71, 65.8), at(107.3, 113.7, 121.2), at(27.8, 37, 43.9))
        : wristAt(at(79, 72, 59.8), at(109.7, 113.7, 118.5), at(27.8, 37.6, 49));
    const normal = front
      ? axis(0.3 - 0.14 * t, 0.58 + 0.08 * t, 0.75 - 0.02 * t)
      : axis(
          at(0.68, 0.58, 0.42),
          at(0.63, 0.67, left ? 0.71 : 0.68),
          at(0.37, 0.46, left ? 0.56 : 0.6),
        );
    const dir = front
      ? axis(-0.01 - 0.06 * t, 0.8 - 0.05 * t, -0.61 - 0.05 * t)
      : axis(
          at(-0.71, -0.73, left ? -0.798 : -0.72),
          at(0.7, 0.68, left ? 0.587 : 0.65),
          at(0.09, -0.07, left ? -0.14 : -0.23),
        );
    if (!front && !left) wrist.addScaledVector(normal, -0.00074 * (1 - t));
    const shoulder = rigs[j].pos(sign > 0 ? "UpperArmL" : "UpperArmR");
    let lane, rail;
    if (a.shared) {
      // Aim on the outer hair arc after cheek IK, not the frontal fringe
      // between the two heads. Coordinates are in the receiving Head frame.
      const d = hug ? -1 : front ? (j === 0 && a.peck.giver === 0 ? -1 : 1) : a.peck.giver ? -1 : 1;
      const W = (x, y, z) => around(centre, q, d * x * 0.001, y * 0.001, z * 0.001);
      const fringe = hug && j === 0 && a.peck.giver === 0;
      const D = d * near;
      lane = axis(D * 1.2, -0.39, fringe ? 1.5 : 0.26);
      if (side) rail = W(148, -34, 89);
      const p = fringe
        ? W(36 + 4 * t, 68 + 10 * t, 78 - 3 * t)
        : W(85 - 2 * t, 64 + 13 * t, 35 - 6 * t);
      const p0 = W(81, 59, 42);
      if (!fringe && p.distanceTo(shoulder) > 0.222)
        p.lerp(p0, ease(0.222, 0.235, p.distanceTo(shoulder)));
      wrist.lerp(p, a.shared);
      normal
        .lerp(fringe ? axis(D * 0.4, 0.14, 0.92) : axis(D * 0.94, 0.14 + 0.11 * t, 0.36), a.shared)
        .normalize();
      // Rotate around the crown when a kiss joins an already placed palm.
      wrist.addScaledVector(
        normal,
        0.009 * 4 * a.shared * (1 - a.shared) + (hug ? 0 : 0.0035) * a.shared,
      );
      dir
        .lerp(
          fringe ? axis(D * 0.47, 0.81, -0.36) : axis(-D * (0.14 + 0.1 * t), 0.94, -0.34),
          a.shared,
        )
        .normalize();
    }
    const goal = wrist.clone().addScaledVector(dir, 0.033);
    const outside = turn(X, g.q).multiplyScalar(sign);
    const fore = turn(Z, g.q);
    // Steer the elbow from a virtual point one forearm behind the palm.
    // Don't ask the wrist to absorb a drooping elbow at the end of the reach.
    const pole = wrist
      .clone()
      .sub(shoulder)
      .addScaledVector(dir, -0.114)
      .addScaledVector(outside, side ? 0.005 : 0.021)
      .addScaledVector(fore, side ? 0.014 : -0.006);
    pole.y -= 0.009;
    pole.normalize();
    if (lane) pole.lerp(lane, a.shared * 0.78).normalize();
    const base = g.arms[i];
    const desired = { p: goal, dir, pole, basis: g.spine, n: normal, curl: -0.34 };
    const middle = Math.sin(PI * hand);
    const aim = blend(base, desired, hand);
    // Clear cuffs, props and the hat brim before settling on the hair.
    const via = shoulder
      .clone()
      .addScaledVector(outside, side ? 0.106 : 0.073)
      .addScaledVector(fore, side ? 0.168 : 0.17);
    via.y += side ? 0.028 : -0.003;
    aim.p.lerp(via, 0.71 * middle * middle);
    aim.p.addScaledVector(normal, 0.047 * middle * hand);
    if (front) {
      aim.pole.addScaledVector(Y, -0.63 * middle * middle);
      if (lane) aim.p.addScaledVector(normal, 0.04 * middle * hand * a.shared);
    }
    const frame = (o) => {
      const x = o.dir.clone().normalize().multiplyScalar(sign),
        z = x.clone().cross(o.n).normalize(),
        y = z.clone().cross(x);
      return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
    };
    const rotation = slerp(frame(base), frame(desired), hand);
    if (hug) {
      // Open a small lane to the outside of the other shoulder, palm inward,
      // then come down to the hair. Interpolate the wrist, not the fingertips.
      const pass = middle * middle;
      const start = base.p.clone().addScaledVector(base.dir, -0.033);
      const lift = shoulder.clone().addScaledVector(outside, 0.078).addScaledVector(fore, 0.144);
      lift.y += 0.021;
      const from = turn(X, rotation).multiplyScalar(sign);
      const mid = outside
        .clone()
        .multiplyScalar(-0.43)
        .addScaledVector(fore, 0.73)
        .addScaledVector(Y, 0.58);
      rotation.premultiply(Q().setFromUnitVectors(from, from.clone().lerp(mid, pass).normalize()));
      const guide = start.lerp(wrist, hand).lerp(lift, pass);
      guide.addScaledVector(
        outside,
        (j ? 0.046 : 0.021 + 0.038 * a.shared) * pulse(0.01, 0.18, 0.24, 0.41, hand),
      );
      guide.addScaledVector(normal, 0.068 * middle * ease(0.47, 0.75, hand));
      guide.y += 0.035 * Math.sin(PI * hand) * (2 * hand - 1);
      if (lane)
        guide.addScaledVector(normal, a.shared * 0.045 * pulse(0.27, 0.56, 0.72, 0.99, hand));
      aim.p.copy(guide).addScaledVector(turn(X, rotation), sign * 0.033);
      aim.pole.addScaledVector(outside, pass * 1.32);
    }
    if (rail) {
      const from = base.p.clone().addScaledVector(base.dir, -0.033);
      const path = from.lerp(wrist, hand).lerp(rail, middle * middle);
      path.addScaledVector(normal, 0.059 * middle * hand);
      aim.p.lerp(path.addScaledVector(turn(X, rotation), sign * 0.033), a.shared);
      aim.pole.lerp(lane, a.shared * middle);
    }
    aim.dir = turn(X, rotation).multiplyScalar(sign);
    aim.n = turn(Y, rotation);
    g.arms[i] = aim;
    return {
      q,
      point: goal,
      dir,
      normal,
      centre,
      shoulder,
      sign,
      j,
      hand,
      reach: shoulder.distanceTo(wrist),
    };
  }
  // Cheek pecks: a different contact pair, never a hand target. Fit in the
  // recipient's Head frame (metres), not on the joined line of the two roots.
  function cheekPose(s, poses) {
    const h = s.touches ? s.touches.kiss : s.pat;
    if (h?.kind !== "kiss" || !h.weight) return;
    const j = h.giver,
      k = 1 - j,
      g = poses[j],
      r = poses[k],
      mode = h.context;
    const live=s.house?.affection;
    const gap=g.hip.distanceTo(r.hip);
    const sofa = mode === "sofa" || (live && mode === "seated"),
      desk = mode === "desk",
      book = mode === "book",
      hug = mode === "hug";
    const side = desk || book || sofa;
    const near = live && sofa ? (g.hip.clone().sub(r.hip).dot(turn(X,r.q))>0?1:-1) : book
      ? s.reading?.first === j
        ? 1
        : -1
      : side
        ? j
          ? -1
          : 1
        : hug
          ? j
            ? -1
            : 1
          : j
            ? 1
            : -1;
    const u = h.weight,
      lean = ease(0.025, 0.975, u),
      turnIn = ease(0.025, 0.81, u);
    // The same waveform drives both playback and a sampled in-flight gap.
    // During the short settle, distance can only decrease, never recoil.
    const plant = h.plant,
      time = plant?.at ?? h.time,
      cycle = time % 5.7,
      beat = cycle < 2.56 ? cycle : cycle - 2.56;
    const lift =
      (plant?.single ?? h.oneShot)
        ? ease(0.52, 0.98, time)
        : pulse(0.32, 0.99, cycle < 2.56 ? 1.76 : 2.31, cycle < 2.56 ? 2.56 : 3.14, beat);
    const away = plant ? lift * (1 - ease(0, 0.24, plant.age)) : h.mode === "still" ? 0 : lift;
    if (mode === "bed") return bedCheek(h, poses, away);
    const contact = ease(0.75, 0.99, u) * (1 - away);
    const toward = r.hip.clone().sub(g.hip);
    toward.y = 0;
    toward.normalize();
    const axis = Y.clone().cross(toward);
    const facing = Math.atan2(-toward.x, -toward.z);
    const shift = (idx, f, off) => {
      f.hip.add(off);
      if (side && !book) {
        for (const o of f.feet) o.p.add(off);
        for (const o of f.arms) o.p.addScaledVector(off, desk && idx ? 0.73 : 1);
      }
    };
    // The lower sofa cushion needs less inclination than the high one.
    const bend = (idx, f, sign) => {
      const angle = live && sofa && gap<.4 ? .24 : sofa
        ? idx
          ? 0.255
          : 0.725
        : desk
          ? sign > 0
            ? 0.52
            : 0.38
          : book
            ? 0.46
            : hug
              ? 0.12
              : 0.431;
      const yawIn = side ? (sign > 0 ? 0.56 : 0.21) : hug ? 0.025 : sign > 0 ? 0.09 : 0.28;
      const body = Q().setFromAxisAngle(
        axis,
        sign * (angle - (sign > 0 ? 0.149 : 0.079) * away) * lean,
      );
      f.spine.premultiply(yaw(near * yawIn * (sign > 0 ? 1 : -1) * turnIn)).premultiply(body);
      if (sofa) {
        // One inner elbow slightly behind the waist, the other a little forward.
        const arm = f.arms[idx ? 0 : 1];
        const fold = turn(V(idx ? 0.65 : -0.42, -1.02, idx ? 0.22 : -0.81), f.q);
        arm.pole.lerp(fold, lean);
      }
      if (desk && !f.lapRest) {
        if (idx) {
          // The near row is reachable while turning. Bring the outside hand
          // in as well; otherwise it hangs a few centimetres behind the keys.
          for (const [i, hand] of f.arms.entries()) {
            hand.p.x += (i ? 0.013 : sign > 0 ? -0.08 : -0.059) * lean;
            hand.p.z += 0.037 * lean;
            hand.dir.lerp(turn(V(i ? -0.42 : -0.31, -0.34, 1).normalize(), f.q), lean).normalize();
          }
        } else for (const hand of f.arms) hand.p.x += 0.049 * lean;
      }
      if (!hug) {
        const slide = live && sofa ? Math.max(0,gap-.325)*(sign>0?.77:.23) : sofa
          ? sign > 0
            ? 0.181
            : 0.112
          : desk
            ? sign > 0
              ? 0.129
              : 0.082
            : book
              ? 0.053
              : 0.008;
        shift(idx, f, toward.clone().multiplyScalar(sign * slide * lean));
      }
      f.patCuff = lean;
    };
    bend(j, g, 1);
    bend(k, r, -1);
    const aim = facing - near * (side ? 0.958 : 0.751);
    const qr = yaw(aim).multiply(rot(-0.077, 0, near * 0.066));
    const qg = qr.clone().multiply(rot(-0.32, PI + near * 0.79, 0));
    g.head = slerp(g.head, qg, turnIn);
    r.head = slerp(r.head, qr, turnIn);
    g.eye = mix(g.eye || 0, near * 0.14, lean);
    g.sleep = mix(g.sleep || 0, 0.97, ease(0.56, 0.92, u) * (1 - 0.87 * away));
    r.sleep = mix(r.sleep || 0, 0.94, ease(0.8, 1, u) * (1 - 0.89 * away));
    g.smile = mix(g.smile || 0, 0.55 - 0.46 * contact, lean);
    r.smile = mix(r.smile || 0, 0.63 + 0.25 * contact, lean);
    g.voice = (g.voice || 0) * (1 - lean);
    r.patEar = { side: near === 1 ? "L" : "R", bend: 0.39 * turnIn };
    return { j, k, near, g, r, hug, lean, away, shift, turnIn, weight: u };
  }
  function placeCheek(a, t) {
    const { j, k, near, g, r, away, shift, weight } = a;
    const receiver = rigs[k].pos("Head"),
      giver = rigs[j].pos("Head");
    // Snow's closed mouth and cheek measured on the deformed face mesh.
    const mouth = V(0, 0.00218, 0.06103),
      cheek = V(near * 0.034, 0.006, 0.04775);
    const outward = V(near * 0.66, 0, 0.75).normalize();
    const distance = 0.00125 + 0.039 * away;
    const offset = turn(cheek.clone().addScaledVector(outward, distance), r.head).sub(
      turn(mouth, g.head),
    );
    const diff = offset.sub(giver.clone().sub(receiver));
    const settle = ease(0.56, 0.985, weight);
    diff.multiplyScalar(settle);
    if (a.hug) {
      // Keep the embracing arms, hips and supporting feet where they are.
      // Absorb the lateral correction with the spine before the final fit.
      const axis = Y.clone().cross(diff),
        angle = axis.length() / 0.193;
      if (angle > 0.0001) {
        axis.normalize();
        g.spine.premultiply(Q().setFromAxisAngle(axis, 0.52 * angle));
        r.spine.premultiply(Q().setFromAxisAngle(axis, -0.48 * angle));
        rigs[j].draw(g, t, true);
        rigs[k].draw(r, t, true);
        diff.sub(rigs[j].pos("Head").sub(giver)).add(rigs[k].pos("Head").sub(receiver));
      }
    }
    shift(j, g, diff.clone().multiplyScalar(0.58));
    shift(k, r, diff.clone().multiplyScalar(-0.42));
    rigs[j].draw(g, t, true);
    rigs[k].draw(r, t, true);
    const lip = turn(mouth, g.head).add(rigs[j].pos("Head"));
    const mark = turn(cheek, r.head).add(rigs[k].pos("Head"));
    return { j, k, near, lip, mark, distance, away, diff };
  }
  return { softenPat, cheekPose, placeCheek, hairRest, strokeSnow };
}
