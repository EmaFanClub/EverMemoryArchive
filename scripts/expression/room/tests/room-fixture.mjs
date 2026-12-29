import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { cleanView } from "../scene/room-policy.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));

export function tick(s, frames = 1, movement) {
  for (let i = 0; i < frames; i++) ai.step(s, movement ?? { x: 0, z: 0 }, cfg, 1 / 30);
}

export function until(s, ready, seconds = 40) {
  for (let i = 0; i <= seconds * 30; i++) {
    if (ready()) return;
    tick(s);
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

export function room(at = "desk", enabled = true) {
  const s = ai.initial();
  ai.liveStage(s);
  const frame = {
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
  assert(ai.mergeHome(s, frame, ai.residentPose));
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
