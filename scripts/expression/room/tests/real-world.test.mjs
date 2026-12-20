import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "three";
import {
  applyRealWorld,
  initial,
  step,
  realWorldSnapshot,
  climateSnapshot,
  setRoomRate,
} from "../scene/entry.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
import { roomReality, openReality } from "../server/real-world.mjs";
import { roomFeed } from "../client/reality.mjs";
import { atmosphere, daylight } from "../client/atmosphere.mjs";
import { laundry, linens, rate } from "../scene/laundry-model.mjs";

const all = ["time", "weather", "outdoor"],
  cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (permit = all) => ({
  connected: true,
  permissions: Object.fromEntries(all.map((k) => [k, permit.includes(k) ? "granted" : "denied"])),
  data: {
    time: { date: "2026-12-17", time: "08:40", zone: "hidden" },
    weather: { condition: "snow", source: "manual" },
    outdoor: { temperature: 4, humidity: 65, source: "manual", city: "hidden" },
    location: { secret: "hidden" },
  },
});
const wait = () => new Promise((r) => setImmediate(r));
test("reality: disabled by default, host binds the world, room cannot approve", async () => {
  assert.equal(await openReality(false), null);
  assert.equal(roomReality(null, { op: "read" }).connected, false);
  let received;
  const port = { request: (...args) => (received = args) };
  roomReality(port, {
    op: "request",
    world: "other",
    fields: ["time"],
    action: "allow",
    purpose: "untrusted",
  });
  assert.deepEqual(received[0], ["time"]);
  assert(!received.includes("other") && !received.includes("untrusted"));
  assert.throws(() => roomReality(port, { op: "allow", scope: "weather" }));
});
test("reality: explicit projections only, revocation and invalid frames clear prior readings", () => {
  const s = initial();
  applyRealWorld(s, frame(["time"]));
  assert.deepEqual(realWorldSnapshot(s).data, { time: { date: "2026-12-17", time: "08:40" } });
  applyRealWorld(s, frame());
  assert(!JSON.stringify(s.realWorld).includes("hidden"));
  const bad = frame();
  bad.data.weather.condition = "constructor";
  bad.data.outdoor.humidity = NaN;
  bad.data.time.time = "24:00";
  applyRealWorld(s, bad);
  assert.deepEqual(realWorldSnapshot(s).data, {});
  applyRealWorld(s, frame());
  applyRealWorld(s, null);
  assert(!realWorldSnapshot(s).connected);
});
test("reality: ambient coupling is gradual and rain affects the line, not a dry towel indoors", () => {
  const s = initial(),
    base = climateSnapshot(s);
  Object.assign(s.p, { x: 6.3, z: 2.54 });
  const l = laundry(s);
  l.items.towel.at = "line";
  applyRealWorld(s, frame());
  assert.equal(climateSnapshot(s).temperature, base.temperature);
  assert.equal(climateSnapshot(s).people[0].temperature, 4);
  assert(rate(l, linens[0], null, s.realWorld.data) < rate(l, linens[0]));
  assert.equal(rate(l, linens[1], null, s.realWorld.data), rate(l, linens[1]));
  setRoomRate(s, 8);
  for (let i = 0; i < 160; i++) step(s, { x: 0, z: 0 }, cfg, 1 / 30);
  assert(s.now > 30 && s.climate.temperature < 28.5 && s.climate.temperature > 26);
  assert.equal(s.realWorld.data.time.time, "08:40");
  assert(!s.climate.job && !s.climate.power);
  applyRealWorld(s, frame([]));
  assert.equal(climateSnapshot(s).people[0].temperature, 27);
});
test("reality: isolated rehearsal does not see settings or restore an expired grant", () => {
  const s = initial();
  applyRealWorld(s, frame());
  assert(startRehearsal(s, "climate"));
  assert.deepEqual(realWorldSnapshot(s).data, {});
  applyRealWorld(s, frame([]));
  exitRehearsal(s);
  assert.deepEqual(realWorldSnapshot(s).data, {});
});
test("reality: slow or suspended connections forget data, old completions cannot repopulate it", async () => {
  let t = 0,
    last,
    resolve;
  const feed = roomFeed(
    () => new Promise((r) => (resolve = r)),
    (v) => (last = v),
    () => t,
  );
  feed.start();
  resolve(frame());
  await wait();
  assert(last.connected);
  t = 2200;
  feed.tick();
  t = 8100;
  feed.tick();
  assert.equal(last, null);
  feed.suspend();
  resolve(frame());
  await wait();
  assert.equal(last, null);
  feed.restore();
  assert.equal(last, null);
});
test("reality: day and snow, then fog and clear; lamps are untouched and fallback is HD0 night rain", () => {
  const scene = new T.Scene(),
    city = new T.Group(),
    sky = new T.HemisphereLight(),
    sun = new T.DirectionalLight(),
    rain = new T.LineSegments(),
    lights = new T.Points(),
    lamp = new T.PointLight();
  scene.background = new T.Color(0x233963);
  scene.fog = new T.FogExp2(0x243673, 0.0033);
  scene.add(lamp);
  const tick = atmosphere(scene, city, sky, sun, rain, lights),
    snow = scene.children.at(-1);
  assert.equal(daylight({ time: "23:22" }), 0);
  tick(1, frame().data);
  assert(!rain.visible && snow.visible);
  assert(sky.intensity > 1.4);
  tick(2, { weather: { condition: "fog" } });
  assert(scene.fog.density > 0.04);
  tick(3, { weather: { condition: "clear" } });
  assert(!snow.visible && !rain.visible);
  tick(4);
  assert(rain.visible && !snow.visible);
  assert.equal(sky.intensity, 0.96);
  assert.equal(lamp.intensity, 1);
  assert.equal(scene.background.getHex(), 0x233963);
});
