import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial, liveStage, mergeHome, residentPose, perform, step, homePose,
  pointRain, expandRain, chooseRain, offerTurn, scopeFor,
} from "../scene/entry.mjs";
import { nightControls } from "../scene/night-bar.mjs";
import { rainOptions } from "../scene/rain-policy.ts";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const path = ["personal", "carry", "rest"];
const epoch = 1797696200;

function room(asleep = true) {
  const s = initial();
  liveStage(s);
  const f = {
    status: "ready", activity: "resting", age: 0, timing: { at: epoch, seq: 1 },
    habitat: {
      v: 1, at: asleep ? "night" : "sofaWindow", hand: null, revision: 1, layout: 0, vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] }, version: null, page: null,
    },
    home: {
      v: 1, rev: 1, active: asleep ? ["sleep", epoch - 150, epoch + 3600] : null, available: [],
      cups: [0, 0], plates: [0, 0], visitor: [], state: [0, 0, 0, 0, 2, 0],
      plants: [[0, 87], [5, 3], [80, 50], [15, 31]],
    },
  };
  const sync = () => {
    f.timing.seq++;
    f.age = Math.floor(s.now);
    return mergeHome(s, f, residentPose);
  };
  assert.ok(sync());
  const tick = (sec, input = { x: 0, z: 0 }) => {
    for (let n = 0; n < sec * 30; n++) {
      step(s, input, cfg, 1 / 30);
      if (n % 90 === 0) sync();
    }
  };
  const menu = (trail = path) => expandRain(s, pointRain(s), trail);
  const use = (id, trail = path) => {
    const view = menu(trail);
    assert.ok(chooseRain(s, pointRain(s), trail, id, view.token, {
      perform: cmd => perform(s, cmd),
      compose: () => assert.fail("unrequested draft"),
      serve: () => assert.fail("unrequested world write"),
    }));
  };
  return { s, f, tick, sync, menu, use };
}

test("bedside: already resting means join on my own side, not a draft or a simulated pair", () => {
  const { s, tick, menu, use } = room();
  perform(s, "myBedSeat");
  tick(15);
  const job = structuredClone(s.house.dwelling.active);
  assert.equal(s.places.roles[0].seat, "bed");
  const rest = menu();
  assert.equal(rest.choices[0].label, "在她身边睡");
  assert.deepEqual(rest.choices.map(c => c.id), ["alone", "quiet", "rise", "wash"]);
  assert.ok(rest.choices.every(c => !c.scope));
  assert.equal(nightControls(s, 0).items[0].label, "在她身边睡");
  use("alone");
  tick(15);
  const view = homePose(s);
  assert.equal(s.house.local, false);
  assert.equal(s.night.slots[1], null);
  assert.ok(!s.daily && !s.house.pair && !s.house.ask && !s.house.affection);
  assert.equal(view.night.slots[0], s.night.slots[0]);
  assert.deepEqual(view.night.slots.map(q => [q.id, q.phase]), [["sleep", "doing"], ["sleep", "doing"]]);
  assert.ok(view.night.slots[1].time > 175);
  assert.equal(offerTurn(s).view.phase, "blocked");
  assert.equal(scopeFor(s), "none");
  assert.ok(!rainOptions({ kind: "bed" }, { resting: true }).choices.some(c => c.id === "bedSeat"));
  assert.deepEqual(menu().choices.map(c => c.id), ["leave", "water", "wake", "quiet"]);
  assert.ok(menu().choices.every(c => c.scope !== "local"));
  use("leave");
  tick(14);
  assert.ok(!s.night);
  assert.equal(s.house.local, false);
  assert.deepEqual(s.house.dwelling.active, job);
  assert.equal(homePose(s).night.slots[1].phase, "doing");
});

