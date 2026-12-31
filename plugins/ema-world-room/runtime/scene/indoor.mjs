import { windowOutlook } from "./outlook.mjs";
import { windowDisplay } from "./window-preview.mjs";

const clamp = (v) => Math.min(1, Math.max(0, v));
const preview = (s) => !!s.windowPreview && windowDisplay(s) === s.windowPreview;
const modes = { open: 1, half: 0.5, closed: 0, auto: "auto" };

export function setCurtains(s, choice) {
  if (s.rehearsal) return false;
  if (typeof choice === "string" && Object.hasOwn(modes, choice)) choice = modes[choice];
  if (choice !== "auto" && (!Number.isFinite(choice) || choice < 0 || choice > 1)) return false;
  s[preview(s) ? "previewCurtains" : "curtains"] = choice;
  return true;
}
export function curtainIntent(s, cue) {
  if (!cue.startsWith("home:curtain:")) return false;
  const value = cue.slice("home:curtain:".length);
  if (Object.hasOwn(modes, value)) setCurtains(s, value);
  return true;
}

// In automatic mode keep a view at night. Move aside for the actual
// balcony passage, then resume the user's setting; do not block navigation.
function setting(s, o) {
  const manual = (preview(s) ? s.previewCurtains : undefined) ?? s.curtains ?? "auto";
  // Actor coordinates use positive floor depth, unlike the camera's negative world Z.
  // Keep clear of the bed at depth 2.29; the portal spans .625 .. 1.58.
  const pass = [s.p, s.a].some((p) => p?.x > 5.02 && p.x < 6.17 && p.z > 0.31 && p.z < 1.91);
  const sunny = o.clock ? 0.62 + 0.38 * o.day : 1;
  const auto = Math.max(
    0.46,
    sunny - ({ storm: 0.23, rain: 0.095, cloudy: 0.025 }[o.condition] ?? 0),
  );
  const target = typeof manual === "number" ? manual : auto;
  return { mode: manual === "auto" ? "auto" : "manual", target, pass, open: pass ? 1 : target };
}

// Once per wall-time step, not once per accelerated simulation tick.
// The rail leads and the hem follows with a small delay.
export function tickCurtains(s, dt) {
  if (s.rehearsal || !(dt > 0)) return;
  const { open, pass } = setting(s, windowOutlook(windowDisplay(s)));
  if (!s.drape && open === 1) return;
  const v = (s.drape ??= { rail: 1, hem: 1 });
  const move = (a, b, rate) => {
    const d = b - a;
    if (Math.abs(d) < 0.00035) return b;
    return (
      a +
      Math.sign(d) * Math.min(Math.abs(d) * (1 - Math.exp(-dt * rate)), dt * (pass ? 2.8 : 1.02))
    );
  };
  v.rail = move(v.rail, open, pass ? 16 : 6.8);
  v.hem = move(v.hem, v.rail, pass ? 20 : 10);
}
export function rainMix(o, opening, camera) {
  const p = camera?.position ?? { x: 3.6, y: 1.2, z: -2.07 };
  const dz = Math.min(-0.48, Math.max(-3.92, p.z)) - p.z;
  const dx = 5.72 - p.x,
    dy = 1.21 - p.y;
  const dist = Math.hypot(dx, dy, dz);
  const side = camera?.matrixWorld?.elements;
  const pan = side
    ? Math.max(
        -0.72,
        Math.min(0.72, (side[0] * dx + side[1] * dy + side[2] * dz) / Math.max(0.1, dist)),
      )
    : 0;
  const outside = p.x > 5.73 && p.z > -4.42;
  const near = outside ? 1 : 1 / (1 + 0.29 * dist);
  const gap = outside ? 1 : opening;
  const storm = o.condition === "storm";
  const strength = storm ? 1 : o.condition === "rain" ? 0.72 : o.rain ? 0.52 : 0;
  const quiet = o.clock && (o.h < 6 || o.h >= 22) ? 0.83 : 1;
  return {
    volume: strength * quiet * (0.27 + 0.73 * near) * (0.43 + 0.57 * gap),
    cutoff: 720 + near * 600 + gap * (1650 + near * 4400),
    pan,
    drops: (0.14 + 0.86 * gap) * near,
    thunder: storm ? 0.75 : 0,
  };
}

// One optical and acoustic state for both the real and preview paths.
// No device clock or additional weather access. Never writes to the feed.
export function indoorSnapshot(s, cam) {
  const o = windowOutlook(windowDisplay(s));
  const v = setting(s, o);
  const rail = s.drape?.rail ?? v.open,
    hem = s.drape?.hem ?? rail;
  const gap = rail * 0.64 + hem * 0.36;
  const direct =
    { clear: 1, cloudy: 0.36, rain: 0.035, snow: 0.085, fog: 0.012, storm: 0 }[o.condition] ?? 0.65;
  const heat = o.twilight * (1 - 0.6 * o.cover);
  const t = o.h === null ? 0 : Math.min(1, Math.max(-1, (o.h - 12.5) / 6.8));
  const beam = gap * direct * Math.min(1, o.day + 0.65 * o.twilight);
  const bounce = (0.12 + 0.88 * gap) * (0.14 + 0.86 * o.day) * (o.snow ? 1.1 : 1 - 0.62 * o.cover);
  const sky = o.snow
    ? 0xd5e8ff
    : o.condition === "storm"
      ? 0x7185ab
      : o.condition === "rain"
        ? 0x93b3ca
        : o.condition === "fog"
          ? 0xc6ced6
          : 0xbbd8f6;
  return {
    ...v,
    rail,
    hem,
    gap,
    beam,
    bounce,
    heat,
    sky,
    day: o.day,
    half: o.half,
    azimuth: t,
    weather: o.condition,
    rain: rainMix(o, gap, cam),
  };
}
