import { V, PI, ease, pulse, pitch, yaw, slerp, around } from "./math.mjs";
import { bend, reach } from "./service.mjs";
import { stove, rim, board, marks } from "./meal-set.mjs";

const lidStand = V(4.304, 0.943, -6.328),
  rest = V(4.364, 0.888, -6.192);
const arc = (a, b, k, h) => {
  const r = a.clone().lerp(b, k);
  r.y += Math.sin(PI * k) * h;
  return r;
};
function cover(set, v, g) {
  const t = v?.t ?? 0,
    p = v?.phase,
    m = set.lid;
  const move = p === "prep" || p === "serve" || p === "simmer";
  const opened = move
    ? p === "simmer"
      ? 1 - ease(0.34, 1.27, t)
      : ease(0.36, 1.34, t)
    : +(v?.lid === "rack");
  m.position.copy(arc(rim, lidStand, opened, 0.067));
  m.quaternion.copy(pitch(1.2 * opened));
  if (!move) return;
  const handle = around(m.position, m.quaternion, 0, 0.028, 0);
  reach(g, 1, handle, pulse(0, 0.35, 1.35, 1.78, t));
}
function tomatoes(set, v, g) {
  for (const [i, s] of set.slices.entries()) {
    const t = v?.phase === "prep" ? v.t - 1.5 - i * 1.32 : 0;
    const u = t > 0 ? ease(0.346, 1.03, t) : +(i < (v?.tomatoes ?? 0));
    const target = rim.clone().add(V((i - 1) * 0.031, -0.01, 0.014 * (i % 2 ? 1 : -1)));
    const mixed =
      v?.phase === "stir" ? ease(0.98, 3.62, v.t) : +(!!v?.cooked || v?.phase === "simmer");
    s.visible = mixed < 1;
    s.position.copy(arc(board(i), target, u, 0.079));
    s.position.y -= 0.022 * mixed;
    s.rotation.y = u * 1.7 + mixed * 4;
    if (t > 0 && t < 1.31) {
      const grip = s.position.clone().add(V(0, 0.018 + 0.035 * ease(0.79, 1.05, t), 0.014));
      reach(g, 0, grip, pulse(0, 0.345, 0.9, 1.3, t), 0.32);
    }
  }
}
function ladle(set, v, g) {
  const p = v?.phase,
    t = v?.t ?? 0;
  const { g: m, scoop } = set.ladle;
  const stirring = p === "stir",
    serving = p === "serve";
  const held = stirring
    ? pulse(1.02, 1.64, 4.57, 5.12, t)
    : serving
      ? pulse(1.75, 2.26, 5.45, 5.98, t)
      : 0;
  const grip = stirring
    ? pulse(0.64, 1.02, 5.12, 5.5, t)
    : serving
      ? pulse(1.35, 1.75, 5.98, 6.32, t)
      : 0;
  let contact = rim.clone().add(V(0, -0.011, 0));
  if (stirring) {
    const theta = 6.75 * (t - 1.64);
    contact.add(V(0.036 * Math.cos(theta), 0.005 * Math.sin(2 * theta), 0.034 * Math.sin(theta)));
  }
  let full = false;
  if (serving) {
    const i = +(t >= 3.91),
      u = t - i * 2.04;
    const portion = marks[i].clone().add(V(0, 0.046, 0));
    const k = pulse(2.42, 3.12, 3.27, 3.9, u);
    contact.y -= 0.019 * i;
    contact = arc(contact, portion, k, 0.069);
    full = u >= 2.42 && u < 3.16;
  }
  m.position.copy(arc(rest, contact, held, 0.076));
  m.quaternion.copy(yaw(0.56 - (PI + 0.07) * held)).multiply(pitch(-0.21 + 0.74 * held));
  scoop.visible = full;
  if (grip) reach(g, 1, around(m.position, m.quaternion, 0, 0.028, -0.082), grip, 0.67);
}
export function cookPose(set, v, poses, now) {
  const p = v?.phase,
    t = v?.t ?? 0,
    g = v && poses[v.maker];
  const busy = ["prep", "stir", "simmer", "serve"].includes(p);
  const focus =
    p === "prep"
      ? ease(0, 0.48, t)
      : p === "simmer"
        ? 1 - 0.67 * pulse(1.6, 2.32, 5.87, 6.83, t)
        : p === "serve"
          ? 1 - ease(5.95, 6.34, t)
          : +busy;
  if (busy) {
    bend(g, focus, 0.058);
    const left = p === "prep" ? pulse(1.27, 1.86, 5.28, 5.82, t) : 0;
    // Shift weight to the working hand, rather than reaching past arm length.
    const right =
      p === "prep"
        ? pulse(0.46, 1.18, 1.39, 1.88, t)
        : p === "simmer"
          ? pulse(0, 0.28, 0.5, 0.92, t)
          : p === "serve"
            ? pulse(0.46, 1.18, 1.52, 2.28, t)
            : 0;
    const sweep =
      p === "stir"
        ? pulse(0.63, 1.15, 1.44, 1.82, t) + pulse(4.4, 4.73, 5.12, 5.47, t)
        : p === "serve"
          ? pulse(1.34, 1.84, 2.05, 2.34, t) + pulse(5.15, 5.62, 5.98, 6.32, t)
          : 0;
    g.hip.x += 0.036 * right + 0.037 * sweep - 0.061 * left;
    g.hip.y -= 0.008 * left;
    const glance = p === "simmer" ? pulse(2.3, 3.12, 4.45, 5.62, t) : 0;
    const track =
      p === "prep"
        ? -0.24 * pulse(1.58, 1.99, 5.2, 5.72, t)
        : p === "stir"
          ? 0.056 * Math.sin(6.75 * t)
          : 0;
    g.head = slerp(
      g.head,
      g.q
        .clone()
        .multiply(yaw(track - 0.58 * glance))
        .multiply(pitch(0.41 - 0.38 * glance)),
      focus + glance * 0.64,
    );
    if (p === "stir" || p === "simmer") {
      const push = p === "stir" ? pulse(0, 0.405, 0.51, 0.75, t) : pulse(6.21, 6.82, 7.01, 7.48, t);
      reach(g, 1, V(4.186, 0.888, -6.255), push, 0.14);
    }
  }
  cover(set, v, g);
  tomatoes(set, v, g);
  ladle(set, v, g);
  set.ring.color.setHex(v?.heat === 2 ? 0xff6936 : v?.heat ? 0xffb741 : 0x72685e);
  const mix = ease(1, 4.65, v?.hot ?? 0);
  const { g: rice, surface, grains } = set.potFood;
  const left = v?.pot ?? 8;
  rice.visible = !!left;
  rice.position.y =
    stove.y + 0.019 + (0.031 * left) / 8 + (v?.heating ? 0.0015 * Math.sin(t * 13) : 0);
  rice.rotation.y = p === "stir" ? 2.6 * ease(1.41, 4.61, t) : 0;
  surface.material.color.setRGB(0.87, 0.65 - 0.39 * mix, 0.31 - 0.26 * mix);
  grains.visible = mix > 0.47;
  const steam = left && v ? ease(1.47, 6, v.hot) * (v.lid === "pot" ? 0.6 : 1) : 0;
  set.steam(steam, now, 0.113);
}
