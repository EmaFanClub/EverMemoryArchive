import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import {
  applyRealWorld,
  initial,
  windowOutlook,
  realWorldSnapshot,
  setRoomRate,
} from "../scene/entry.mjs";
import { atmosphere } from "../client/atmosphere.mjs";
import { skyColors } from "../rig/sky-paint.mjs";
import { createWindow } from "../rig/window.mjs";
const projection = (clock, condition, date = "2026-12-18") => ({
  time: clock ? { time: clock, date } : undefined,
  weather: condition ? { condition, source: "manual" } : undefined,
});
function room() {
  const scene = new T.Scene(),
    city = new T.Group(),
    hemi = new T.HemisphereLight(),
    sun = new T.DirectionalLight(),
    rain = new T.LineSegments(),
    lights = new T.Points(),
    lamp = new T.PointLight();
  sun.position.set(4, 5, 1);
  lamp.intensity = 1.224;
  scene.background = new T.Color(0x233963);
  scene.fog = new T.FogExp2(0x243673, 0.0033);
  scene.add(lamp);
  const tick = atmosphere(scene, city, hemi, sun, rain, lights);
  return { scene, hemi, sun, rain, lights, lamp, tick, snow: scene.children.at(-1) };
}
test("window: one authorized minute drives local daylight, not 8x debug time", () => {
  const s = initial();
  const f = {
    connected: true,
    permissions: { time: "granted", weather: "pending" },
    data: projection("08:40", "storm"),
  };
  applyRealWorld(s, f);
  setRoomRate(s, 8);
  const v = windowOutlook(realWorldSnapshot(s).data);
  assert.equal(v.caption, "上午 · 08:40");
  assert.equal(v.condition, null);
  assert.equal(v.rain, false);
  s.now += 3600 * 13;
  assert.deepEqual(windowOutlook(realWorldSnapshot(s).data), v);
  f.permissions.time = "revoked";
  f.permissions.weather = "granted";
  applyRealWorld(s, f);
  const cloud = windowOutlook(realWorldSnapshot(s).data);
  assert.equal(cloud.caption, "雷雨");
  assert.equal(cloud.day, 0);
  assert.equal(cloud.date, null);
  assert.equal(cloud.clock, null);
});
test("window: day phases and midnight use the authorized date and time only", () => {
  for (const [clock, phase] of [
    ["00:00", "深夜"],
    ["06:30", "清晨"],
    ["08:40", "上午"],
    ["12:30", "正午"],
    ["16:46", "午后"],
    ["18:30", "傍晚"],
    ["20:20", "入夜"],
    ["23:59", "深夜"],
  ]) {
    assert.equal(windowOutlook(projection(clock, "clear")).phase, phase);
  }
  const next = windowOutlook(projection("00:00", "rain", "2026-12-19"));
  assert.equal(next.date, "2026-12-19");
  assert.equal(next.clock, "00:00");
  assert.equal(next.day, 0);
  assert.equal(windowOutlook(projection("24:00", "unknown")).active, false);
  assert.equal(windowOutlook(projection(["12:00"], ["clear"])).active, false);
});
test("window: only actual weather produces rain during clock sync; revocation restores original simulation and lamps", () => {
  const { rain, tick, hemi, lamp, sun, scene, snow } = room();
  tick(0, projection("13:00"));
  assert(!rain.visible);
  assert(!snow.visible);
  tick(1, projection("13:00", "snow"));
  assert(snow.visible && !rain.visible);
  tick(2, projection("13:00", "rain"));
  assert(!snow.visible && rain.visible);
  const lightRain = rain.material.opacity;
  tick(3, projection("13:00", "storm"));
  assert(rain.material.opacity > lightRain);
  tick(4, projection(null, "fog"));
  assert(scene.fog.density > 0.04 && !rain.visible);
  tick(5, {});
  assert.deepEqual(sun.position.toArray(), [4, 5, 1]);
  assert(rain.visible && !snow.visible);
  assert.equal(hemi.intensity, 0.96);
  assert.equal(scene.fog.density, 0.0033);
  assert.equal(lamp.intensity, 1.224);
});
test("window: light moves between dawn and dusk; clear, storm and snow are distinguishable at night", () => {
  const { sun, tick } = room();
  const a = projection("06:30", "clear"),
    b = projection("18:30", "clear");
  tick(1, a);
  const east = sun.position.z;
  tick(2, b);
  assert(sun.position.z > east);
  const hue = (p) => skyColors(windowOutlook(p)).join("/");
  assert.notEqual(hue(a), hue(b));
  const hues = new Set(
    ["clear", "storm", "snow", "fog", "rain", "cloudy"].map((k) => hue(projection("22:30", k))),
  );
  assert.equal(hues.size, 6);
});
test("window: mounted clock repaints only on change, masks either field, clears on revoke and resumes on a new grant", () => {
  const old = globalThis.document;
  const labels = [];
  const ctx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    arc() {},
    fill() {},
    scale() {},
    save() {},
    restore() {},
    quadraticCurveTo() {},
    clearRect() {
      labels.length = 0;
    },
    fillText(t) {
      labels.push(t);
    },
  };
  globalThis.document = {
    createElement() {
      return {
        getContext() {
          return { ...ctx, canvas: this };
        },
      };
    },
  };
  try {
    const root = new T.Group(),
      scene = new T.Scene();
    const show = createWindow(root);
    show(projection("06:30", "snow"));
    assert.equal(root.children.length, 0);
    scene.add(root);
    show({});
    assert.equal(root.children.length, 0);
    show(projection("06:30", "snow"));
    const g = root.getObjectByName("HD0.window");
    assert(g.visible);
    assert.deepEqual(labels, ["06:30", "12 / 18    ·    雪"]);
    const texture = g.getObjectByName("HD0.sky").material.map;
    const first = texture.version;
    show(projection("06:30", "snow"));
    assert.equal(texture.version, first);
    show(projection("06:31"));
    assert.equal(texture.version, first + 1);
    assert.deepEqual(labels.slice(-2), ["06:31", "12 / 18"]);
    show(projection(null, "fog"));
    assert.deepEqual(labels.slice(-2), ["雾", "窗  外"]);
    show(undefined);
    assert(!g.visible);
    assert.deepEqual(labels, []);
    show(projection("00:00", "rain", "2026-12-19"));
    assert(g.visible);
    assert.equal(root.children.length, 1);
    assert.deepEqual(labels, ["00:00", "12 / 19    ·    雨"]);
  } finally {
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  }
});

