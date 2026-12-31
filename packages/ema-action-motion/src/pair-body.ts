import type { PairAction } from "./pair-scores.js";

/** Right, up, forward. Metres in the actor's starting frame, not global Unity axes. */
export type PairPoint = readonly [number, number, number];
type V = PairPoint;
export type PairArm = { base: V; joint: V; tip: V; error: number; open: number; palmUp: number };
export type PairSpace = {
  actorEye: number;
  partnerEye: number;
  /** Measured landmarks override the rehearsal blocking. Never drive the partner. */
  partner?: V;
  palm?: V;
  back?: readonly [V, V];
  forehead?: V;
  cheek?: V;
  shelf?: V;
  lamp?: V;
  seat?: V;
};
export type PairBeat = {
  /** Absolute progress in the entrance. */
  reach: number;
  /** Exit blend independent of entrance, so seated and carried props don't rewind. */
  release?: number;
  /** Applied by the host, not inferred from reaching a target. */
  applied?: boolean;
  /** Temporary displacement of the feet; retain achieved displacement on release. */
  travel?: number;
  /** Motion styling only, cannot change reach or authority. */
  softness?: number;
  receiving?: boolean;
};
export type PairPose = ReturnType<typeof solvePairPose>;
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
function ease(t: number, start = 0, end = 1) {
  const u = clamp((t - start) / (end - start));
  return u * u * (3 - 2 * u);
}
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V, n: number): V => [a[0] * n, a[1] * n, a[2] * n];
const sub = (a: V, b: V) => add(a, scale(b, -1));
const len = (a: V) => Math.hypot(...a);
const lerp = (a: V, b: V, n: number) => add(a, scale(sub(b, a), n));
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: V) => scale(v, 1 / Math.max(1e-9, len(v)));
const zero: V = [0, 0, 0];

/** Two rigid, equal-length links. Return the residual, never stretch a bone to fake contact. */
function limb(base: V, target: V, pole: V, bone: number, open = 0, palmUp = 0): PairArm {
  const offset = sub(target, base);
  const axis = len(offset) < 1e-7 ? ([0, -1, 0] as const) : unit(offset);
  const tip = add(base, scale(axis, clamp(len(offset), 0.005 * bone, 1.998 * bone)));
  let perpendicular = sub(pole, scale(axis, dot(axis, pole)));
  if (len(perpendicular) < 1e-6) {
    const ref: V = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    perpendicular = sub(ref, scale(axis, dot(axis, ref)));
  }
  const bend = Math.sqrt(Math.max(0, bone ** 2 - (len(sub(tip, base)) / 2) ** 2));
  return {
    base,
    joint: add(lerp(base, tip, 0.5), scale(unit(perpendicular), bend)),
    tip,
    error: len(sub(target, tip)),
    open,
    palmUp,
  };
}

export function pairLandmarks(id: PairAction, rig: PairSpace) {
  const h = rig.actorEye,
    p = rig.partnerEye;
  if (![h, p].every((n) => Number.isFinite(n) && n > 0)) throw new RangeError("eye height");
  const rel = (x: number, y: number, z: number): V => scale([x, y, z], h);
  const near = id === "P20" || id === "P24" || id === "P28";
  const origin =
    rig.partner ??
    (id === "P17"
      ? rel(0.285, 0, 0.005)
      : id === "P31"
        ? rel(0.37, 0, -0.16)
        : rel(
            0,
            0,
            near ? 0.31 : id === "P03" ? 1.18 : id === "P09" || id === "W07" ? 0.44 : 0.74,
          ));
  const snow = (x: number, y: number, z: number) => add(origin, scale([x, y, z], p));
  const back = rig.back ?? ([snow(-0.11, 0.74, 0.086), snow(0.11, 0.74, 0.086)] as const);
  const marks = {
    origin,
    eyes: snow(0, 1, -0.083),
    palm: rig.palm ?? snow(0.2, 0.72, -0.3),
    back,
    cheek: rig.cheek ?? snow(-0.156, 0.956, 0),
    forehead: rig.forehead ?? snow(0, 1.07, -0.12),
    seat: rig.seat ?? rel(0, 0.308, -0.175),
    shelf: rig.shelf ?? rel(0.225, 0.807, 0.233),
    lamp: rig.lamp ?? rel(0.288, 0.828, 0.233),
  };
  for (const v of [
    origin,
    ...back,
    marks.eyes,
    marks.palm,
    marks.cheek,
    marks.forehead,
    marks.seat,
    marks.lamp,
    marks.shelf,
  ]) {
    if (v.length !== 3 || !v.every(Number.isFinite)) throw new RangeError("anchor");
  }
  return marks;
}

