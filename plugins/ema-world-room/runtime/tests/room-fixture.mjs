import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { cleanView } from "../scene/room-policy.mjs";
import { appearance, fixtureRig } from "./rig-fixture.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const stages = new WeakMap();

export function stageFor(s) {
  if (!stages.has(s)) stages.set(s, fixtureRig(appearance("resident", .118)));
  return stages.get(s);
}

// Drive the same projected scene and actual IK as boot. The page fixture has
// controls but no canvas; keep headless prop rendering out of its fake DOM.
export function pose(s, options) {
  const frame = ai.homePose(s);
  const dom = globalThis.document;
  if (dom) delete globalThis.document;
  try {
    return stageFor(s).rig.driveLive(frame, cfg, options);
  } finally {
    if (dom) globalThis.document = dom;
  }
}

// Only this explicit display boundary submits a shot. Neither a simulation
// step, a page sample nor solving a pose alone is proof of presentation.
export function paint(s) {
  const shot = pose(s);
  ai.presentedSkill(s, shot);
  return shot;
}

// Use the solved wrists, not a flag on the motor. Standing partners wrap
// both arms; on the sofa each keeps the outer hand for balance or a book.
export function checkEmbrace(s, arms) {
  const { rigs } = stageFor(s).rig;
  for (const j of [0, 1]) {
    const chest = rigs[1 - j].pos("Chest");
    const close = ["HandL", "HandR"].filter(hand => rigs[j].pos(hand).distanceTo(chest) < .15);
    assert.equal(close.length, arms);
  }
}

export function tick(s, frames = 1, movement) {
  for (let i = 0; i < frames; i++) ai.step(s, movement ?? { x: 0, z: 0 }, cfg, 1 / 30);
}

export function until(s, ready, seconds = 40, render) {
  for (let i = 0; i <= seconds * 30; i++) {
    if (ready()) return;
    tick(s);
    render?.();
  }
  assert.fail(
    JSON.stringify({
      seconds,
      phase: s.house.affection?.phase,
      mode: s.mode,
      pat: s.pat?.phase,
      hug: s.hug?.phase,
    }),
  );
}

export function roomFrame(at = "desk") {
  return {
    status: "ready",
    age: 0,
    seq: 1,
    activity: "resting",
    habitat: {
      v: 1,
      at,
      hand: null,
      revision: 2,
      layout: 0,
      vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] },
      version: null,
      page: null,
    },
  };
}

export function room(at = "desk", enabled = true) {
  const s = ai.initial();
  ai.liveStage(s);
  assert(ai.mergeHome(s, roomFrame(at), ai.residentPose));
  ai.setAffection(s, enabled);
  tick(s, 45);
  return s;
}

export function send(s, words) {
  ai.commitVisitor(s, words);
  const t = ai.offerTurn(s);
  assert.deepEqual(cleanView(t.view, words), t.view);
  return t;
}

export function reply(s, turn, skill) {
  return ai.answerTurn(s, turn, { skill }, randomUUID());
}
