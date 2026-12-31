// A distance layer behind HD0's actual meshes, not another map or location.
// One small canvas upload per sky change; no noise shader or frame captures.
import { Color } from "three";
const mix = (a, b, n) => "#" + new Color(a).lerp(new Color(b), n).getHexString();
export function skyColors(o) {
  const { day, cover, twilight, half } = o;
  const dusk = half > 0;
  const veil = Math.max(0, (cover - 0.12) / 0.88);
  const v =
    o.condition === "snow"
      ? ["#414e73", "#98a7be", "#f6f4fa"]
      : o.condition === "fog"
        ? ["#64798c", "#b2bdc5", "#c6d0d2"]
        : o.condition === "storm"
          ? ["#171d37", "#3d4d68", "#8795a5"]
          : ["#2d4764", "#7c92ad", "#d3dce4"];
  const clear = ["#2863a4", "#69b1e4", "#e8f3ee"];
  const evening = dusk ? ["#343364", "#bb6689", "#ffc177"] : ["#59659b", "#eda698", "#ffe7bb"];
  return ["#0a1332", "#212e58", "#755879"].map((night, i) => {
    const wet = mix(night, ["#151e37", "#2f4159", "#54667d"][i], veil);
    return mix(mix(wet, mix(clear[i], v[i], veil), day), evening[i], twilight * (1 - 0.76 * veil));
  });
}
export function paintSky(ctx, o) {
  const { day, twilight, cover, condition, half, h } = o;
  const W = ctx.canvas.width,
    H = ctx.canvas.height;
  // Work at a fixed scale so seeded silhouettes stay put across the day.
  ctx.save();
  ctx.scale(W / 2048, H / 768);
  let seed = 9421;
  const r = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const colors = skyColors(o);
  const [high, mid, rim] = colors;
  const base = ctx.createLinearGradient(0, 0, 0, 768);
  for (const [p, v] of [
    [0, high],
    [0.31, mid],
    [0.485, rim],
    [0.535, mid],
    [1, high],
  ])
    base.addColorStop(p, v);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 2048, 768);
  const dot = (x, y, radius, c) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  };
  const halo = (x, y, radius, c) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, c);
    g.addColorStop(1, c.slice(0, 7) + "00");
    dot(x, y, radius, g);
  };

  for (let i = 0; i < 820; i++) {
    const x = r() * 2048,
      y = r() * 352,
      a = r(),
      size = r();
    if (h === null || condition !== "clear" || day >= 0.88) continue;
    ctx.globalAlpha = (0.22 + 0.72 * a) * (1 - day) * (1 - y / 455);
    if (size > 0.96) halo(x, y, 6, "#bddfffaa");
    dot(x, y, 0.4 + size * size * 0.88, "#e7efff");
  }
  ctx.globalAlpha = 1;
  // Only trace a stylized light path with a clock and a clear report.
  if (o.clock && condition === "clear") {
    const night = day < 0.06;
    const x = night ? 1198 + (((h + 6) % 24) - 6) * 20 : 1120 + (h - 12) * 53;
    const alt = night ? Math.max(0, Math.cos((Math.min(h, 24 - h) * Math.PI) / 11)) : day;
    const y = 345 - (night ? 114 : 188) * alt;
    const faded = night ? "#b5ddff9c" : "#fff5c59c";
    halo(x, y, night ? 93 : 162, faded);
    halo(x, y, night ? 36 : 64, faded);
    dot(x, y, night ? 12 : 17, night ? "#e3f1f9" : "#fffbe5");
  }
  const glint = mix("#8fa8df", "#fff9ec", day);
  for (let i = 0; i < 56; i++) {
    const x = r() * 2250 - 100,
      y = 42 + r() * 318;
    const w = 65 + r() * 216,
      tall = 6 + r() * 30;
    const cloud = mix(mid, i % 4 === 0 ? high : glint, 0.26 + 0.38 * day);
    const strength = (0.11 + 0.28 * r()) * (0.28 + cover);
    // Several windswept layers; profile fixed across source refreshes.
    ctx.fillStyle = mix(cloud, half > 0 ? "#ffc2a3" : "#ffdfcd", twilight * 0.52);
    ctx.globalAlpha = condition === "fog" ? 0 : strength;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k <= 14; k++) {
      const q = k / 14;
      ctx.lineTo(x + w * q, y - Math.sin(q * Math.PI) * tall * (0.3 + 0.64 * r()) + q * 5);
    }
    ctx.quadraticCurveTo(x + w * 0.56, y + 2 + tall * 0.19, x, y);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Far hills are deterministic and do not pop when weather toggles.
  for (let i = 0; i < 3; i++) {
    const fog = condition === "fog";
    ctx.fillStyle = mix(rim, mix("#202748", "#63839e", day), (fog ? 0.035 : 0.17) * (i + 1));
    ctx.beginPath();
    ctx.moveTo(0, 768);
    for (let x = 0; x <= 2048; x += 8) {
      const y =
        346 + 14 * i + Math.sin(x * 0.008 + i * 8) * 9 + Math.sin(x * 0.032 + i * 4) * 4 + 4 * r();
      ctx.lineTo(x, y);
    }
    ctx.lineTo(2048, 768);
    ctx.closePath();
    ctx.fill();
  }
  for (let layer = 0; layer < 3; layer++) {
    const far = mix("#121a36", "#55718a", day);
    const haze = condition === "fog" ? 0.91 : (0.18 + 0.14 * cover) * (2 - layer);
    let x = 0;
    while (x < 2048) {
      const w = 8 + Math.floor(r() * 20) * (layer + 1);
      const y = 364 + layer * 27 + Math.floor((r() - 0.38) * (38 + 24 * layer));
      const body = mix(mix(far, high, 0.28 * r()), rim, haze);
      ctx.fillStyle = body;
      ctx.fillRect(x, y, w + 1, 768 - y);
      if (r() > 0.7) ctx.fillRect(x + w * 0.25, y - 4, w * 0.42, 4);
      for (let iy = y + 4; iy < 566; iy += 4 + layer * 2) {
        for (let ix = x + 2; ix < x + w - 1; ix += 4 + layer) {
          const k = r(),
            tint = r();
          if (k < 0.78) continue;
          ctx.globalAlpha = (0.16 + 0.84 * tint) * (1 - 0.94 * day) * (1 - haze);
          ctx.fillStyle = tint < 0.43 ? "#adcaff" : "#ffd399";
          ctx.fillRect(ix, iy, 1 + layer, 1 + layer * 0.6);
        }
      }
      ctx.globalAlpha = 1;
      x += w;
    }
  }
  if (condition === "fog") {
    ctx.globalAlpha = 0.63;
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, 2048, 768);
  }
  ctx.restore();
}
