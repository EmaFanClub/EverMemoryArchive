import { arm, blend, ease, mix, pitch, pulse, rot, slerp, V, yaw, PI } from "./math.mjs";

// Bed coordinates: x across the mattress, y up, -z toward the pillows.
// The inside arm stays supported on the sheet. Only the upper arm reaches
// out of the covers; its partner can keep the embrace during a hair stroke.
const toward = (j) => (j ? 1 : -1);
const roll = (side, angle) => pitch(-1.49).multiply(yaw(side * angle));
export function nest(s, poses) {
  const a = s.daily;
  const clocks = s.night?.slots ?? [a, a];
  if (!clocks.some((c) => c?.id === "sleep" && c.k > 0.68)) return;
  const h = a?.embrace,
    pat = s.touches?.pat,
    peck = s.touches?.kiss;
  const hug = ease(0, 1, h?.wrap || 0);
  const squeeze = hug * pulse(0.27, 0.86, 1.44, 2.82, (h?.clock || 0) % 3.27);
  const reach = ease(0.025, 0.88, pat?.weight || 0);
  const kiss = ease(0.01, 0.87, peck?.weight || 0);
  const hand = ease(0.23, 0.99, pat?.weight || 0);
  const closeness = 1 - (1 - hug) * (1 - reach) * (1 - kiss);
  const rub = reach * (pat?.nuzzle || 0);
  const stroke = (1 - Math.cos((pat?.time || 0) * 3.68)) * 0.5;
  for (const [j, f] of poses.entries()) {
    const c = clocks[j];
    if (c?.id !== "sleep" || c.k <= 0.68) continue;
    const settled = ease(0.69, 1, c.k) * (1 - (c.glance?.rise || 0));
    const side = toward(j),
      giving = pat?.giver === j;
    const respond = giving ? 0 : rub;
    const lean = (giving ? 0.124 : 0.068) * reach;
    const press = 0.036 * closeness + 0.005 * squeeze;
    const dx = side * press,
      dy = (giving ? 0.008 : 0.002) * reach + 0.002 * squeeze + 0.007 * respond;
    const shift = V(dx, dy, -side * 0.007 * closeness);
    f.hip.add(shift);
    for (const ft of f.feet) ft.p.x += dx * 0.34;
    for (const part of f.arms) part.p.add(shift);
    // Roll from the shoulder rather than sliding both heads as a single unit.
    const tilt = 0.926 + 0.254 * hug + 0.16 * reach + 0.09 * kiss;
    f.q = slerp(f.q, roll(side, 0.86 + 0.15 * closeness), settled);
    f.spine = slerp(
      f.spine,
      yaw(-side * (0.036 + Math.max(0.074 * hug, lean, 0.113 * kiss))).multiply(roll(side, tilt)),
      settled,
    );
    f.head = slerp(
      f.head,
      roll(side, 1.06 + 0.21 * hug - 0.185 * respond + 0.046 * reach).multiply(
        rot(0.05 * respond, 0, side * 0.048 * respond),
      ),
      settled,
    );
    f.smile += 0.13 * hug + 0.28 * respond;
    const lower = 1 - j,
      low = side;
    // Stagger the lower hands along the mattress; do not thread them
    // through each other or through the other sleeper's elbow.
    const palm = V(
      f.hip.x + side * (0.082 - 0.03 * closeness),
      0.561 + 0.015 * j,
      f.hip.z - (j ? 0.073 : 0.137),
    );
    const floorArm = arm(
      yaw(0),
      low,
      palm,
      side * 0.47,
      0.09,
      0.76,
      V(side * 0.33, -0.46, 0.71),
      V(0, 1, 0),
      0.5,
    );
    f.arms[lower] = blend(f.arms[lower], floorArm, settled);
    f.patCuff = closeness;
    // A small moving ridge travels with the emerging arm; the cuff pulls
    // towards the feet before settling back around the shoulder.
    const lead = giving ? hand : respond * 0.28;
    f.cover = {
      gather: 0.032 + 0.084 * (c.glance?.rise || 0) + 0.01 * hug + 0.013 * squeeze + 0.018 * lead + 0.006 * kiss,
      lift: 0.005 * hug + 0.009 * squeeze + (0.012 + 0.01 * stroke) * lead + 0.005 * respond,
      fold: side * (0.032 * hug + 0.043 * lead + 0.014 * kiss),
    };
  }
  if (a?.id === "sleep") return { pat, hand, stroke, hug, squeeze, poses };
}

