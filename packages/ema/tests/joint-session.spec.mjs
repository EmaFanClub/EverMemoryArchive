import assert from "node:assert/strict";
import { beginJoint, advanceJoint } from "../src/cognition/joint-session.ts";
// Run in the core package suite and in the dependency-free room release check.
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("participation survives entry; only a member or the world can unwind this meeting", () => {
  const meeting = { room: "workshop" };
  assert.throws(() => beginJoint(meeting, ["a", "a"]));
  const entering = beginJoint(meeting, ["a", "b", "c"]);
  const joined = advanceJoint(entering, meeting, { type: "arrived" });
  assert.equal(entering.phase, "joining");
  assert.equal(joined.phase, "joined");
  assert.equal(advanceJoint(joined, meeting, { type: "withdraw", member: "observer" }), joined);
  assert.equal(advanceJoint(joined, { ...meeting }, { type: "superseded" }), joined);
  const leaving = advanceJoint(joined, meeting, { type: "withdraw", member: "b" });
  assert.equal(leaving.phase, "leaving");
  assert.equal(advanceJoint(leaving, meeting, { type: "arrived" }), leaving);
  const done = advanceJoint(leaving, meeting, { type: "departed" });
  assert.equal(done.phase, "ended");
  assert.equal(advanceJoint(done, meeting, { type: "arrived" }), done);
  assert.equal(advanceJoint(entering, meeting, { type: "superseded" }).phase, "leaving");
});

import {
  activitySchedule, openJourney, assignActivity, currentLeg, arriveAt, retireActivity, mayStep,
} from "../src/cognition/joint-session.ts";

test("one workshop, three independent members, no speculative handoff or stale callbacks", () => {
  const s = activitySchedule(), id = openJourney(s);
  const a = assignActivity(s,id,"artist","bench",["lathe"]);
  assert.equal(assignActivity(s,id,"artist","bench",["lathe"]),a);
  assert.equal(assignActivity(s,id,"builder","work",["lathe"]),undefined);
  const b = assignActivity(s,id,"builder","shed",["toolbox"]);
  assert.equal(assignActivity(s,id,"artist","other",["toolbox"]),undefined);
  assert.equal(currentLeg(s,id,"artist"),a);
  assert.equal(arriveAt(s,a,"door"),false);
  const next = assignActivity(s,id,"artist","window");
  assert.equal(arriveAt(s,a,"bench"),false);
  assert.equal(arriveAt(s,next,"window"),true);
  assert.ok(assignActivity(s,id,"reader","bench",["lathe"]));
  retireActivity(s,id,"artist");
  assert.equal(assignActivity(s,id,"artist","door"),undefined);
  assert.equal(arriveAt(s,b,"shed"),true);
  const newer = openJourney(s);
  const fresh = assignActivity(s,newer,"reader","outside");
  assert.equal(assignActivity(s,id,"reader","bench"),undefined);
  retireActivity(s,id);
  assert.deepEqual(s.lanes,[fresh]);
  assert.equal(arriveAt(s,b,"shed"),false);
});
test("change of mind is bounded even across close/reopen", () => {
  const s = activitySchedule();
  let last;
  for(let i = 0; i < 1000; i++) {
    const id = openJourney(s);
    last = assignActivity(s,id,"owner","shelf");
    if (i%2) retireActivity(s,id);
    assert.ok(s.lanes.length <= 1 && s.closed.length <= 1);
  }
  const copy = JSON.parse(JSON.stringify(s));
  assert.equal(assignActivity(copy,last.journey,"owner","shelf"),undefined);
  assert.equal(arriveAt(copy,last,"shelf"),false);
  assert.ok(assignActivity(copy,openJourney(copy),"owner","elsewhere"));
});
test("swept crossings, following, reserved corridor and recovery from an overlap", () => {
  assert.equal(mayStep([-1,0],[1,0],[1,0],[-1,0],.3),false);
  assert.equal(mayStep([-1,0],[1,0],[0,1],[0,-1],.3),false);
  assert.equal(mayStep([-1,0],[1,0],[0,1],[0,1],.3,[[0,-1]]),false);
  assert.ok(mayStep([0,0],[1,0],[.5,0],[1.5,0],.3));
  assert.ok(mayStep([0,0],[-1,0],[.1,0],[.1,0],.3));
  assert.equal(mayStep([0,0],[1,0],[.1,0],[.1,0],.3),false);
});
