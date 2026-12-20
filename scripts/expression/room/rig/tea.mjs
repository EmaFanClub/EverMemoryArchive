import { reach, bend } from "./service.mjs";
import { Color } from "three";
import { teaSet, base, marks, rests } from "./tea-set.mjs";
import { V, yaw, pitch, bank, around, ease, slerp, pulse, PI } from "./math.mjs";
import { tap } from "../scene/prop-layout.mjs";

const sign = (i) => (i ? -1 : 1);
const stagger = (v, j) => v.t - (j === v.guest ? 0.33 : 0);
const moving = (v, j) => v?.phase === "sip" && v.drink.includes(j);
export function bookAside(s, j) {
  const v = s.tea;
  if (!v) return 0;
  if (moving(v, j)) {
    const u = stagger(v, j);
    return (v.repeat ? ease(0, 0.61, u) : 1) * (1 - ease(3.95, 4.6, u));
  }
  if (j !== v.guest) return 0;
  return v.phase === "offer" ? ease(0.02, 0.92, v.t) : v.phase === "sit" ? 1 : 0;
}
function kettle(set, v, poses, now) {
  const { pot, cap, fill, pour, led, steam } = set;
  const t = v?.t ?? 0,
    p = v?.phase,
    g = v && poses[v.maker];
  pot.position.copy(base);
  pot.quaternion.identity();
  cap.position.set(0, 0, 0);
  led.material.color.setHex(v?.heating ? 0xf87438 : v?.temp >= 99 && v?.ml ? 0x92edc7 : 0x493f3c);
  fill(null);
  pour(null);
  const hot = v?.heating ? ease(59, 99, v.temp) : p === "bench" ? 0.66 : 0;
  steam(hot, now, 0.18);
  if (!v) return;
  if (p === "fill") {
    const travel = pulse(0.63, 1.37, 3.33, 4.04, t);
    pot.position.lerp(V(tap.x, 0.551, -tap.z), travel);
    pot.position.y += 0.031 * Math.sin(travel * PI);
    cap.position.set(0, 0.007 * travel, 0.066 * travel);
    if (v.flow) fill(V(tap.x, tap.y, -tap.z), pot.position.clone().add(V(0, 0.115, 0)));
    const k = pulse(0, 0.61, 4.04, 4.6, t);
    bend(g, k);
    const twist = ease(3.47, 4.21, t);
    pot.quaternion.copy(yaw(-PI * twist));
    const handle = around(pot.position, pot.quaternion, 0.073, 0.065, 0);
    reach(g, 1, handle, k * (1 - ease(0.18, 0.74, twist)));
    reach(g, 0, handle, k * ease(0.16, 0.7, twist));
    return;
  }
  if (p === "heat" || p === "bench" || p === "leaves" || p === "first" || p === "second")
    pot.quaternion.copy(yaw(-PI));
  if (p === "heat") {
    const look = pulse(0, 0.75, 6.9, 7.77, t);
    g.head = slerp(
      g.head,
      g.q
        .clone()
        .multiply(yaw(0.21 * Math.sin(t * 1.25)))
        .multiply(pitch(0.26 + 0.08 * Math.sin(2 * t))),
      look,
    );
    const press = pulse(0, 0.37, 0.49, 0.98, t);
    bend(g, 0.56 * press);
    reach(g, 1, V(3.419, 0.539, -5.96), press, 0.13);
  }
  if (p !== "first" && p !== "second") return;
  const second = p === "second",
    u = second ? t + 2.63 : t;
  const lift = pulse(0.63, 1.07, 5.12, 5.68, u),
    k = pulse(0.02, 0.61, 5.68, 6.3, u);
  const slide = v.single ? v.slot : ease(2.34, 3.57, u);
  const tilt = pulse(0.84, 1.18, 2.25, 2.52, t);
  const over = marks[0].clone().lerp(marks[1], slide);
  const top = over.clone().add(V(-0.059, 0.092, 0.011));
  // Rotate about the spout, not the wrist: the lip stays above the same cup.
  const axis = V(0.052, 0.105, 0),
    pend = axis.clone().applyQuaternion(bank(-0.76 * tilt));
  top.x -= pend.x - axis.x;
  top.y += 0.018 * tilt;
  pot.position.lerp(top, lift);
  pot.position.y += 0.038 * Math.sin(lift * PI);
  const turn = second ? ease(2.48, 3.12, t) : 0;
  pot.quaternion.copy(bank(-0.76 * tilt)).multiply(yaw(-PI * (1 - turn)));
  if (t >= 1.12 && t < 2.26 && !v.stopped) {
    const spout = around(pot.position, pot.quaternion, -0.052, 0.105, 0);
    pour(spout, over.clone().add(V(0, -0.023 + (0.044 * v.cups[v.single?v.slot:+second].ml) / 150, 0)));
  }
  bend(g, k, 0.044);
  const handle = around(pot.position, pot.quaternion, 0.07, 0.065, 0);
  reach(g, 0, handle, k * (1 - ease(0.21, 0.78, turn)));
  // Steady the pot at its base, taking over the handle as it is returned.
  const support = around(pot.position, pot.quaternion, 0, 0.016, 0.032);
  support.z = pot.position.z + 0.034;
  reach(
    g,
    1,
    support.lerp(handle, ease(0.1, 0.78, turn)),
    k * pulse(0.48, 0.98, 5.7, 6.29, u),
    0.41,
  );
}
const hold = (g, i) => around(g.hip, g.q, sign(i) * 0.103, 0.132, 0.146);
const handleAngle = (i) => sign(i) * 1.56 - 0.34;
const orient = (m, g, i) => m.quaternion.copy(g.q).multiply(yaw(handleAngle(i)));
const mugGrip = (g, i, pos, k = 1) =>
  reach(g, i, around(pos, g.q, sign(i) * 0.041, -0.003, -0.015), k, 0.74);
