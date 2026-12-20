import { V, PI, around, pitch, yaw, bank, ease, norm, pulse, slerp } from "./math.mjs";
import { reach, bend } from "./service.mjs";
import { onStool } from "./stool.mjs";
import { sinkX } from "../scene/stool.mjs";
import { washTimes as times } from "../scene/dish-layout.mjs";
import { rests } from "./meal-set.mjs";
import { perches, racks, pad } from "./drainer.mjs";

const side = (i) => (i ? -1 : 1);
const arch = (a, b, k, h) => norm(a, b, k).add(V(0, h * Math.sin(PI * k), 0));
const carried = (g, i) => around(g.hip, g.q, side(i) * 0.106, 0.124, 0.145);
const grip = (g, i, p, w, dx = 0.039, dy = -0.007, dz = -0.013) => {
  if (w > 0) reach(g, i, around(p, g.q, side(i) * dx, dy, dz), w, 0.57);
};
function collect(c, i, g, bowl, dock) {
  const t = c.t;
  const pos = bowl.position;
  if (c.phase === "take" && c.slot === i) {
    const k = ease(times.pick, 1.39, t);
    pos.copy(arch(rests[dock], carried(g, i), k, 0.04));
    bowl.quaternion.copy(yaw(-PI / 2)).slerp(g.q, k);
    grip(g, i, pos, ease(0.05, times.pick, t));
  } else if (c.phase === "dock") {
    const u = t - i * 0.09,
      k = ease(0.21, times.dock, u);
    pos.copy(arch(carried(g, i), perches[i], k, 0.041));
    bowl.quaternion.copy(g.q).slerp(yaw(PI), k);
    grip(g, i, pos, 1 - ease(times.dock, 2.05, u), 0.039 - 0.081 * k, -0.007 - 0.013 * k);
  } else {
    pos.copy(carried(g, i));
    bowl.quaternion.copy(g.q);
    grip(g, i, pos, 1);
  }
}
function washing(set, c, g, item) {
  const { slot: i, phase: p, t } = c,
    d = side(i);
  const { brush, soap, flow } = set;
  const { bowl } = item,
    pos = bowl.position;
  const scrub = p === "scrub",
    rinse = p === "rinse",
    rack = p === "rack";
  // Lift off the side rest before crossing the lip. Shift support from
  // the outer hand to the body, keeping the second hand free for the pad.
  const k = scrub ? ease(0.47, 1.56, t) : 1;
  const l = rack ? ease(0.11, times.place, t) : 0;
  const circle = scrub ? pulse(1.62, 1.96, 3.38, 3.71, t) : 0;
  const phase = 9.34 * t;
  const jet = rinse ? pulse(0, 0.5, 2.34, 2.78, t) : 0;
  const place = V(
    sinkX - d * 0.033 * (1 - jet),
    0.938 + 0.01 * jet + 0.004 * circle * Math.sin(phase),
    -6.286 - 0.035 * jet,
  );
  const leanIn = scrub ? pulse(0, 0.43, 0.48, 1.49, t) : 0;
  const fade = scrub ? ease(0, 0.43, t) : rack ? 1 - ease(1.25, 1.86, t) : 1;
  bend(g, (1 - leanIn) * fade, 0.065);
  g.hip.z += 0.059 * leanIn;
  g.hip.y -= 0.079 * leanIn;
  g.hip.x -= d * (0.049 * leanIn + 0.032 * jet + 0.024 * l * fade);
  const watch = (snug) =>
    g.q
      .clone()
      .multiply(yaw(0.18 * d * snug))
      .multiply(pitch(0.53));
  g.head = slerp(g.head, watch(leanIn - l), fade);
  pos.copy(arch(perches[i], place, k, 0.076)).lerp(racks[i], l);
  pos.y += 0.066 * Math.sin(PI * l);
  const tilt = rinse
    ? 0.15 * jet * Math.sin(6 * t) + 1.12 * pulse(2.1, 2.55, 2.74, times.drain, t)
    : 0;
  bowl.quaternion
    .copy(yaw(PI))
    .multiply(bank(d * (tilt + 0.09 * circle * Math.sin(phase) + 0.4 * l)))
    .multiply(pitch(0.26 * l));
  const hold = scrub ? ease(0.04, 0.47, t) : rack ? 1 - ease(times.place, 1.8, t) : 1;
  grip(g, i, pos, hold, -0.042 + 0.085 * k, 0.022 - 0.027 * k, -0.019 + 0.04 * leanIn);
  const rub = scrub ? pulse(0.98, 1.72, 3.48, 3.94, t) : 0;
  if (scrub) {
    const pat = pos
      .clone()
      .add(
        V(
          d * 0.016 * Math.cos(phase),
          0.016 + 0.006 * Math.sin(phase * 2),
          0.021 * Math.sin(phase),
        ),
      );
    brush.position.copy(arch(pad, pat, rub, 0.047));
    brush.rotation.y = 0.36 * Math.sin(phase) * circle;
    const grasp = pulse(0.41, 0.98, 3.94, times.scrub, t);
    reach(g, 1 - i, brush.position.clone().add(V(d * 0.014, 0.016, 0.011)), grasp, 0.44);
  }
  const suds = scrub ? ease(1.72, 2.49, t) : rinse ? 1 - ease(0.53, 2.28, t) : 0;
  soap.visible = suds > 0;
  soap.scale.setScalar(suds);
  soap.position.copy(pos);
  soap.quaternion.copy(bowl.quaternion);
  if (c.flow) flow(pos.clone().add(V(0, 0.014, 0)), t);
}
// Each spoon travels with its own bowl. Rotate it under the stream and
// let it drain against the rim; never duplicate or reset a served piece.
function spoon(item, i) {
  const {
      bowl,
      utensil: { g },
    } = item,
    d = side(i);
  g.position.copy(around(bowl.position, bowl.quaternion, -0.015 * d, -0.003, 0.004));
  g.quaternion
    .copy(bowl.quaternion)
    .multiply(yaw(0.7 * d))
    .multiply(pitch(0.46));
}
function wipeTray(tools, w, g) {
  const { slot: i, t } = w,
    d = side(i);
  const k = pulse(0.02, 0.62, 2.56, 3.25, t),
    u = ease(0.56, 2.53, t),
    phase = PI * 4 * u;
  const dab = rests[i].clone().add(V(0.033 * Math.sin(phase), -0.016, d * (0.072 * u - 0.036)));
  const folded = around(g.hip, g.q, 0.08 * d, 0.02, 0.062);
  const m = tools.cloth;
  bend(g, k, 0.048);
  g.hip.y -= 0.026 * k;
  m.visible = true;
  m.position.copy(arch(folded, dab, k, 0.072));
  m.quaternion.copy(g.q).multiply(pitch(-1.2 * (1 - k)));
  m.scale.setScalar(pulse(0, 0.21, 3, 3.26, t));
  reach(g, i, m.position.clone().add(V(-0.008, 0.018, 0)), pulse(0, 0.32, 2.99, 3.26, t), 0.21);
}
export function cleanupPose(set, v, poses, returning) {
  const tools = set.wash,
    c = v?.cleanup;
  tools.setDrawer(returning ? 1 : (c?.drawer ?? 0));
  tools.flow(null);
  tools.soap.visible = tools.cloth.visible = false;
  tools.brush.position.copy(pad);
  tools.brush.rotation.set(0, 0, 0);
  for (const [i, g] of tools.crumbs.entries()) {
    const w = c?.wipe;
    g.position.copy(rests[v?.bowls[i].dock ?? i]);
    g.visible = !v?.bowls[i].cleared && !!(v?.bowls[i].at === "tray" || (c && !c.wiped[i]));
    g.scale.setScalar(w?.phase === "wipe" && w.slot === i ? 1 - ease(0.67, times.wipe, w.t) : 1);
  }
  if (!c) return;
  const g = poses[c.maker],
    p = c.phase,
    t = c.t;
  if (c.stool.u) onStool(g, c.stool, sinkX);
  if (p === "take") {
    const k = pulse(0, 0.48, 0.82, 1.45, t);
    bend(g, k, 0.045);
    g.hip.y -= 0.029 * k;
  }
  if (p === "dock") bend(g, pulse(0.04, 0.76, 1.72, 2.15, t), 0.034);
  if (p === "deploy" || p === "stow") {
    bend(g, pulse(0, 0.26, 0.64, 1.08, t), 0.023);
  }
  for (const [i, item] of set.dishes.entries()) {
    if(c.slots&&!c.slots.includes(i))continue;
    const b = v.bowls[i],
      bowl = item.bowl;
    if (c.slot === i && ["scrub", "rinse", "rack"].includes(p)) washing(tools, c, g, item);
    else if (p === "dock" || b.at === "carried" || (p === "take" && c.slot === i))
      collect(c, i, g, bowl, b.dock ?? i);
    else if (b.at === "rest") {
      bowl.position.copy(perches[i]);
      bowl.quaternion.copy(yaw(PI));
    } else if (b.at === "rack") {
      bowl.position.copy(racks[i]);
      bowl.quaternion
        .copy(yaw(PI))
        .multiply(bank(0.4 * side(i)))
        .multiply(pitch(0.26));
    }
    spoon(item, i);
  }
  if (c.wipe?.phase === "wipe") wipeTray(tools, c.wipe, poses[c.wipe.maker]);
}
