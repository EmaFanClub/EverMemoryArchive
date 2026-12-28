// One deterministic drawing per resize, never a second animation loop beside Cubism.
export function nightSea(canvas: HTMLCanvasElement) {
  let pending = 0;
  function paint() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(devicePixelRatio || 1, 1.6, 2300 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const c = canvas.getContext("2d");
    if (!c) return;
    // Coordinates in CSS pixels. Keep the moon outside the portrait even on a phone.
    c.scale(scale, scale);
    const w = width,
      h = height,
      horizon = h * 0.6,
      unit = Math.min(w, h);
    const moonX = w * (w < h ? 0.85 : 0.788),
      moonY = h * (w < h ? 0.225 : 0.205),
      r = Math.max(13, unit * 0.038);
    let seed = 4183;
    const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const sky = c.createLinearGradient(0, 0, 0, h);
    for (const [at, color] of [
      [0, "#080e2b"],
      [0.18, "#162e65"],
      [0.38, "#485399"],
      [0.52, "#9b80b4"],
      [0.6, "#efb0ae"],
      [0.603, "#555987"],
      [0.75, "#242f64"],
      [1, "#0b1434"],
    ] as const)
      sky.addColorStop(at, color);
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    function glow(x: number, y: number, size: number, color: string) {
      const g = c!.createRadialGradient(x, y, 0, x, y, size);
      g.addColorStop(0, color);
      g.addColorStop(1, "transparent");
      c!.fillStyle = g;
      c!.fillRect(x - size, y - size, size * 2, size * 2);
    }
    function circle(x: number, y: number, radius: number, color: string) {
      c!.beginPath();
      c!.arc(x, y, radius, 0, Math.PI * 2);
      c!.fillStyle = color;
      c!.fill();
    }
    glow(w * 0.04, h * 0.44, unit * 0.63, "#318dd659");
    glow(moonX, moonY, r * 8, "#92daff51");
    glow(moonX, moonY, r * 2.65, "#ccedff68");
    circle(moonX, moonY, r, "#fff7e4");
    // Broken constellations and diffraction spikes.
    for (let i = 0; i < Math.min(750, w * 0.53); i++) {
      const x = rand() * w,
        y = rand() * h * 0.49,
        b = rand() ** 5;
      if (Math.hypot(x - moonX, y - moonY) < r * 1.4) continue;
      c.globalAlpha = (0.25 + 0.75 * rand()) * (1 - (y / h) * 1.7);
      circle(x, y, 0.38 + b * 1.05, "#edfaff");
      if (b > 0.75) {
        glow(x, y, 6, "#78d6ff9c");
        c.fillStyle = "#c9f6ff";
        c.fillRect(x - 0.48, y - 4, 0.96, 8);
        c.fillRect(x - 2.7, y - 0.5, 5.4, 1);
      }
    }
    c.globalAlpha = 1;
    // Long, ragged banks of lavender cloud. More detail along the lit lower rims.
    for (let i = 0; i < 32; i++) {
      const x = w * rand(),
        baseline = h * (0.24 + rand() * 0.34),
        span = unit * (0.11 + rand() * 0.48);
      if (Math.abs(baseline - moonY) < r * 0.54) continue;
      const rise = span * (0.02 + rand() * 0.075);
      c.beginPath();
      for (let j = 0; j <= 100; j++) {
        const t = j / 100;
        const wave = 0.5 + 0.19 * Math.sin(t * 17 + i) + 0.1 * Math.cos(t * 42) + rand() * 0.09;
        c.lineTo(
          x + (t - 0.5) * span,
          baseline - t * rise * 0.5 - rise * wave * Math.sin(t * Math.PI),
        );
      }
      c.lineTo(x - span * 0.5, baseline);
      c.fillStyle = baseline > h * 0.45 ? "#ffe6e02b" : "#a8b4ef28";
      c.fill();
    }
    for (let layer = 0; layer < 3; layer++) {
      c.fillStyle = ["#685c95", "#45447c", "#262956"][layer];
      c.beginPath();
      c.moveTo(0, horizon);
      for (let x = 0; x <= w + 3; x += 3) {
        const slope = Math.abs(x / w - 0.62);
        const ridge =
          Math.sin(x * 0.012 + layer * 4) +
          Math.sin(x * 0.027 + layer) * 0.52 +
          Math.cos(x * 0.068) * 0.22;
        c.lineTo(
          x,
          horizon - unit * (slope * (0.22 - layer * 0.059 + ridge * 0.03) + 0.006 * rand()),
        );
      }
      c.lineTo(w, horizon);
      c.fill();
    }
    // The shore leaves an opening under the moon. Each window has its own reflection.
    for (let x = 0; x < w;) {
      const far = Math.abs(x / w - 0.68);
      const bw = 2 + rand() * unit * 0.026,
        bh = unit * (0.006 + far * rand() * 0.09);
      c.fillStyle = rand() < 0.4 ? "#222451" : "#191f48";
      c.fillRect(x, horizon - bh, bw + 1, bh + 1);
      if (rand() < 0.1) c.fillRect(x + bw * 0.5, horizon - bh * 1.4, 1, bh * 0.43);
      for (let a = x + 1; a < x + bw - 1; a += 3.6) {
        for (let y = horizon - bh + 1; y < horizon - 1; y += 3.5) {
          if (rand() > 0.37) continue;
          c.fillStyle = rand() < 0.75 ? "#ffce94c9" : "#a0e1ffbd";
          c.fillRect(a, y, 1.4, 1.2);
        }
      }
      if (rand() < 0.6) {
        const light = rand() < 0.65 ? "#ffcd90" : "#96daff";
        glow(x, horizon - 1, 7, light + "9c");
        circle(x, horizon - 1, 1.1, light);
        for (let j = 0; j < 14; j++) {
          const dy = rand() ** 2 * unit * 0.14;
          c.fillStyle = light + "55";
          c.fillRect(
            x - 1.8 + dy * (rand() - 0.5) * 0.13,
            horizon + dy,
            1 + rand() * 4,
            rand() * 1.35,
          );
        }
      }
      x += bw;
    }
    for (let i = 0; i < 1600; i++) {
      const x = rand() * w,
        depth = rand(),
        y = horizon + depth * h * 0.38;
      const silver = Math.abs(x - moonX) < unit * (0.018 + depth * 0.15) * rand();
      c.fillStyle = silver ? "#ffebe495" : i % 2 ? "#8badec31" : "#141c5040";
      c.fillRect(x, y, rand() * (4 + depth * 23), 0.4 + depth * 1.35);
    }
    // Silhouetted rail and distant lights, below the portrait.
    const rail = h * 0.77;
    c.fillStyle = "#111735";
    c.fillRect(0, rail, w, 6);
    c.fillRect(0, rail + unit * 0.08, w, 2);
    c.fillStyle = "#9e94ce";
    c.fillRect(0, rail, w, 1);
    for (let x = unit * 0.08; x < w; x += Math.max(76, unit * 0.25)) {
      c.fillStyle = "#121731";
      c.fillRect(x, rail + 3, 6, h - rail);
    }
  }
  const fit = new ResizeObserver(() => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(paint);
  });
  fit.observe(canvas);
  paint();
  return () => {
    fit.disconnect();
    cancelAnimationFrame(pending);
  };
}