test("clear daylight and snow preserve distant facades, light tiles blend and real fog still obscures them", () => {
  const scene = new T.Scene(),
    city = new T.Group();
  scene.background = new T.Color(0x233963);
  scene.fog = new T.FogExp2(0x243673, 0.0033);
  const pool = new T.Mesh(),
    aviation = new T.Mesh(),
    facade = new T.Mesh();
  pool.material.name = "T_Pool";
  aviation.material.name = "T_Aviation";
  facade.material.name = "C_Office";
  city.add(pool, aviation, facade);
  const tick = atmosphere(
    scene,
    city,
    new T.HemisphereLight(),
    new T.DirectionalLight(),
    new T.LineSegments(),
    new T.Points(),
  );
  const visibility = () => Math.exp(-((scene.fog.density * 200) ** 2));
  tick(1, projection("13:00", "clear"));
  assert(visibility() > 0.5);
  const noon = pool.material.opacity;
  tick(2, projection("13:00", "snow"));
  assert(visibility() > 0.36 && visibility() < 0.5);
  tick(3, projection("20:45", "rain"));
  assert(pool.material.opacity > noon);
  for (const m of [pool.material, aviation.material]) {
    assert.equal(m.blending, T.AdditiveBlending);
    assert(m.transparent && !m.depthWrite && !m.fog);
  }
  assert.equal(facade.material.transparent, false);
  tick(4, projection("09:55", "fog"));
  assert(visibility() < 0.001);
  assert.equal(pool.material.opacity, 0);
});
