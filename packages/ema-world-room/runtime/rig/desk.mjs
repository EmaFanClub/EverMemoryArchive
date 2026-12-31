import {
  curve,
  V,
  yaw,
  clamp,
  PI,
  around,
  bank,
  pitch,
  mix,
  pair,
  norm,
  leg,
  slerp,
  arm,
  half,
  pulse,
  ease,
  rot,
  Y,
  blend,
} from "./math.mjs";

function walk(rows, t, beat = 0.344) {
  const start = rows[0][0],
    finish = rows.at(-1)[0];
  function at(tt) {
    let [x, z, a, h] = curve(rows, tt);
    return { p: V(x, h, z), b: yaw(a), a };
  }
  const { p, b, a } = at(t),
    speed = clamp(at(t + 0.105).p.distanceTo(at(t - 0.105).p) / 0.158),
    phase = ((t - start) * PI) / beat;
  const dist = Math.sin(phase),
    bounce = Math.cos(phase * 2),
    weight = 0.012 * Math.cos(phase) * speed;
  const hip = around(
    p,
    b,
    weight,
    0.491 - speed * (0.025 + 0.006 * bounce) + 0.0014 * Math.sin(3 * t),
    0,
  );
  const q = yaw(a + 0.075 * dist * speed).multiply(bank(-0.016 * speed * Math.cos(phase)));
  const spine = yaw(a - 0.106 * dist * speed)
    .multiply(pitch(0.037 + 0.072 * speed))
    .multiply(bank(0.023 * speed * Math.cos(phase)));
  const head = yaw(mix(a, at(t + 0.32).a, 0.68) + 0.025 * Math.sin(t * 3))
    .multiply(pitch(0.038 + 0.032 * Math.sin(4 * t)))
    .multiply(bank(0.025 * Math.sin(t * 2)));
  let feet = pair((s, i) => {
    let swing0 = (t - start + 0.068) / beat - i,
      idx = Math.floor(swing0 / 2),
      when = start + (2 * idx + i) * beat;
    let prev = at(when - beat * 0.5),
      next = at(when + 1.5 * beat);
    const offset = (v) => around(v.p, v.b, s * 0.049, 0.061, -0.012);
    let a = offset(prev),
      c = offset(next),
      u = clamp((t - when + 0.068) / (beat + 0.136)),
      w =
        u < 0.18
          ? (u * u) / 0.2952
          : u > 0.82
            ? 1 - ((1 - u) * (1 - u)) / 0.2952
            : (u - 0.09) / 0.82,
      h = Math.sin(Math.PI * u) ** 1.5;
    const x = norm(a, c, w),
      moving = clamp(a.distanceTo(c) * 4);
    x.y += h * (0.038 * moving + Math.abs(a.y - c.y) * 0.48);
    return leg(slerp(prev.b, next.b, w), s, x, h * (0.09 + 0.38 * Math.cos(PI * u)) * moving);
  });
  let arms = pair((s) =>
    arm(
      b,
      s,
      around(
        hip,
        b,
        s * (0.151 + 0.008 * speed),
        -0.001 + 0.006 * Math.cos(phase) * speed,
        0.036 - s * 0.065 * dist * speed,
      ),
      s * 0.088,
      -1,
      0.22 - s * 0.3 * dist * speed,
    ),
  );
  return {
    hip,
    q,
    spine,
    head,
    feet,
    arms,
    tail: spine,
    dress: slerp(q, spine, 0.48),
    motion: dist * speed,
    smile: 0.085,
  };
}
const join = [
  [30.35, 3.57, -1.19, -1.75, 0],
  [30.94, 3.49, -1.45, -2.91, 0],
  [32.12, 3.45, -2.29, -3.14, 0],
  [33.06, 3.49, -2.97, -3.48, 0],
  [33.63, 3.71, -3.185, -4.25, 0],
  [34.15, 3.84, -3.215, -half * 3, 0],
  [35.3, 3.84, -3.215, -half * 3, 0],
];
function sitting(t) {
  const glance = pulse(10.89, 11.71, 13.28, 13.91, t),
    react = pulse(2.36, 2.84, 3.55, 4.1, t),
    end = ease(26.55, 27.25, t);
  const swivel = -1.46 * ease(28.01, 29.09, t),
    b = yaw(swivel);
  const hip = around(
    V(4.118, 0.566, -1.15),
    b,
    0,
    0.001 * Math.sin(t * 4),
    0.19 + 0.039 * (1 - ease(27.48, 28.91, t)),
  );
  let lean =
    0.286 + 0.025 * Math.sin(3 * t) + 0.019 * Math.sin(7 * t) - 0.15 * glance - 0.264 * end;
  let spine = b
    .clone()
    .multiply(rot(lean, -0.437 * glance - 0.049 * react, 0.012 * Math.sin(2.16 * t)));
  const head = b
    .clone()
    .multiply(
      rot(
        -0.058 +
          0.025 * Math.sin(t * 4) +
          0.08 * glance +
          0.103 * Math.sin(t * 7) * pulse(11.82, 12.13, 12.6, 12.95, t) -
          0.087 * end,
        -1.351 * glance -
          0.24 * react -
          0.43 * pulse(27.12, 27.78, 28.3, 29.2, t) +
          0.052 * Math.sin(t * 2.4),
        0.088 * glance - 0.06 * react + 0.02 * Math.sin(2.27 * t),
      ),
    );
  let arms = pair((s, i) => {
    let play = arm(
      b,
      s,
      around(
        hip,
        b,
        s * (0.079 + 0.015 * i) + 0.014 * Math.sin(6 * t + i),
        0.201 + 0.008 * (0.5 + 0.5 * Math.sin(t * 17 + i)),
        0.271 + 0.012 * Math.sin(t * 4.1 + i),
      ),
      0,
      -0.31,
      1,
      V(0.56 * s, -0.85, -0.2),
      Y,
      0.61,
    );
    const rest = arm(
      b,
      s,
      around(hip, b, 0.125 * s, 0.035, 0.064),
      -0.15 * s,
      -0.42,
      0.68,
      V(0.87 * s, -0.04, -0.93),
      Y,
    );
    play.p.y += 0.061 * pulse(26.8 + i * 0.12, 27.14 + i * 0.12, 27.34 + i * 0.12, 27.95, t);
    return blend(play, rest, ease(26.91 + i * 0.16, 27.76 + i * 0.16, t));
  });
  const feet = pair((s, i) =>
    leg(
      b,
      s,
      around(
        hip,
        b,
        s * 0.074,
        -0.236 + 0.012 * Math.sin(t * 3.31 + i),
        0.167 + 0.02 * Math.cos(3.31 * t + i),
      ),
      0.315,
    ),
  );
  return {
    hip,
    q: b,
    spine,
    head,
    arms,
    feet,
    dress: b.clone().multiply(pitch(-0.61)),
    voice: react + 0.83 * glance,
    smile: 0.11 + glance * 0.75 + 0.61 * end,
    eye: -0.4 * glance - 0.18 * react,
  };
}
function dismount(t) {
  let a = sitting(t),
    b = walk(join, t);
  let v = ease(29, 30.36, t),
    w = ease(28.93, 29.83, t);
  const c = blend(a, b, v);
  let [x, y, z] = curve(
    [
      [28.93, 3.929, 0.566, -1.129],
      [29.42, 3.803, 0.579, -1.134],
      [29.84, 3.693, 0.473, -1.154],
      [30.11, 3.618, 0.45, -1.184],
      [30.36, 3.57, 0.491, -1.19],
    ],
    t,
  );
  c.hip = V(x, y, z);
  c.feet = pair((s, i) => blend(a.feet[i], b.feet[i], ease(29.03 + i * 0.22, 29.97 + i * 0.21, t)));
  c.spine.multiply(pitch(0.42 * Math.sin(v * PI)));
  c.head.multiply(pitch(0.223 * Math.sin(v * PI)));
  c.arms = pair((s, i) => {
    const u = ease(29.49 + i * 0.05, 30.31, t);
    const rest = arm(
      yaw(-1.5),
      s,
      V(3.872, 0.54, -1.145 + 0.139 * s),
      s * 0.12,
      -0.7,
      0.51,
      V(0.63 * s, -0.05, -1),
      Y,
    );
    return blend(blend(a.arms[i], rest, ease(28.95, 29.37, t)), b.arms[i], u);
  });
  return blend(a, c, ease(28.93, 29.16, t));
}

export { sitting, dismount };