// The paper label rests over the outside of the rim; the sachet
// travels with its cup, including during a transfer or a later sip.
function teabag(item, i, v, poses) {
  const { tag, sachet, string, mug } = item;
  const sub = v?.phase === "leaves" && (!v.single||v.slot===i),
    u = sub ? v.t - i * 0.32 : 0;
  const wet = v?.cups[i].bag;
  const k = sub ? ease(0.54, 1.28, u) : +!!wet;
  const clip = V(marks[i].x, 0.69, -6.079);
  const pos = mug.position.clone(),
    q = mug.quaternion;
  const lower = around(pos, q, -0.017, -0.008, -0.008);
  const outer = around(pos, q, -0.034, 0.015, -0.014);
  const rim = around(pos, q, -0.03, 0.038, -0.012);
  tag.position.copy(clip).lerp(outer, k);
  tag.position.y += 0.036 * Math.sin(PI * k);
  tag.quaternion.copy(yaw(-1.89 * k));
  sachet.position
    .copy(clip)
    .add(V(0, -0.039, 0))
    .lerp(lower, k);
  sachet.position.y += 0.027 * Math.sin(PI * k);
  string(tag.position, wet ? rim : sachet.position);
  if (sub) {
    const g = poses[v.maker];
    reach(g, i, tag.position.clone().add(V(0, 0, 0.023)), pulse(0, 0.52, 1.29, 1.91, u), 0.35);
  }
}
function cupPose(item, i, v, poses, sips) {
  const { mug: m, stand } = item;
  const p = v?.phase,
    t = v?.t ?? 0;
  m.position.copy(marks[i]);
  m.quaternion.copy(yaw(PI + handleAngle(i)));
  stand.visible = !!v && ["carry", "offer", "sit", "sip", "served"].includes(p);
  const dockAt=v?.cups[i]?.dock;
  if ((v?.single && i!==v.slot) ||
      (dockAt && (p==="served" || p==="sip"&&!moving(v,i)))) {
    stand.visible=dockAt!=="bench";
    if(stand.visible){
      m.position.copy(rests[i]);
      m.quaternion.copy(yaw(-PI/2+handleAngle(i)));
    }
    return;
  }
  if(p==="lift"&&v.fromTray){
    m.position.copy(rests[i]);
    stand.visible=true;
  }
  if (!stand.visible && p !== "lift") return;
  const c = v.cups[i],
    giver = poses[v.maker],
    guest = poses[v.guest];
  const j = c.owner,
    g = poses[j];
  const u = stagger(v, j);
  if (p === "lift" || p === "carry" || p === "offer" || (p === "sit" && j === v.maker)) {
    const up = p === "lift" ? ease(0.76, 1.64, t) : 1;
    m.position.lerp(hold(giver, i), up);
    m.position.y += 0.033 * Math.sin(up * PI);
    orient(m, giver, i);
    let grip = p === "lift" ? ease(0.01, 0.72, t) : 1;
    if (p === "offer" && j === v.guest) {
      const give = ease(0.01, 1.14, t),
        take = ease(1.47, 2.64, t);
      const middle = giver.hip.clone().lerp(guest.hip, 0.5);
      middle.y += 0.142;
      m.position.lerp(middle, give).lerp(hold(guest, i), take);
      m.position.y += 0.012 * Math.sin(PI * take);
      m.quaternion.slerp(guest.q.clone().multiply(yaw(handleAngle(i))), ease(0.54, 1.71, t));
      grip = 1 - ease(1.43, 2.05, t);
      mugGrip(guest, i, m.position, ease(0.67, 1.35, t));
    }
    mugGrip(giver, i, m.position, grip);
    return;
  }
  const drinking = moving(v, j);
  if (p === "served" || (p === "sip" && !drinking)) {
    m.position.copy(rests[i]);
    m.quaternion.copy(yaw(-PI / 2 + handleAngle(i)));
    return;
  }
  const fromMat = drinking && v.repeat ? 1 - ease(0.7, 1.47, u) : 0;
  const down = drinking ? ease(3.05, 3.94, u) : 0;
  const dock = Math.max(fromMat, down);
  const weight = drinking ? (v.repeat ? ease(0.01, 0.67, u) : 1) * (1 - ease(3.96, 4.6, u)) : 1;
  orient(m, g, i);
  m.position.copy(hold(g, i)).lerp(rests[i], dock);
  m.position.y += 0.042 * Math.sin(PI * dock);
  const sip = drinking ? pulse(1.46, 2.16, 2.52, 3.06, u) : 0;
  if (sip > 0) {
    const tilt = 0.52 * pulse(1.91, 2.26, 2.46, 2.82, u);
    const q = g.q.clone().multiply(pitch(-tilt));
    m.quaternion.copy(q).multiply(yaw(handleAngle(i)));
    g.head = slerp(g.head, g.q.clone().multiply(pitch(0.071 - 0.28 * tilt)), sip);
    sips.push({ m, i, j, sip, q, v });
  }
  mugGrip(g, i, m.position, weight);
}
export function createTea(stage) {
  let set;
  const amber = new Color(0xa85323);
  const sips = [];
  function pose(s, poses) {
    if (!stage.parent) return;
    set ??= teaSet(stage, stage.parent.getObjectByName("HD0"));
    sips.length = 0;
    const v = s.tea,
      p = v?.phase,
      t = v?.t ?? 0;
    if (typeof document !== "undefined") {
      const w = v?.maker ? s.a : s.p;
      globalThis[Symbol.for("HD0.tea.view")] =
        !v || p === "served" || p === "seat" ? null : { x: w.x, z: w.z, p, slot: v.slot, t };
    }
    // The low station slides into its cabinet when the sink steps are out.
    // A poured cup and its saucer in the living room must stay put.
    set.root.position.z =
      -(s.stoolReturn?.sink ? 1 : ease(0, 0.39, s.meal?.cleanup?.drawer ?? 0)) * 0.235;
    set.items.position.z = 0;
    kettle(set, v, poses, s.now);
    if (p === "offer") {
      const k = pulse(0, 0.99, 1.46, 2.65, t);
      bend(poses[v.maker], k, 0.025);
      bend(poses[v.guest], k, 0.023);
    }
    if (p === "lift") bend(poses[v.maker], pulse(0, 0.65, 0.88, 1.64, t));
    if (p === "leaves") bend(poses[v.maker], pulse(0, 0.47, 1.8, 2.37, t), 0.056);
    for (const [i, item] of set.cups.entries()) {
      const c = v?.cups[i],
        level = (c?.ml ?? 0) / 150;
      const { tea, steam } = item;
      tea.visible = level > 0;
      tea.position.y = -0.025 + 0.045 * level;
      steam(level && p !== "sip" ? ease(38, 83, c.celsius) : 0, s.now, 0.041);
      cupPose(item, i, v, poses, sips);
      // Only the bench moves with the drawer. Never move parked cups
      // (or detach their coasters) when the other owner operates the sink.
      item.stand.position.z=rests[i].z-set.root.position.z;
      if(item.stand.visible)item.mug.position.z-=set.root.position.z;
      tea.material.color
        .setHex(0xdfac63)
        .lerp(
          amber,
          p === "steep"
            ? ease(0, 5.8, t)
            : v?.cups[i]?.ml && !["first", "second"].includes(p)
              ? 1
              : 0,
        );
      teabag(item, i, v, poses);
    }
  }
  function afterDraw(rigs, poses, t) {
    // Resolve against this frame's animated head, just like the bedside glass.
    for (const { m, i, j, sip, q, v } of sips) {
      const g = poses[j],
        lips = around(rigs[j].pos("Head"), g.head, 0, 0.00218, 0.06103);
      const edge = V(0, 0.036, -0.0333).applyQuaternion(q);
      m.position.lerp(lips.sub(edge), sip);
      mugGrip(g, i, m.position);
      teabag(set.cups[i], i, v, poses);
      rigs[j].draw(g, t);
    }
  }
  return { pose, afterDraw };
}
