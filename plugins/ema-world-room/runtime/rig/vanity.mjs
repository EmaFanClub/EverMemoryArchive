import { vanity, timing as times } from "../scene/groom-plan.mjs";
import { footstool as f } from "../scene/stool.mjs";
import { PI, V, Q, around, bank, pitch, slerp, smooth, ease, pulse, arm, blend } from "./math.mjs";
import { makeVanity } from "./vanity-parts.mjs";
import { onStool } from "./stool.mjs";
import { reach } from "./service.mjs";

// Tip the stored brush away from the face. Keep the bristles clear of
// the cheek when the other hand reaches for the tap.
const dock = bank(0.72),
  resting = bank(1.12);
function reset({ cup, mug, brush, stand, towel, hook, liquid }) {
  cup.position.copy(mug);
  brush.position.copy(stand);
  towel.position.copy(hook);
  for (const o of [cup, brush, towel]) o.quaternion.identity();
  brush.quaternion.copy(dock);
  liquid.visible = false;
}
const local = (a, key) => a.time - times[key].start;
function movement(a) {
  const t = a.time,
    f = local(a, "fill"),
    b = local(a, "brush"),
    r = local(a, "rinse"),
    p = local(a, "put"),
    w = local(a, "face"),
    d = local(a, "dry"),
    h = local(a, "tidy");
  const hold = 1 - smooth(a.groom.release ?? 0);
  const pour = pulse(0.06, 0.78, 1.48, 2.21, f),
    brush = pulse(0, 0.72, 5.72, 6.36, b),
    sip = pulse(0.09, 0.85, 1.33, 2.08, r),
    bow = pulse(1.72, 2.4, 2.74, 3.33, r);
  const scoop = pulse(0, 0.55, 1.02, 1.63, w) + pulse(2.04, 2.58, 3.04, 3.7, w);
  const splash = pulse(1.06, 1.61, 1.82, 2.37, w) + pulse(3.09, 3.66, 4.06, 4.7, w);
  const dab = pulse(0.31, 1.2, 3.21, 3.85, d),
    clean = pulse(0, 0.67, 0.34 + times.dry.duration, times.dry.duration + 1.15, d);
  const lean = Math.max(
    pour,
    pulse(0.01, 0.63, 0.92, 1.58, t) * 0.74,
    pulse(0, 0.65, 0.94, 1.64, p) * 0.74,
    bow,
    pulse(-0.03, 0.51, 4.12, 4.79, w) * 0.41 + scoop * 0.59,
  );
  return {
    morning: a.groom.kind === "morning",
    t,
    f,
    b,
    r,
    w,
    d,
    h,
    hold,
    pour,
    brush,
    sip,
    bow,
    scoop,
    splash,
    dab,
    clean,
    lean,
  };
}
function posture(g, m) {
  const { hold, lean, brush, b, sip, bow, dab, t } = m;
  const tilt = 0.014 * Math.sin(t * 3) + 0.047 * brush * Math.sin(b * 2.7);
  g.hip.add(V(-0.062, -0.017, 0).multiplyScalar(lean * hold));
  g.spine = slerp(
    g.spine,
    g.q
      .clone()
      .multiply(pitch(0.05 + 0.437 * lean))
      .multiply(bank(tilt)),
    hold,
  );
  g.head = slerp(
    g.head,
    g.q
      .clone()
      .multiply(pitch(0.086 + 0.54 * lean - 0.188 * sip + 0.22 * bow + 0.023 * Math.sin(2.6 * t)))
      .multiply(bank(tilt * 1.6 + 0.08 * dab * Math.sin(4 * t))),
    hold,
  );
  // The last look into the mirror differs: awake after the cold splash,
  // or a long sleepy blink while putting the evening towel away.
  const sleepy = m.morning
    ? 0.39 * (1 - ease(0.15, 1.8, t))
    : 0.81 * pulse(-0.08, 0.32, 0.61, 1.17, m.h);
  g.sleep = Math.max(g.sleep || 0, hold * Math.max(m.splash, dab, 0.75 * bow, sleepy));
  g.voice = brush * hold * 0.88;
  g.low = lean * 0.63;
  g.smile = 0.19 + (m.morning ? 0.47 : 0.08) * ease(0, 1, m.h);
}
function hands(set, j, g, m, head) {
  const { cup, mug, brush, stand, towel, hook, liquid } = set.kits[j];
  const { t, f, b, r, w, d, hold, pour, brush: scrub, sip, scoop, splash, dab, clean } = m;
  const mouth = around(head, g.head, 0, 0.002, 0.066);
  const carry = pulse(0.64, 1.59, 0.04 + times.put.start, 0.98 + times.put.start, t) * hold;
  const grip = pulse(0, 0.64, 1.02 + times.put.start, 1.63 + times.put.start, t) * hold;
  const left = V(0.393, 1.028, -4.891).lerp(V(0.152, 0.949, -5), pour);
  left.y += 0.078 * Math.sin(PI * pour);
  left.lerp(V(0.47, 0.981, -4.875), scrub);
  cup.quaternion.copy(bank(0.92 * sip * hold));
  const rim = V(0.027, 0.032, 0).applyQuaternion(cup.quaternion);
  left.lerp(mouth.clone().sub(rim), sip);
  cup.position.copy(mug).lerp(left, carry);
  liquid.visible = f > 0.81 && r < 1.19 && hold > 0.32;
  liquid.position.y = -0.018 + 0.03 * ease(0.81, 1.45, f) - 0.02 * ease(0.44, 1.22, r);
  const leftWrist = arm(
    g.q,
    1,
    around(cup.position, cup.quaternion, 0.046, 0, 0.003),
    0.56 - 0.98 * carry,
    0.066,
    0.92,
    V(0.86, -0.68, -0.67),
    V(1, 0.18, 0.22),
    0.62,
  );
  g.arms[0] = blend(g.arms[0], leftWrist, grip);
  const stroke = V(0.067, 0.036 + 0.005 * Math.sin(12 * b), 0.061).normalize();
  const tip = mouth
    .clone()
    .add(V(-0.008, 0.0035 * Math.sin(7 * b), 0.017 * Math.sin(2.8 * b) + 0.009 * Math.sin(20 * b)));
  const orient = Q().setFromUnitVectors(V(0, 1, 0), stroke);
  const handle = tip.clone().sub(V(0.012, 0.085, 0).applyQuaternion(orient));
  const rest = V(0.361, 1.023, -5.141);
  brush.position.copy(stand).lerp(rest.lerp(handle, scrub), carry);
  brush.quaternion
    .copy(dock)
    .slerp(resting, carry)
    .slerp(orient, scrub * hold);
  const fingers = arm(
    g.q,
    -1,
    brush.position.clone(),
    -0.44 + 0.6 * carry,
    0.19,
    0.88,
    V(-0.86, -0.68, -0.67),
    V(-1, 0.18, 0.22),
    0.78,
  );
  g.arms[1] = blend(g.arms[1], fingers, grip);
  set.foam.visible = scrub * hold > 0.9;
  set.foam.position.copy(mouth).add(V(-0.004, -0.002, 0));
  // Hands leave the stream together before meeting the cheeks. Contact is
  // solved in head space on this frame, never from a previous render pose.
  const wash = pulse(-0.14, 0.43, 4.13, 4.81, w) * hold;
  const pad = around(head, g.head, 0, 0.02 + 0.014 * Math.sin(6 * d), 0.078);
  pad.z += 0.022 * Math.sin(3.48 * d);
  towel.position.copy(hook).lerp(V(0.406, 1.034, -5).lerp(pad, dab), clean * hold);
  towel.quaternion.identity().slerp(g.head.clone().multiply(g.q.clone().invert()), dab * hold);
  for (const i of [0, 1]) {
    const sign = i ? -1 : 1;
    const palm = V(0.353, 1.027, -5 + sign * 0.046)
      .lerp(V(0.196, 0.985, -5 + sign * 0.025), scoop)
      .lerp(around(head, g.head, sign * 0.046, 0.016 + 0.009 * Math.sin(13 * w), 0.067), splash);
    const scoopPose = arm(
      g.q,
      sign,
      palm,
      -sign * 0.42,
      0.23 + 0.46 * splash,
      1,
      V(sign * 0.84, -0.76, -0.48),
      V(0, 1, -0.12),
      0.27,
    );
    g.arms[i] = blend(g.arms[i], scoopPose, wash);
    const corner = around(towel.position, towel.quaternion, 0.012, 0, sign * 0.062);
    reach(
      g,
      i,
      corner,
      pulse(-0.31, 0, 0.45 + times.dry.duration, 1.23 + times.dry.duration, d) * hold,
      0.54,
    );
  }
}
export function createVanity(stage) {
  let set, active;
  function pose(s, poses) {
    active = null;
    const j = s.night?.slots.findIndex((a) => a?.groom && a.phase !== "waiting") ?? -1;
    set ??= makeVanity(stage);
    const a = j >= 0 ? s.night.slots[j] : null;
    const { stream, foam, kits, drops, stool } = set;
    for (const kit of kits) reset(kit);
    foam.visible = false;
    stream.visible = !!a?.groom.flow;
    const open = smooth(a?.k ?? 0);
    stool.visible = open > 0;
    stool.scale.z = open;
    stool.position.set(vanity.x - (f.back - f.approach) + (f.back - f.start) * open, 0, -vanity.z);
    for (const [i, o] of drops.entries()) {
      o.visible = stream.visible;
      if (o.visible) {
        const u = (s.now * 4.5 + i * 0.37) % 1;
        o.position.set(
          0.16 + 0.053 * u * Math.cos(i * 2.4),
          0.967 + 0.044 * Math.sin(PI * u),
          -5 + 0.047 * u * Math.sin(i * 2.4),
        );
      }
    }
    if (!a) return;
    const g = poses[j];
    onStool(g, a.groom.stool, 0, vanity);
    if (a.groom.stool.stage !== "stand" || !a.groom.step) return;
    const m = movement(a);
    posture(g, m);
    active = { j, m };
  }
  function afterDraw(rigs, poses, t) {
    if (!active) return;
    const { j, m } = active;
    hands(set, j, poses[j], m, rigs[j].pos("Head"));
    rigs[j].draw(poses[j], t);
  }
  return { pose, afterDraw };
}