// Reuse Snow's measured cheek landmarks and the common hold/resume clock.
// Do not pull feet off the mattress when fitting the last few millimetres.
export function bedCheek(h, poses, away) {
  const j = h.giver,
    k = 1 - j,
    g = poses[j],
    r = poses[k];
  const near = toward(k),
    turnIn = ease(0.02, 0.85, h.weight);
  const touch = turnIn * (1 - away);
  g.head = slerp(g.head, roll(-near, 1.7), turnIn);
  r.head = slerp(r.head, roll(near, 0.7), turnIn);
  r.smile += 0.34 * touch;
  g.smile = mix(g.smile, 0.045, touch);
  g.cover.gather += 0.014 * touch;
  r.cover.lift += 0.012 * touch;
  const shift = (_, f, off) => {
    f.hip.add(off);
    for (const part of f.arms) part.p.add(off);
  };
  return { j, k, g, r, near, away, turnIn, weight: h.weight, shift };
}

export function bedArms(bed, rigs, t) {
  const { pat, hand, stroke, hug, squeeze, poses } = bed;
  let contact;
  for (const [j, f] of poses.entries()) {
    if (!hug && (!hand || pat?.giver !== j)) continue;
    const side = toward(j),
      k = 1 - j,
      upper = j;
    const other = rigs[k].pos("Chest");
    const shoulder = rigs[j].pos(j ? "UpperArmR" : "UpperArmL");
    const top = -side;
    // Keep two distinct lanes across the upper back. Reach over, then drop
    // the palm, with the answering hand following the first by a short beat.
    const fold = ease(j ? 0.05 : 0.18, 1, hug);
    const sink = 0.008 * squeeze;
    const aim = V(other.x + side * 0.017, other.y + 0.076 - sink, other.z - (j ? 0.084 : 0.025));
    aim.y += 0.061 * Math.sin(PI * fold);
    const wrap = arm(
      yaw(0),
      top,
      aim,
      side,
      -0.32,
      j ? -0.1 : 0.25,
      V(-side * 0.28, j ? 0.73 : 0.53, j ? 0.65 : 1.05),
      V(0, 1, 0.06),
      0.47,
    );
    f.arms[upper] = blend(f.arms[upper], wrap, fold);
    if (pat?.giver === j && hand > 0) {
      const centre = rigs[k].pos("Head");
      // Sweep along the crown so the bent elbow does not pass between faces.
      const point = centre
        .clone()
        .add(V(-side * (0.031 - 0.009 * stroke), 0.079 + 0.011 * stroke, -0.096 + 0.031 * stroke));
      const target = arm(
        yaw(0),
        top,
        point,
        side * 0.91,
        -0.07,
        -0.052,
        V(-side * 0.73, 1.22, -1.65),
        V(-side * 0.19, 1, -0.18),
        0.42,
      );
      const part = blend(f.arms[upper], target, hand);
      part.p.y += 0.073 * Math.sin(PI * hand);
      f.arms[upper] = part;
      contact = {
        j,
        k,
        centre,
        point,
        hand,
        shoulder,
        dir: target.dir,
        sign: top,
        reach: point.clone().addScaledVector(target.dir, -0.033).distanceTo(shoulder),
      };
    }
    rigs[j].draw(f, t);
  }
  return contact;
}
