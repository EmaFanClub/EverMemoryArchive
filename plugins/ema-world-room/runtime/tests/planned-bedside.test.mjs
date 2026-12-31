import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import * as ai from "../scene/entry.mjs";
import { cleanView } from "../scene/room-policy.mjs";
import { checkEmbrace, paint, tick } from "./room-fixture.mjs";

const epoch = 1797696200;

function frame(rev, seq, age = 0) {
  // Cancelling a job changes both revisions but NOT habitat.at. "night" is
  // the nightstand marker, not the seat supporting the sleeping character.
  return {
    status: "ready", seq, age, activity: "resting",
    timing: { at: epoch + 15, since: epoch, next: epoch + 500, untilEnd: false, seq },
    habitat: {
      v: 1, at: "night", hand: null, revision: rev, layout: 0, vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] }, version: null, page: null,
    },
    home: {
      v: 1, rev, active: rev === 1 ? ["sleep", epoch, epoch + 500] : null, available: [],
      state: [0, 0, 0, 0, 2, 0], plants: [[0, 87], [5, 3], [80, 50], [15, 31]],
    },
  };
}

function bedside(x, z, objects = true, affection = true) {
  const s = ai.initial();
  ai.liveStage(s);
  ai.setWorldObjects(s, objects);
  ai.setAffection(s, affection);
  assert.ok(ai.mergeHome(s, frame(1, 1), ai.residentPose));
  Object.assign(s.p, { x, z });
  tick(s, 45);
  assert.equal(ai.homePose(s).residentWork?.id, "sleep");
  assert.equal(s.places.roles[1].seat, "bed");
  const turn = ai.offerTurn(s);
  assert.ok(cleanView(turn.view));
  assert.ok(!turn.view.actions.includes("hug"), "sleep still blocks direct execution");
  return { s, turn };
}

// The first position overlaps the old snap-to-nightstand destination.
// None may require the visitor to move aside or walk to the resident.
for (const [x, z] of [[3.29, 3.67], [3.25, 2.87], [4.35, 1.96], [3.9, 3.15], [3.95, 3.1]]) {
  test(`sleeping resident: one goal leaves bed, walks and makes contact at ${x},${z}`, async () => {
    const { s, turn } = bedside(x, z);
    assert.ok(turn.view.goals?.includes("hug"));
    const id = randomUUID(), commits = [], terminal = [];
    turn.trace.onEnd = (stage, detail, shown) => terminal.push([stage, shown]);
    const commit = async key => {
      commits.push(key);
      return { ok: true, serial: 2 };
    };
    assert.ok(ai.answerTurn(s, turn, { skill: "hug", focus: "listen" }, id, commit));
    await flush();
    assert.deepEqual(commits, [id]);
    assert.deepEqual(terminal, [], "registration is not arrival");
    const start = [s.a.x, s.a.z];
    let seq = 1;
    const sync = age => ai.mergeHome(s, frame(2, ++seq, age), ai.residentPose);
    assert.ok(sync(1));
    assert.deepEqual([s.a.x, s.a.z], start, "authoritative frame must not teleport to nightstand");
    assert(!paint(s).touch, "a displayed release of the bed is not a hug");
    let rose = false, walked = false, touched = false;
    for (let i = 1; i <= 1200; i++) {
      const prev = [s.a.x, s.a.z];
      tick(s);
      if (i % 30 === 0) assert.ok(sync(1 + i / 30));
      assert.ok(Math.hypot(s.a.x - prev[0], s.a.z - prev[1]) < 0.10, "no snap per frame");
      assert.ok(Math.hypot(s.p.x - x, s.p.z - z) < 1e-5, "visitor keeps their place");
      if (s.places?.roles[1].phase === "out") rose = true;
      if (rose && s.a.speed > 0.10) walked = true;
      if (s.house.affection?.contact && !touched) {
        assert.ok(walked);
        assert.ok(s.hug?.response > 0.9, "actual reciprocal hold, not an intent flag");
        assert.equal(s.house.dwelling.active, null);
        assert.equal(paint(s).touch, s.house.affection);
        checkEmbrace(s, 2);
        assert.deepEqual(terminal, [], "showing contact is not the end of the hug");
        touched = true;
      }
      if (terminal.length) break;
    }
    await flush();
    assert.ok(touched, "no completion without physical contact");
    assert.deepEqual(terminal, [["completed", true]]);
    assert.deepEqual(commits, [id], "heartbeat cannot rerun prerequisites");
    assert.ok(!s.house.affection && !s.hug);
    assert.equal(s.house.dwelling.rev, 2);
    assert.ok(sync(42));
    tick(s);
    assert.ok(!s.house.affection && !s.hug && !s.wantHug, "no restart on next refresh");
  });
}

for (const [objects, affection] of [[false, true], [true, false]]) {
  test(`missing grant cannot spend sleep interrupt (objects=${objects}, affection=${affection})`, async () => {
    const { s, turn } = bedside(3.25, 2.87, objects, affection);
    assert.ok(!turn.view.goals?.includes("hug"));
    let calls = 0;
    const result = ai.answerTurn(s, turn, { skill: "hug", focus: "listen" }, randomUUID(), async () => {
      calls++;
      return { ok: true, serial: 2 };
    });
    await flush();
    tick(s, 90);
    assert.ok(!result);
    assert.equal(calls, 0);
    assert.equal(ai.homePose(s).residentWork?.id, "sleep");
    assert.ok(!s.house.affection && !s.wantHug);
  });
}
