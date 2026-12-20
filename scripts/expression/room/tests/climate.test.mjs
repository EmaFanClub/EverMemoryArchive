import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  climateSnapshot,
  climateRequest,
  nightSnapshot,
  rhythmSnapshot,
} from "../scene/entry.mjs";
import { airStep, climate, change, comfort } from "../scene/climate-model.mjs";
import { laundry, dry } from "../scene/laundry-model.mjs";
import { startRehearsal, exitRehearsal } from "../scene/rehearsal.mjs";
import { fanMix, blower } from "../scene/climate-sound.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const values = (mode = "cool", setting = 24, fan = "high", wind = "swing", timer = 0) => ({
  mode,
  setting,
  fan,
  wind,
  timer,
});
const run = (s, seconds) => {
  for (let i = 0; i < seconds * 10; i++) airStep(s, 0.1);
};
function room() {
  const s = initial(),
    send = (k) => perform(s, k);
  climate(s);
  function frame(x = 0) {
    step(s, { x, z: 0 }, cfg, 1 / 30);
  }
  function until(ok) {
    for (let i = 0; i < 3000; i++) {
      frame();
      if (ok()) return;
    }
    assert.fail(JSON.stringify([s.climate, s.climateNote, s.places?.roles]));
  }
  return { s, frame, until, send };
}
for (const j of [0, 1]) {
  test("climate: physical button, airflow tail and opposite operator " + j, () => {
    const { s, send, until, frame } = room(),
      c = s.climate;
    send("climate:apply:" + j + ":cool:24:high:swing:0");
    assert.equal(c.job.phase, "walk");
    frame();
    assert.equal(rhythmSnapshot(s).people[j].id, "climate");
    until(() => c.job?.phase === "press" && c.job.t > 1);
    assert.equal(c.power, false);
    assert.equal(c.flow, 0);
    const w = j ? s.a : s.p;
    assert(Math.hypot(w.x - 2.535, w.z - 4.006) < 0.037);
    until(() => c.power);
    assert.equal(c.by, j);
    assert.equal(c.temperature, 28.5);
    until(() => !c.job);
    assert(c.flow > 0.8 && c.blade > 0 && c.compressor);
    assert(c.temperature < 28.5 && c.temperature > 24 && c.humidity < 72);
    const copy = climateSnapshot(s);
    copy.people[0].area = "x";
    assert.notEqual(climateSnapshot(s).people[0].area, "x");
    send("climate:off:" + (1 - j));
    assert(c.power);
    until(() => !c.power);
    assert.equal(c.by, 1 - j);
    assert(c.flow > 0 && c.blade > 0 && !c.compressor);
    until(() => !c.job && c.flow === 0 && c.blade === 0);
    assert(c.temperature > 24 && c.temperature < 28.5);
  });
  test("climate: sleeping peer is not woken or reassigned " + j, () => {
    const { s, send, until } = room();
    const peer = () => nightSnapshot(s)?.people[1 - j];
    send("activity:task:" + (1 - j) + ":sleep");
    until(() => peer()?.asleep);
    const serial = peer().serial;
    send("climate:on:" + j);
    assert(s.climate.job);
    until(() => !s.climate.job);
    assert.equal(s.climate.by, j);
    assert(peer().asleep && peer().serial === serial);
  });
  test("climate: an independent book stays open " + j, () => {
    const { s, send, until } = room();
    send("activity:go:" + (1 - j) + ":sofa");
    until(() => s.places?.roles[1 - j].seat === "sofa" && s.places.active < 0);
    send("activity:task:" + (1 - j) + ":read");
    const book = () => s.activities?.actors[1 - j].book;
    until(() => book()?.open === 1 && !book().newLines);
    send("climate:on:" + (1 - j));
    assert.equal(s.climate.job, null);
    send("climate:on:" + j);
    assert(s.climate.job);
    send("activity:next:" + (1 - j));
    until(() => !s.climate.job);
    assert.equal(s.climate.by, j);
    assert.equal(book().page, 1);
    assert.equal(book().open, 1);
  });
}
test("climate: cancellation before vs after actual contact; no toggle by movement", () => {
  for (const pressed of [false, true]) {
    const { s, send, until, frame } = room();
    send("climate:on:0");
    until(() => s.climate.job?.phase === "press" && s.climate.job.done === pressed);
    frame(1);
    assert.equal(s.climate.job, null);
    assert.equal(s.climate.power, pressed);
  }
  const { s, send, frame } = room();
  send("climate:on:1");
  send("climate:stop");
  for (let i = 0; i < 360; i++) frame();
  assert(!s.climate.job && !s.climate.power);
});
test("climate: invalid commands, statements, questions and simultaneous claims", () => {
  const { s, send } = room();
  for (const text of [
    "别开空调",
    "好热",
    "你说过要开空调",
    "开空调吗",
    "我想开空调",
    "空调调到60度",
  ])
    assert(!climateRequest(text));
  assert.equal(climateRequest("你去把空调调到24度。"), "climate:set:1:24");
  assert.equal(climateRequest("我去关空调"), "climate:off:0");
  for (const token of [
    "apply:1:fan:30:low:unknown:0",
    "apply:1:__proto__:24:high:swing:1",
    "apply:1:heat:17:auto:avoid:1",
    "apply:1:dry:24:high:direct:-1",
    "set:0:NaN",
    "on:2",
    "on:0:x",
  ])
    send("climate:" + token);
  assert(!s.climate.job);
  send("climate:on:1");
  send("climate:off:0");
  send("laundry:wash:0:towel");
  assert.equal(s.climate.job.maker, 1);
  assert(!s.laundry?.job);
});
test("climate: thermostat, dry and heating; fan-only never cools the room", () => {
  const s = initial(),
    c = climate(s);
  change(s, values("fan"), 0);
  run(s, 60);
  assert.equal(c.temperature, 28.5);
  assert.equal(c.humidity, 72);
  assert(!c.compressor);
  change(s, values("dry"), 1);
  run(s, 150);
  assert(c.humidity < 57 && c.flow <= 0.5 && c.temperature > 26);
  change(s, values("heat", 30), 1);
  run(s, 180);
  assert(c.temperature > 29.4 && c.temperature < 30.1);
  change(s, values(), 0);
  run(s, 400);
  assert(Math.abs(c.temperature - 24) < 0.6);
  const old = c.temperature;
  change(s, null, 1);
  run(s, 55);
  assert(c.temperature > old && c.temperature < 28.5);
});
test("climate: timer counts room seconds, does not keep a reservation or restart", () => {
  const s = initial(),
    c = climate(s);
  change(s, values("cool", 25, "low", "avoid", 1), 0);
  run(s, 59);
  assert(c.power && c.remaining > 0 && !c.job);
  run(s, 2);
  assert(!c.power && !c.compressor && !c.remaining);
  run(s, 240);
  assert(!c.power && !c.flow && !c.blade && !c.job);
});
test("climate: the jet crosses the bed, not the balcony or the bathroom", () => {
  const s = initial();
  Object.assign(s.p, { x: 4.55, z: 3.37 });
  Object.assign(s.a, { x: 6.3, z: 3.37 });
  change(s, values("fan", 24, "high", "direct"), 0);
  run(s, 12);
  const [bed, porch] = climateSnapshot(s).people;
  assert(bed.draft && bed.area === "床上");
  assert(porch.area === "阳台" && !porch.breeze);
  change(s, values("fan", 24, "high", "avoid"), 0);
  run(s, 12);
  assert(!comfort(s, 0).draft && comfort(s, 0).apparent > bed.apparent + 1);
  assert.deepEqual(comfort(s, 1), porch);
  Object.assign(s.a, { x: 0.6, z: 6 });
  s.night = { slots: [null, { id: "wash", phase: "doing" }] };
  s.meal = { phase: "simmer" };
  run(s, 15);
  assert(comfort(s, 1).humidity > s.climate.humidity + 10 && !comfort(s, 1).breeze);
  assert(s.climate.temperature > 28.5 && s.climate.humidity > 72);
  Object.assign(s.p, { x: 3.45, z: 5.7 });
  assert(comfort(s, 0).temperature > s.climate.temperature + 1);
});
test("climate: indoor cloth benefits from dryer air, balcony cloth is unchanged", () => {
  const s = initial(),
    l = laundry(s);
  l.items.towel.at = "line";
  l.items.towel.wet = l.items.kitchen.wet = 1;
  const b = structuredClone(l);
  change(s, values("dry"), 0);
  run(s, 60);
  dry(l, 25, s.climate);
  dry(b, 25);
  assert.equal(l.items.towel.wet, b.items.towel.wet);
  assert(l.items.kitchen.wet < b.items.kitchen.wet);
});
test("climate: remember applied preset only; rehearsal does not write or replace it", () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    map = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => map.get(k), setItem: (k, v) => map.set(k, v) },
  });
  try {
    const s = initial();
    change(s, values("heat", 27, "low", "avoid", 30), 1);
    const setting = map.get("hd0.climate.v1");
    assert.deepEqual(JSON.parse(setting), values("heat", 27, "low", "avoid", 30));
    assert(startRehearsal(s, "climate"));
    assert.equal(climate(s).setting, 25);
    change(s, values(), 0);
    assert.equal(map.get("hd0.climate.v1"), setting);
    exitRehearsal(s);
    assert(s.climate.power && s.climate.remaining === 1800 && s.climate.setting === 27);
    const fresh = climate(initial());
    assert(!fresh.power && !fresh.job && !fresh.remaining && fresh.setting === 27);
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete globalThis.localStorage;
  }
});
test("climate: finite audio, attenuation, fan speed, silent shutdown, source teardown", () => {
  const cam = (x) => ({ position: { x, y: 2.25, z: -3.4 } }),
    c = { flow: 1, compressor: true };
  const high = fanMix(c, cam(0.4)),
    low = fanMix({ flow: 0.32 }, cam(0.4));
  assert(
    high.volume > low.volume && high.filter > low.filter && high.volume > fanMix(c, cam(6)).volume,
  );
  let starts = 0,
    stops = 0;
  const a = new Float32Array(1024),
    param = () => ({
      setTargetAtTime(x) {
        assert(Number.isFinite(x));
        this.value = x;
      },
    });
  const node = () => ({
    connect() {},
    disconnect() {},
    start() {
      starts++;
    },
    stop() {
      stops++;
    },
    gain: param(),
    Q: param(),
    frequency: param(),
    pan: param(),
  });
  const player = blower({
    createBufferSource: node,
    createOscillator: node,
    createBiquadFilter: node,
    createGain: node,
    createStereoPanner: node,
    createBuffer: () => ({ getChannelData: () => a }),
    sampleRate: 44100,
    currentTime: 0,
  });
  player.mix(high);
  player.mix(low);
  player.mix(fanMix(null));
  player.stop();
  assert.equal(starts, 2);
  assert.equal(stops, 2);
  assert.equal(fanMix(null).volume, 0);
  assert(a.every((n) => Math.abs(n) <= 1) && a.some((n) => Math.abs(n) > 0.8));
});

test("climate: both operators reach the panel from a seat, bed, entrance, balcony or bathroom", () => {
  const areas = {
    sofa: "沙发",
    desk: "书桌",
    bed: "床上",
    Entry: "玄关",
    Balcony: "阳台",
    Shower: "卫浴",
  };
  for (const j of [0, 1])
    for (const [from, label] of Object.entries(areas)) {
      const { s, send, frame, until } = room();
      send(/^[A-Z]/.test(from) ? (j ? "her" : "my") + from : "activity:go:" + j + ":" + from);
      for (let i = 0; i < 650; i++) frame();
      assert.equal(comfort(s, j).area, label);
      send("climate:apply:" + j + ":heat:29:auto:avoid:0");
      until(() => s.climate.job?.phase === "press");
      until(() => !s.climate.job);
      assert(
        s.climate.power &&
          s.climate.by === j &&
          s.climate.setting === 29 &&
          s.climate.temperature > 28.5,
      );
    }
});
