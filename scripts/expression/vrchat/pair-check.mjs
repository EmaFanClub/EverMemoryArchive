// Run from this checkout after building packages/ema-action-motion. No network or real clients.
import assert from "node:assert/strict";
import { pairScores, inspectPairPose } from "../../../packages/ema-action-motion/dist/index.js";
import { rehearse } from "./pair-rehearsal.mjs";
const stats = {
  scores: 0,
  combinations: 0,
  stops: 0,
  withdrawals: 0,
  timeouts: 0,
  maxAnchorMiss: 0,
};
for (const s of pairScores) {
  const x = rehearse(s.id);
  const end = x.frames.at(-1);
  assert.equal(end.phase, "done", s.id);
  assert.equal(end.reason, "finished", s.id);
  assert.equal(end.observed, true, s.id);
  assert.equal(end.applied, s.proof === "object");
  const hold = x.frames.find((f) => f.phase === "hold");
  const { miss } = inspectPairPose(s.id, x.rig, hold.pose);
  stats.maxAnchorMiss = Math.max(stats.maxAnchorMiss, miss);
  for (const motive of s.motives)
    for (const initiator of ["actor", "partner"])
      for (const recipient of ["actor", "partner"]) {
        const run = rehearse(s.id, { intention: { motive, initiator, recipient } });
        assert.equal(run.frames.at(-1).reason, "finished", s.id + " " + motive);
        stats.combinations++;
      }
  for (const stop of [0.06, 0.58, 0.87, 1.12, 1.43, 1.65, 1.85]) {
    const y = rehearse(s.id, { stop });
    const last = y.frames.at(-1);
    assert.equal(last.reason, "stopped", s.id);
    assert.equal(last.phase, "done");
    assert.equal(last.release, 1);
    assert.ok(!y.frames.some((f) => f.at >= stop && f.request));
    if (s.id === "P03" || s.id === "P05") {
      assert.ok(
        [last.pose.leftLeg, last.pose.rightLeg].every((l) => l.tip[1] < 0.047),
        s.id,
      );
    }
    stats.stops++;
  }
  if (s.effect) {
    const ack = rehearse(s.id, { timeout: true }).frames.at(-1);
    assert.equal(ack.reason, "timeout");
    assert.ok(!ack.observed && !ack.applied);
    stats.timeouts++;
  }
  if (["P09", "P17", "P20", "P24", "P28", "W07"].includes(s.id)) {
    const withdrawal = rehearse(s.id, { retreat: 0.83 }).frames.at(-1);
    const silent = rehearse(s.id, { silent: true }).frames.at(-1);
    assert.equal(withdrawal.reason, "withdrawn");
    assert.ok(!withdrawal.observed);
    assert.equal(silent.reason, "timeout");
    assert.equal(silent.progress, 0);
    assert.ok(!silent.observed);
    stats.withdrawals++;
  }
  stats.scores++;
}
// World responses are simulated, including the reverse direction of the switch.
assert.equal(rehearse("W13", { room: { light: false } }).frames.at(-1).room.light, true);
assert.equal(rehearse("W13").frames.at(-1).room.light, false);
assert.equal(rehearse("W02").frames.at(-1).room.page, 18);
assert.equal(rehearse("W03").frames.at(-1).room.bookmark, 17);
assert.equal(rehearse("W04").frames.at(-1).room.shelved, true);
assert.equal(rehearse("W06").frames.at(-1).room.phones, "neck");
assert.equal(rehearse("W07").frames.at(-1).room.phones, "shared");
console.log("Offline only", stats);