/** Sample one actor, never a pose for the other person. No IO, all random-access. */
export function solvePairPose(id: PairAction, rig: PairSpace, beat: PairBeat) {
  const h = rig.actorEye;
  const marks = pairLandmarks(id, rig);
  const rel = (x: number, y: number, z: number): V => scale([x, y, z], h);
  const t = clamp(beat.reach),
    out = ease(beat.release ?? 0),
    soft = clamp(beat.softness ?? 0.5);
  const a = ease(t) * (1 - out),
    eyes = ease(t, 0, 0.42) * (1 - out);
  const sit = id === "P31",
    hug = id === "P20" || id === "P24",
    kiss = id === "P28",
    lean = id === "P17";
  const book = id === "W02" || id === "W03" || id === "W04";
  const walk = id === "P03" || id === "P05";
  const stride = clamp(beat.travel ?? t);
  const progress = ease(stride);
  const goal: V =
    id === "P03"
      ? [0, 0, clamp(marks.origin[2] - 0.6 * h, 0, 0.6 * h)]
      : id === "P05"
        ? rel(-0.33, 0, -0.035)
        : zero;
  const foot = (side: number): V => {
    const normal = rel(side * 0.092, 0.045, 0);
    if (!walk) return normal;
    const step = stride * 4;
    const first = side < 0 ? 0 : 1;
    let along = 0,
      lift = 0;
    for (let i = first; i < 4; i += 2) {
      const part = ease(step, i, i + 1);
      along += (part * (Math.min(i + 1, 3) - Math.max(0, i - 1))) / 3;
      lift += 0.048 * Math.sin(part * Math.PI);
    }
    // On an interrupted step put the free foot down; do not coast forward
    // or rewind the planted foot to the start of the walk.
    return add(add(normal, scale(goal, along)), rel(0, lift * (1 - out), 0));
  };
  const gait = walk ? Math.sin(stride * 4 * Math.PI) * (1 - out) : 0;
  const crouch = ease(t, 0.02, id === "P24" ? 0.63 : 0.87) * (1 - out);
  const depth = hug
    ? clamp(0.85 - marks.back[0][1] / h, 0.08, id === "P24" ? 0.335 : 0.211)
    : kiss
      ? clamp(0.878 - marks.forehead[1] / h, 0.02, 0.35)
      : lean
        ? clamp(0.78 - marks.cheek[1] / h, 0.01, 0.32)
        : id === "P09" || id === "W07"
          ? clamp(0.605 - marks.palm[1] / h, 0, 0.26)
          : 0;
  const pelvis = add(
    scale(goal, progress),
    sit
      ? lerp(rel(0, 0.53, 0), marks.seat, a)
      : rel(
          (lean ? 0.068 * crouch : 0) + 0.018 * gait,
          0.53 - depth * crouch - 0.022 * Math.abs(gait),
          -0.112 * crouch * (hug || kiss ? 1 : lean ? 0.14 : depth > 0 ? 0.45 : 0),
        ),
  );
  const yaw =
    id === "P01"
      ? -1.07 * (1 - ease(t, 0.15, 1))
      : id === "P05"
        ? 0.48 * a
        : id === "W04"
          ? 0.42 * a
          : 0;
  const headYaw = id === "P01" ? -1.07 * (1 - ease(t, 0, 0.57)) : yaw * 0.44;
  const lateral = rel(Math.cos(yaw), 0, -Math.sin(yaw));
  const tilt = kiss
    ? 0.57 * crouch
    : hug
      ? (id === "P20" ? 0.523 : 0.39) * crouch
      : lean
        ? 0.08 * crouch
        : sit
          ? 0.18 * Math.sin(a * Math.PI)
          : 0.045 * a;
  const spine = (length: number) => rel(0, length * Math.cos(tilt), length * Math.sin(tilt));
  const chest = add(pelvis, spine(0.259));
  const eyeBase = add(add(chest, spine(0.211)), rel(lean ? 0.033 * a : hug ? -0.074 * a : 0, 0, 0));
  const faceOffset = rel(0, -0.056, 0.106);
  const aim = kiss
    ? lerp(eyeBase, sub(marks.forehead, faceOffset), ease(t, 0.44, 1) * (1 - out))
    : eyeBase;
  const neck = sub(aim, chest);
  const eye = add(chest, scale(len(neck) > 1e-6 ? unit(neck) : [0, 1, 0], 0.211 * h));
  const lips = add(eye, faceOffset);
  const pageBase = rel(-0.037, 0.64, 0.235);
  const finish = ease(t, 0.45, 1);
  const applied = beat.applied === true;
  const placement = finish * (applied ? 1 : 1 - out);
  const bookPos = id === "W04" ? lerp(pageBase, marks.shelf, placement) : pageBase;
  const gazeGoal = book
    ? bookPos
    : id === "W13"
      ? marks.lamp
      : id === "W07"
        ? marks.palm
        : kiss
          ? marks.forehead
          : marks.eyes;
  const look = lerp(add(eye, rel(Math.sin(headYaw), -0.08, Math.cos(headYaw))), gazeGoal, eyes);
  const headPitch = Math.atan2(look[1] - eye[1], Math.hypot(look[0] - eye[0], look[2] - eye[2]));
  const reach = ease(t, 0.07, 0.96) * (1 - out);
  const finishLift = Math.sin(finish * Math.PI) * (1 - out);
  const arc = 0.05 * Math.sin(a * Math.PI) * (1 - soft * 0.65);
  function arm(side: number) {
    const right = side > 0;
    const base = add(chest, scale(lateral, side * 0.131));
    const rest = add(base, rel(side * 0.035, -0.396, 0.028 - side * gait * 0.096));
    const raised = add(base, rel(side * 0.225, -0.047, 0.286));
    const ear = add(eye, rel(side * 0.126, -0.027, -0.012));
    let tip = rest,
      open = 0,
      palm = 0;
    if (id === "P07" && right) {
      tip = add(lerp(rest, add(base, rel(0.074, -0.116, 0.348)), reach), rel(0, arc, 0));
      palm = ease(t, 0.4, 0.92) * (1 - out);
      open = reach;
    } else if (id === "P19") {
      tip = lerp(rest, raised, reach);
      open = reach;
    } else if (hug) {
      // Move around the partner first; uncurl before returning to rest.
      const stage =
        ease(t, id === "P24" ? 0.21 : 0.06, 0.65) * (1 - ease(beat.release ?? 0, 0.29, 1));
      const close = ease(t, 0.58, 1) * (1 - ease(beat.release ?? 0, 0, 0.57));
      tip = lerp(lerp(rest, raised, stage), marks.back[right ? 1 : 0], close);
      open = stage * (1 - (beat.receiving ? 0.3 : 0.6) * close);
    } else if (id === "P09" && right) {
      tip = add(lerp(rest, marks.palm, reach), rel(0, arc, 0));
      open = reach * (1 - 0.54 * ease(t, 0.85, 1));
      palm = reach;
    } else if (id === "P25" && right) {
      const touch = add(lips, rel(0.014, 0, 0.01));
      tip = lerp(
        lerp(rest, touch, ease(t, 0, 0.44)),
        add(base, rel(0.052, 0.082, 0.367)),
        ease(t, 0.53, 1),
      );
      tip = lerp(tip, rest, out);
      palm = reach;
      open = finish * (1 - out);
      const raise = ease(t, 0, 0.44) * (1 - out);
      tip = add(
        tip,
        rel(0.064 * Math.sin(raise * Math.PI), 0, 0.161 * Math.sin(raise * Math.PI) * (1 - finish)),
      );
    } else if (sit || lean || kiss) {
      const lap = add(pelvis, rel(side * 0.145, 0.03, 0.158));
      tip = lerp(rest, lap, a);
    } else if (book) {
      const support = add(bookPos, rel(-0.09, -0.028, 0));
      const page = add(bookPos, rel(0.097 - 0.191 * placement, 0.018 + 0.082 * finishLift, 0.018));
      const marker = add(bookPos, rel(0.026, 0.14 - 0.12 * placement, 0.042));
      const cover = add(bookPos, rel(0.09, 0.018 - 0.015 * placement, 0));
      const active = id === "W02" ? page : id === "W03" ? marker : cover;
      tip = right
        ? lerp(rest, active, ease(t, 0.02, 0.41) * (1 - out))
        : id === "W04"
          ? lerp(support, rest, applied ? out : 0)
          : support;
      palm = right ? 0 : 1;
    } else if (id === "W06" || (id === "W07" && right)) {
      const carry = id === "W06" ? add(chest, rel(side * 0.132, -0.036, 0.047)) : marks.palm;
      const path = add(
        lerp(ear, carry, finish),
        rel(side * 0.061 * finishLift, 0.045 * finishLift, 0),
      );
      const lift = ease(t, 0.02, 0.43) * (1 - out);
      const swing = Math.sin(lift * Math.PI) * (1 - finish);
      tip = add(lerp(rest, path, lift), rel(side * 0.112 * swing, 0, 0.196 * swing));
      open = reach * (0.4 + 0.58 * finish);
      palm = finish * (1 - out);
    } else if (id === "W13" && right) {
      tip = lerp(rest, marks.lamp, reach);
      open = 0.43 * reach;
    } else if (id === "P05" && right) {
      tip = lerp(rest, add(base, rel(0.232, -0.217, 0.139)), a);
      palm = a;
    }
    return limb(
      base,
      tip,
      [
        side * (hug ? 1.4 : id === "P25" || id === "W06" || id === "W07" ? 1.12 : 0.68),
        -0.72,
        lean && right ? -0.32 - 1.6 * a : -0.32,
      ],
      0.215 * h,
      open,
      palm,
    );
  }
  const leg = (s: number) =>
    limb(add(pelvis, rel(0.083 * s, 0, 0)), foot(s), [0.27 * s, 0, 1], 0.26 * h);
  const left = arm(-1),
    right = arm(1);
  const earAt = (s: number, l: PairArm) => {
    const start = add(eye, rel(s * 0.126, -0.027, -0.012));
    const end = id === "W06" ? add(chest, rel(s * 0.132, -0.036, 0.047)) : marks.palm;
    if (id === "W07" && s < 0) return start;
    const carried = lerp(start, l.tip, ease(t, 0.39, 0.46));
    return lerp(carried, applied ? end : start, out);
  };
  return {
    pelvis,
    chest,
    eye,
    lips,
    look,
    headYaw,
    headPitch,
    tilt,
    yaw,
    left,
    right,
    leftLeg: leg(-1),
    rightLeg: leg(1),
    book: book
      ? {
          position: bookPos,
          turn: id === "W02" ? placement : 0,
          bookmark: id === "W03" ? placement : 0,
          closed: id === "W04" ? ease(t, 0.16, 0.46) * (applied ? 1 : 1 - out) : 0,
        }
      : null,
    phones: id === "W06" || id === "W07" ? ([earAt(-1, left), earAt(1, right)] as const) : null,
    switchDepth: id === "W13" ? ease(t, 0.87, 1) * (1 - out) : 0,
  };
}
