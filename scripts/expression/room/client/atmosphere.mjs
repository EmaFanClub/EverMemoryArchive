import * as T from "three";

import { windowOutlook } from "../scene/outlook.mjs";

export function daylight(time) {
  return windowOutlook({ time }).day;
}
export function atmosphere(scene, city, skyLight, sun, precip, lights) {
  const backdrop = scene.background.clone(),
    nightFog = scene.fog.color.clone(),
    density = scene.fog.density;
  const facades = city.children
    .filter((m) => /^C_|^T_/.test(m.material?.name))
    .map((m) => [m.material, m.material.color.clone()]);
  // The street and aircraft light atlases encode light, not opaque tiles.
  // Add just their radiance. Fog on a black texel would turn it into a
  // square of sky colour, so attenuate these lights with the weather below.
  const glows = facades.map(([m]) => m).filter((m) => m.name === "T_Pool" || m.name === "T_Aviation");
  for (const m of glows) {
    m.transparent = true;
    m.depthWrite = false;
    m.blending = T.AdditiveBlending;
    m.fog = false;
    m.forceSinglePass = true;
    m.needsUpdate = true;
  }
  const flakes = new T.Points(
    precip.geometry,
    new T.PointsMaterial({
      color: 0xf0f9ff,
      transparent: true,
      size: 0.018,
      opacity: 0.81,
      depthWrite: false,
    }),
  );
  scene.add(flakes);
  const defaultSun = sun.position.clone();
  let prev,
    mounted = false;
  return (t, data) => {
    if (!mounted || data !== prev) {
      mounted = true;
      prev = data;
      const o = windowOutlook(data);
      const fog = o.condition === "fog",
        storm = o.condition === "storm";
      const day = o.day,
        cover = o.cover;
      const dawn = o.twilight * (1 - cover * 0.67);
      const tint = o.half > 0 ? 0xff9a64 : 0xffc89a;
      const sky = new T.Color(0x8fc9ef)
        .lerp(new T.Color(0xabbac5), cover)
        .lerp(new T.Color(tint), dawn * 0.79);
      if (storm) sky.multiplyScalar(0.59);
      if (o.snow) sky.lerp(new T.Color(0xe1edff), 0.6);
      scene.background.copy(backdrop).lerp(sky, day);
      scene.fog.color.copy(nightFog).lerp(sky, day);
      // Neighbouring towers are 100–250 m away. Exp2 haze of .0103
      // left just 1.4% contrast at 200 m even on a clear afternoon.
      scene.fog.density = fog ? 0.052 : storm ? 0.008 : density + day * (0.00015 + 0.0013 * cover);
      const glow = (1 - 0.96 * day) * (fog ? 0 : storm ? 0.32 : 1);
      for (const m of glows) m.opacity = glow * (m.name === "T_Pool" ? 0.49 : 0.66);
      if (fog) scene.background.copy(scene.fog.color);
      skyLight.color.set(0xa1bdf7).lerp(sky, day);
      skyLight.intensity = 0.96 + day * (0.88 - cover * 0.32);
      sun.color.set(0xb4d8ff).lerp(new T.Color(0xfff4da), day).lerp(new T.Color(tint), dawn);
      sun.intensity = 1.1 + day * (1.05 - cover * 1.18);
      if (o.clock && day > 0) {
        const az = (o.h - 12.5) / 7;
        sun.position.copy(defaultSun).lerp(new T.Vector3(5, 1.6 + 5 * (1 - az * az), az * 5), day);
      } else sun.position.copy(defaultSun);
      for (const [material, base] of facades)
        material.color.copy(base).lerp(sky, day * (material.map?.isTexture ? 0.32 : 0.46));
      lights.material.opacity = 0.68 * (1 - day) * (o.active ? 1 - cover : 1);
      precip.visible = o.rain;
      precip.material.color.set(day > 0.4 ? 0x5284a7 : 0x90c5ff);
      precip.material.opacity = storm ? 0.61 : o.active ? 0.36 : 0.29;
      flakes.visible = o.snow;
    }
    const w = data?.weather?.condition;
    precip.position.y = -((t * (w === "storm" ? 4.1 : 2.4)) % 1.8);
    if (flakes.visible) {
      flakes.position.y = -((t * 0.47) % 1.8);
      flakes.position.z = 0.24 * Math.sin(t * 0.65);
    }
  };
}
