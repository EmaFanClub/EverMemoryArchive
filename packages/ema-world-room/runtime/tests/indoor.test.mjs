import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import {
  initial,
  applyRealWorld,
  realWorldSnapshot,
  setWindowPreview,
  indoorSnapshot,
  setCurtains,
  perform,
} from "../scene/entry.mjs";
import { tickCurtains } from "../scene/indoor.mjs";
import { rainLayer, rainPlayer } from "../scene/rain-bed.mjs";
import { curtainMesh } from "../rig/drapery.mjs";
import { makeInterior } from "../rig/indoor-light.mjs";
const time = { date: "2026-12-18", time: "12:30" };
const sky = (condition, clock = "12:30") => ({
  connected: true,
  permissions: { time: "granted", weather: "granted" },
  data: { time: { ...time, time: clock }, weather: { condition, source: "manual" } },
});
function settle(s, n = 180) {
  for (let i = 0; i < n; i++) tickCurtains(s, 1 / 60);
  return indoorSnapshot(s);
}
const view = (x, z = -1.2, right = 1) => ({
  position: { x, y: 1.2, z },
  matrixWorld: { elements: [right, 0, 0] },
});
test("clock, cover, manual curtains, rain and direct light use one projection", () => {
  const s = initial();
  applyRealWorld(s, sky("clear"));
  const noon = indoorSnapshot(s);
  assert.equal(noon.beam, 1);
  assert.equal(noon.rain.volume, 0);
  applyRealWorld(s, sky("clear", "06:20"));
  const morning = indoorSnapshot(s);
  applyRealWorld(s, sky("clear", "18:40"));
  const dusk = indoorSnapshot(s);
  assert.ok(morning.azimuth < 0 && dusk.azimuth > 0 && morning.heat > 0 && dusk.heat > 0);
  for (const w of ["fog", "cloudy", "snow", "storm", "rain"]) {
    applyRealWorld(s, sky(w));
    const a = indoorSnapshot(s);
    assert.ok(a.beam < noon.beam);
    assert.equal(a.rain.volume > 0, ["storm", "rain"].includes(w));
  }
  applyRealWorld(s, sky("clear", "00:00"));
  assert.equal(indoorSnapshot(s).beam, 0);
  applyRealWorld(s, {
    connected: true,
    permissions: { time: "granted", weather: "revoked" },
    data: sky("storm").data,
  });
  assert.equal(indoorSnapshot(s).rain.volume, 0);
  applyRealWorld(s, { connected: false });
  assert.ok(indoorSnapshot(s).rain.volume > 0);
});
test("preview allows direction and opening changes but keeps the live preferences and readings", () => {
  const s = initial();
  perform(s, "home:curtain:half");
  applyRealWorld(s, sky("cloudy"));
  settle(s);
  assert.equal(s.curtains, 0.5);
  setWindowPreview(s, { time: "23:10", condition: "storm" });
  setCurtains(s, "closed");
  assert.equal(settle(s).gap, 0);
  applyRealWorld(s, sky("snow", "06:20"));
  setWindowPreview(s, { time: "13:00", condition: "clear" });
  assert.equal(indoorSnapshot(s).target, 0);
  assert.deepEqual(realWorldSnapshot(s), sky("snow", "06:20"));
  setWindowPreview(s, null);
  const present = settle(s);
  assert.equal(present.gap, 0.5);
  assert.equal(present.weather, "snow");
  assert.equal(s.previewCurtains, undefined);
  assert.equal(s.mode, "game");
  for (const v of [-2, 1.1, NaN, null, {}, false, "wrong"]) assert.equal(setCurtains(s, v), false);
  s.rehearsal = { home: {} };
  assert.equal(setCurtains(s, 1), false);
});
test("the rail leads the hem and either person may use the balcony without resetting manual mode", () => {
  const s = initial();
  setCurtains(s, "closed");
  tickCurtains(s, 1 / 60);
  assert.ok(s.drape.rail < s.drape.hem && s.drape.rail > 0);
  assert.equal(settle(s).gap, 0);
  for (const who of ["p", "a"]) {
    const old = s[who];
    s[who] = { x: 5.53, z: 1.1 };
    const through = settle(s, 55);
    assert.ok(through.pass && through.gap > 0.99);
    assert.equal(through.target, 0);
    s[who] = { x: 5.36, z: 3.41 };
    assert.equal(settle(s).gap, 0);
    s[who] = old;
  }
  perform(s, "home:curtain:auto");
  assert.equal(settle(s).mode, "auto");
});
test("near a window the rain is brighter and follows the camera; outside is not muffled", () => {
  const s = initial();
  applyRealWorld(s, sky("storm"));
  setCurtains(s, 1);
  const mix = (x) => indoorSnapshot(s, view(x)).rain;
  const near = mix(5.3),
    far = mix(1),
    out = mix(6);
  assert.ok(near.volume > far.volume && near.cutoff > far.cutoff && near.thunder > 0);
  assert.ok(near.pan > 0 && indoorSnapshot(s, view(5.3, -1.2, -1)).rain.pan < 0);
  setCurtains(s, 0);
  assert.deepEqual(mix(6), out);
  const closed = mix(5.3);
  assert.ok(closed.volume < near.volume && closed.cutoff < near.cutoff * 0.4);
  setCurtains(s, 1);
  applyRealWorld(s, sky("rain"));
  const wet = mix(5.3);
  assert.ok(wet.volume < near.volume && wet.thunder === 0);
  applyRealWorld(s, sky("rain", "02:00"));
  assert.ok(mix(5.3).volume < wet.volume);
});
test("all three stereo layers contain finite, decorrelated samples with different periods", () => {
  const periods = new Set();
  for (let k = 0; k < 3; k++) {
    const a = rainLayer(k, 0),
      b = rainLayer(k, 1);
    let sum = 0,
      diff = 0,
      mean = 0;
    for (let i = 0; i < a.length; i++) {
      sum += a[i] ** 2;
      mean += a[i];
      diff += (a[i] - b[i]) ** 2;
    }
    assert.ok(sum / a.length > 0.0001 && sum / a.length < 0.12);
    assert.ok(Math.abs(mean / a.length) < 0.005 && diff > sum * 0.8);
    periods.add(a.length);
  }
  assert.equal(periods.size, 3);
});
test("rain mix uses wall time, fades to zero and releases all sources exactly once", () => {
  let started = 0,
    stopped = 0,
    disconnected = 0;
  const changes = [];
  const param = () => ({ setTargetAtTime: (...a) => changes.push(a) });
  const node = () => ({
    pan: param(),
    Q: param(),
    gain: param(),
    frequency: param(),
    connect() {},
    disconnect() {
      disconnected++;
    },
    start() {
      started++;
    },
    stop() {
      stopped++;
    },
    getFloatTimeDomainData(out) {
      out.fill(0.25);
    },
  });
  const c = {
    currentTime: 1.1,
    destination: {},
    createGain: node,
    createStereoPanner: node,
    createBufferSource: node,
    createBiquadFilter: node,
    createAnalyser: node,
    createBuffer: () => ({ copyToChannel() {} }),
  };
  const a = rainPlayer(c);
  a.mix(indoorSnapshot(initial()).rain, 0.6);
  assert.equal(started, 3);
  assert.equal(a.level(), 0.25);
  assert.ok(changes[0][0] > 0);
  a.quiet();
  assert.equal(changes.at(-1)[0], 0);
  assert.ok(changes.every((t) => t[1] === 1.1 && t[2] > 0));
  a.stop();
  a.stop();
  assert.equal(stopped, 3);
  assert.equal(disconnected, 10);
});
function gathered() {
  const g = new T.BufferGeometry();
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute([5.517, 0.02, -3.74, 0.595, 2.38, -0.12, 5.05, 2.38, -0.12], 3),
  );
  g.setAttribute("normal", new T.Float32BufferAttribute([1, 0, 0, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute("uv", new T.Float32BufferAttribute([1, 0, 1, 0, 1, 0], 2));
  const m = new T.Mesh(g, new T.MeshLambertMaterial());
  m.material.name = "M_Curtain";
  return m;
}
test("all three native curtain runs deform independently without editing the source buffer", () => {
  const a = gathered(),
    old = a.geometry.attributes.position.array.slice(),
    cloth = curtainMesh(a);
  cloth.draw({ rail: 0, hem: 0 });
  const pos = cloth.mesh.geometry.attributes.position;
  assert.ok(Math.abs(pos.getZ(0) + 0.13) < 0.002);
  assert.ok(pos.getX(1) > pos.getX(2) && pos.getX(1) - pos.getX(2) < 0.04);
  assert.deepEqual(a.geometry.attributes.position.array, old);
  cloth.draw({ rail: 1, hem: 1 });
  assert.deepEqual(pos.array, old);
  cloth.dispose();
});
test("hot unmount restores lamp state, curtain mesh, scene callbacks and original shaders", () => {
  const room = new T.Group(),
    scene = new T.Scene(),
    stage = new T.Group(),
    a = gathered();
  const mat = new T.MeshLambertMaterial();
  mat.name = "M_Oak";
  const compile = mat.onBeforeCompile;
  const sun = new T.DirectionalLight(),
    sky = new T.HemisphereLight(),
    lamp = new T.PointLight();
  lamp.intensity = 1.2;
  sun.intensity = 2;
  sky.intensity = 1;
  room.name = "HD0";
  room.add(a, new T.Mesh(new T.BoxGeometry(), mat));
  const render = makeInterior(stage),
    s = initial();
  setCurtains(s, 0);
  const prev = scene.onBeforeRender,
    after = scene.onAfterRender;
  render(s);
  assert.equal(stage.children.length, 0);
  scene.add(stage, room, sun, sky, lamp);
  render(s);
  assert.equal(a.visible, false);
  assert.equal(stage.children.length, 1);
  const shader = { ...T.ShaderLib.lambert, uniforms: {} };
  mat.onBeforeCompile(shader);
  assert.ok(shader.fragmentShader.includes("hdLit"));
  assert.ok(shader.vertexShader.includes("hdAt="));
  scene.onBeforeRender();
  assert.ok(sun.intensity < 1 && sky.intensity < 1);
  assert.equal(lamp.intensity, 1.2);
  scene.onAfterRender();
  assert.equal(sun.intensity, 2);
  assert.equal(sky.intensity, 1);
  scene.remove(stage);
  assert.equal(a.visible, true);
  assert.equal(compile, mat.onBeforeCompile);
  assert.equal(scene.onBeforeRender, prev);
  assert.equal(scene.onAfterRender, after);
  scene.add(stage);
  render(s);
  assert.equal(stage.children.length, 1);
  scene.remove(stage);
});