test("bedside: independent clocks survive an actual change of resident activity and phone lift", () => {
  const { s, f, tick, sync, use } = room();
  use("alone");
  tick(23);
  const mine = s.night.slots[0], elapsed = mine.time;
  const time = epoch + Math.floor(s.now);
  f.home.glance = [(time - 3) * 1000, (time + 9) * 1000, 0];
  assert.ok(sync());
  assert.equal(homePose(s).night.slots[1].glance.lift, 1);
  assert.equal(s.night.slots[1], null);
  tick(11);
  assert.equal(homePose(s).night.slots[1].glance, undefined);
  delete f.home.glance;
  f.home.active = null;
  f.habitat.at = "sofaWindow";
  f.habitat.revision++;
  f.home.rev++;
  assert.ok(sync());
  tick(6);
  assert.equal(s.places.roles[1].seat, "sofa");
  assert.equal(homePose(s).night.slots[1], null);
  assert.strictEqual(s.night.slots[0], mine);
  assert.ok(mine.time > elapsed + 16 && mine.phase === "doing");
  assert.equal(s.house.local, false);
  assert.equal(offerTurn(s).view.phase, "blocked");
  tick(.1, { x: 1, z: 0 });
  tick(18);
  assert.ok(!s.night && !s.house.local);
});

test("bedside: bedtime wash, water and return, morning wash run without rewriting her night", () => {
  const { s, tick, use, menu } = room();
  const start = s.house.dwelling.active[1];
  assert.ok(!menu([...path, "wash"]).choices.find(c => c.id === "bedtime").scope);
  use("bedtime", [...path, "wash"]);
  tick(95);
  assert.equal(s.night.slots[0].id, "sleep");
  assert.equal(s.night.slots[0].phase, "doing");
  use("water");
  tick(7);
  assert.equal(s.night.slots[0].phase, "water");
  assert.equal(homePose(s).night.slots[1].id, "sleep");
  tick(88);
  assert.ok(s.objects.waterDone && s.night.slots[0].phase === "doing");
  use("wake");
  tick(87);
  assert.ok(!s.night && !s.house.local);
  assert.equal(s.groomed[0].kind, "morning");
  assert.equal(s.house.dwelling.active[1], start);
  assert.equal(homePose(s).night.slots[1].id, "sleep");
});

test("bedside: active invitation is a draft only; stale, changed or missing evidence does not invite", () => {
  const { s, tick, menu, f, sync } = room(false);
  const card = pointRain(s), token = menu().token;
  let drafts = 0;
  const ports = { compose: () => drafts++ };
  assert.ok(chooseRain(s, card, path, "invite", token, ports));
  assert.equal(drafts, 1);
  assert.ok(!s.night && !s.house.local);
  f.home.active = ["sleep", epoch - 10, epoch + 42];
  f.habitat.at = "night";
  f.home.rev++;
  f.habitat.revision++;
  assert.ok(sync());
  tick(2);
  assert.ok(!chooseRain(s, card, path, "invite", token, ports));
  assert.equal(drafts, 1);
  assert.ok(!menu().choices.some(c => c.id === "invite"));
  s.now += 35;
  assert.equal(menu().choices[0].label, "我先睡");
  assert.ok(!menu().choices.some(c => c.id === "invite"));
  s.now += 10;
  sync();
  assert.ok(!menu().choices.some(c => c.id === "invite"));
});

test("bedside: no blanket exemption for partner, paired playback, touch or unbound sessions", () => {
  for (const cue of ["activity:task:1:sleep", "activity:task:0:sleep:hug", "activity:join:0:sleep", "life:sleep"]) {
    const { s } = room();
    perform(s, cue);
    assert.equal(s.house.local, false, cue);
    assert(!s.daily && !s.night?.slots[1],cue);
  }
  const { s, menu } = room();
  s.house.local = true;
  assert.ok(menu().choices.some(c => c.id === "restore"));
  assert.ok(!menu().choices.some(c => c.id === "invite"));
  const cold = initial();
  liveStage(cold);
  perform(cold, "activity:task:0:sleep");
  assert.equal(cold.house.local, false);
  assert(!cold.night?.slots[0]);
});
