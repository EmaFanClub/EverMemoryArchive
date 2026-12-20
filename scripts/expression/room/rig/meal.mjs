import { cleanupPose } from "./cleanup.mjs";
import { drainer } from "./drainer.mjs";
import { sinkX } from "../scene/stool.mjs";
import { onStool, sockets } from "./stool.mjs";
import { V, PI, yaw, pitch, around, ease, pulse, slerp } from "./math.mjs";
import { reach, bend } from "./service.mjs";
import { cookPose } from "./cooking.mjs";
import { mealSet, marks, rests } from "./meal-set.mjs";

const sign = (i) => (i ? -1 : 1);
const hold = (g, i) => around(g.hip, g.q, sign(i) * 0.107, 0.135, 0.158);
function grip(g, i, bowl, k) {
  reach(g, i, around(bowl, g.q, sign(i) * 0.04, -0.009, -0.012), k, 0.53);
}
function park(bowl, i, q, g) {
  const u = q.park - i * 0.09,
    k = ease(0.48, 1.62, u);
  const pos = bowl.position;
  pos.lerp(sockets[i], k);
  pos.y += 0.092 * Math.sin(PI * k);
  const palm = around(pos, g.q, -sign(i) * 0.041, -0.003, -0.019 + 0.047 * ease(0.08, 0.86, k));
  palm.y += 0.026;
  reach(g, i, palm, pulse(0.03, 0.475, 1.62, 2.13, u), 0.55);
}
function transfer(bowl, i, b, v, poses) {
  const { maker, guest, phase: p, t } = v;
  const giver = poses[maker],
    receiver = poses[guest],
    guestBowl = b.owner === guest;
  const pos = bowl.position;
  if (guestBowl && p === "sit") {
    pos.copy(hold(receiver, i));
    bowl.quaternion.copy(receiver.q);
    grip(receiver, i, pos, 1);
    return;
  }
  const k = p === "lift" ? ease(0.76, 1.64, t) : 1;
  pos.copy(sockets[i]).lerp(hold(giver, i), k);
  pos.y += 0.039 * Math.sin(k * PI);
  bowl.quaternion.copy(giver.q);
  let inHand = p === "lift" ? ease(0, 0.75, t) : 1;
  if (p === "offer" && guestBowl) {
    const u = t - 0.8,
      give = ease(0, 1.13, u),
      take = ease(1.47, 2.64, u);
    const middle = giver.hip.clone().lerp(receiver.hip, 0.5);
    middle.y += 0.146;
    pos.lerp(middle, give).lerp(hold(receiver, i), take);
    pos.y += 0.018 * Math.sin(PI * take);
    bowl.quaternion.slerp(receiver.q, ease(0.54, 1.71, u));
    grip(receiver, i, pos, ease(0.68, 1.35, u));
    inHand = 1 - ease(1.44, 2.05, u);
  }
  if (p === "lift") {
    const palm = around(pos, giver.q, sign(i) * (-0.034 + 0.074 * k), -0.009, -0.017);
    reach(giver, i, palm, inHand, 0.53);
  } else grip(giver, i, pos, inHand);
}
const spoonGrip = (g, i, m, k) => {
  const grip = around(m.position, m.quaternion, 0, 0.014, -0.055);
  reach(g, 1 - i, grip, k, 0.69);
};
const restingHeight = (b) => -0.003 + 0.0057 * (b?.left ?? 0);
function eating(item, b, g, v, sips) {
  const {
    bowl,
    utensil: { g: m, scoop },
  } = item;
  const i = b.dock ?? b.slot,
    d = sign(i),
    u = b.bite ?? -1;
  const down = ease(0, 1.18, b.finish ?? 0),
    k = ease(0, 0.91, b.servingT ?? v.t) * (1 - down);
  const pos = bowl.position;
  pos
    .copy(hold(g, i))
    .lerp(around(g.hip, g.q, 0.048 * d, 0.123, 0.165), k)
    .lerp(rests[i], down);
  pos.y += 0.042 * Math.sin(PI * down);
  const pickup=b.pickup===undefined?1:ease(.28,1,b.pickup);
  if(pickup<1)pos.lerp(rests[i],1-pickup);
  bowl.quaternion.copy(g.q).slerp(yaw(-PI / 2), down);
  grip(g, i, pos, (b.pickup===undefined?1:ease(0,.36,b.pickup))*(1 - ease(1.15, 1.61, b.finish ?? 0)));
  const lip = pulse(0.86, 1.47, 1.81, 2.67, u);
  const chew = pulse(1.64, 1.89, 2.58, 2.92, u);
  const dip = pulse(0.2, 0.63, 0.79, 1.04, u);
  const look = k * (1 - lip) * (0.09 + 0.26 * ease(0, 0.64, u));
  const glance = (b.bite == null && b.eaten > 0 ? 0.31 : 0) * pulse(0, 0.22, 0.52, 0.82, b.wait);
  const tilt = 0.19 - 0.21 * lip + 0.09 * dip + 0.046 * chew * Math.sin(14 * u);
  g.head = slerp(
    g.head,
    g.q
      .clone()
      .multiply(yaw(d * (look - glance)))
      .multiply(pitch(tilt)),
    k,
  );
  g.smile = Math.max(g.smile || 0, k * (0.25 + 0.45 * chew));
  g.voice = Math.max(g.voice || 0, 0.85 * pulse(1.26, 1.5, 1.71, 1.89, u));
  m.position.copy(
    around(
      pos,
      bowl.quaternion,
      -d * (0.015 + 0.008 * Math.cos(u * 4)),
      restingHeight(b) - 0.008 * dip,
      0.004,
    ),
  );
  m.quaternion
    .copy(bowl.quaternion)
    .multiply(yaw(d * (0.84 + 0.32 * lip)))
    .multiply(pitch(0.34 + 0.43 * dip - 0.56 * lip + 0.12 * down));
  scoop.visible = u >= 0.78 && u < 1.64;
  const grasp = pulse(0, 0.27, 2.65, 2.94, u);
  spoonGrip(g, i, m, grasp);
  if (lip > 0) sips.push({ i, j: b.owner, m, lip });
}
function dishes(item, i, v, poses, now, sips) {
  const {
    bowl,
    food,
    tray,
    steam,
    residue,
    utensil: { g: m, scoop },
  } = item;
  const b = v?.bowls[i],
    dock = b?.dock ?? i,
    p = v?.phase,
    t = v?.t ?? 0;
  if (b?.cleared) {
    tray.visible = bowl.visible = m.visible = scoop.visible = false;
    steam(0, now, 0.024);
    return;
  }
  bowl.visible = m.visible = true;
  tray.position.copy(rests[dock]);
  tray.visible = p === "done" || p === "eat" || p === "sit" || p === "offer";
  tray.scale.y = p === "offer" ? ease(0.06, 0.81, t) : 1;
  const carried = ["lift", "carry", "offer", "sit"].includes(p);
  bowl.position.copy(marks[i]);
  bowl.quaternion.copy(yaw(PI));
  if (p === "serve" && v.stool?.stage === "rest") park(bowl, i, v.stool, poses[v.maker]);
  if (p === "serve" && v.stool?.stage === "down") bowl.position.copy(sockets[i]);
  if (carried) transfer(bowl, i, b, v, poses);
  if (p === "done" || b?.at === "tray") {
    bowl.position.copy(rests[dock]);
    bowl.quaternion.copy(yaw(-PI / 2));
  }
  scoop.visible = false;
  if (p === "eat" && b.at !== "tray") eating(item, b, poses[b.owner], v, sips);
  else {
    const direction =
      sign(dock) *
      (carried ? (p === "lift" ? 1 - 2 * ease(0.76, 1.64, t) : -1) : p === "done" ? -1 : 1);
    const spoonLevel = restingHeight(b);
    m.position.copy(around(bowl.position, bowl.quaternion, direction * 0.015, spoonLevel, 0.004));
    m.quaternion
      .copy(bowl.quaternion)
      .multiply(yaw(-direction * 0.7))
      .multiply(pitch(0.23 + (0.02 - spoonLevel) * 10));
  }
  const lift = b?.bite != null && b.bite >= 0.78 && b.bite < 1.64;
  const left = (b?.left ?? 0) - Number(!!lift);
  food.g.visible = left > 0;
  food.g.position.y = -0.006 + 0.0061 * left;
  food.g.scale.setScalar(0.62 + 0.095 * left);
  residue.visible = !!b?.dirty && !left;
  steam(left ? Math.min(1, left * 0.28) * (p === "eat" ? 0.41 : 1) : 0, now, 0.024);
}
export function createMeal(stage) {
  let set;
  const sips = [];
  function pose(s, poses) {
    sips.length = 0;
    if (!stage.parent) return;
    const v = s.meal,
      p = v?.phase,
      t = v?.t ?? 0;
    const cleanup = v?.cleanup,
      job = s.stoolReturn ?? cleanup ?? v,
      q = job?.stool;
    if (typeof document !== "undefined") {
      const wiping = cleanup?.wipe;
      const atTable =
        wiping &&
        (cleanup.phase === "wait" || (wiping.phase === "wipe" && !wiping.slot && !cleanup.flow));
      const w = (atTable ? wiping.maker : job?.maker) ? s.a : s.p;
      globalThis[Symbol.for("HD0.meal.view")] =
        !job || (p === "done" && (!cleanup || cleanup.phase === "clean")) || p === "seat"
          ? null
          : {
              x: w.x,
              z: w.z,
              p: cleanup ? (atTable ? wiping.phase : cleanup.phase) : p,
              sink: !!(cleanup || s.stoolReturn?.sink),
              cut: !!(atTable && cleanup.helper != null),
              slot: atTable ? wiping.slot : (cleanup?.slot ?? v?.slot),
              t: atTable ? wiping.t : (cleanup?.t ?? t),
              stage: q?.stage,
              level: q?.u ?? 0,
              park: q?.park ?? 0,
            };
    }
    set ??= mealSet(stage, stage.parent.getObjectByName("HD0"));
    if (q?.u > 0 && !cleanup) {
      const g = poses[job.maker];
      onStool(g, q, s.stoolReturn?.sink ? sinkX : undefined);
      if (q.stage === "rest") {
        const k = pulse(0.02, 0.55, 1.67, 2.2, q.park);
        g.hip.y -= 0.067 * k;
        g.hip.z += 0.055 * k;
        g.head = slerp(g.head, g.q.clone().multiply(pitch(0.48)), k);
      }
    }
    cookPose(set, v, poses, s.now);
    if (p === "lift") bend(poses[v.maker], pulse(0, 0.61, 0.94, 1.64, t), 0.067);
    if (p === "offer") {
      const k = pulse(0.79, 1.88, 2.29, 3.48, t);
      bend(poses[v.maker], k, 0.027);
      bend(poses[v.guest], k, 0.023);
    }
    for (const [i, item] of set.dishes.entries()) dishes(item, i, v, poses, s.now, sips);
    set.wash ??= drainer(set, stage.parent.getObjectByName("HD0"));
    cleanupPose(set, v, poses, s.stoolReturn?.sink);
  }
  function afterDraw(rigs, poses, t) {
    for (const { i, j, m, lip } of sips) {
      const g = poses[j],
        lips = around(rigs[j].pos("Head"), g.head, 0, 0.001, 0.067);
      m.position.lerp(lips, lip);
      spoonGrip(g, i, m, 1);
      rigs[j].draw(g, t);
    }
  }
  return { pose, afterDraw };
}
