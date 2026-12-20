import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BufferGeometry, Group, MeshBasicMaterial, Scene, Vector3 } from "three";
import * as ai from "../scene/entry.mjs";
import { createRoomRig } from "../rig/entry.ts";
import { rests } from "../rig/meal-set.mjs";

const config = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const dt = 1 / 30;

// Same neutral bind layout as portable-pair, with two 118 mm arm segments.
// Exercise the actual IK and prop transforms, not just the requested arm target.
function diningRig() {
  const joints = {};
  const put = (name, x, y) => { joints[name] = { p: [x, y, 0], r: [0, 0, 0, 1] }; };
  for (const [name, y] of Object.entries({ Hips: 0, Spine: .08, Chest: .16, Neck: .24, Head: .28 }))
    put(name, 0, y);
  for (const side of ["L", "R"]) {
    const d = side === "L" ? 1 : -1;
    put("Shoulder" + side, d * .035, .2);
    put("UpperArm" + side, d * .06, .2);
    put("LowerArm" + side, d * .178, .2);
    put("Hand" + side, d * .296, .2);
    put("UpperLeg" + side, d * .04, -.01);
    put("LowerLeg" + side, d * .04, -.16);
    put("Foot" + side, d * .04, -.3);
  }
  const partner = {
    header: { actor: "fixture", bones: Object.keys(joints), joints },
    parts: [{ geometry: new BufferGeometry(), material: new MeshBasicMaterial(), name: "fixture" }],
  };
  const stage = new Group(), room = new Group();
  room.name = "HD0";
  new Scene().add(room, stage);
  return { stage, rig: createRoomRig(stage, Object.assign([], { partner })) };
}

for (const at of ["desk", "sofaWindow", "sofaInner"]) {
  test("live meal: take and return the visitor's own bowl within reach, resident at " + at, (t) => {
    const s = ai.initial();
    ai.liveStage(s);
    ai.setWorldObjects(s, true);
    assert.ok(ai.mergeHome(s, {
      status: "ready", activity: "resting", age: 0, timing: { at: 1797696200, seq: 1 },
      habitat: { v: 1, at, hand: null, revision: 5, layout: 1, vase: false,
        bins: { table: [0], tray: [], night: [], sofa: [] }, version: null, page: null },
      home: { v: 1, rev: 1, night: false, active: null, available: [], plates: [1, 1],
        bites: 0, cups: [150, 0], visitor: ["meal"], state: [1, 0, 0, 0, 2, 0],
        plants: [[0, 87], [5, 3], [80, 50], [15, 31]] },
    }, ai.residentPose));
    const h = s.house, w = h.dwelling, bites = [];
    h.objectsGranted = true;
    function tick() {
      h.receivedAt = s.now;
      ai.step(s, { x: 0, z: 0 }, config, dt);
    }
    for (let i = 0; i < 20; i++) tick();
    assert.ok(ai.startUse(s, { skill: "meal", serial: w.rev, revision: h.revision, slot: 0 },
      (request, done) => {
        bites.push(request.bite);
        w.bites = request.bite % 4;
        if (!w.bites) w.plates[0] = 2;
        done({ ok: true, serial: ++w.rev });
      }));
    for (let i = 0; i < 1200 && s.itemTrip?.claim.phase === "approach"; i++) tick();
    assert.equal(s.itemTrip?.claim.phase, "grasp");
    const dock = at === "sofaWindow" ? 1 : 0;
    assert.equal(s.places.roles[0].seat, "sofa");
    assert.equal(s.places.roles[0].slot, dock);
    const { stage, rig } = diningRig();
    const wrist = dock ? "HandR" : "HandL";
    const position = name => stage.getObjectByName("HD0.meal." + name).getWorldPosition(new Vector3());
    let previous, gripGap, settled, final;
    let peak = 0, lift = 0;
    for (let frame = 0; frame < 600; frame++) {
      const view = ai.homePose(s);
      rig.driveLive(view, config, { preview: true });
      const [mine, hers] = view.meal.bowls;
      assert.deepEqual([mine.owner, mine.slot, hers.owner, hers.slot], [0, 0, 1, 1]);
      const bowl = position("bowl0");
      if (previous) peak = Math.max(peak, bowl.distanceTo(previous) / dt);
      previous = bowl;
      lift = Math.max(lift, bowl.y - rests[dock].y);
      if (frame === 9) {
        assert.equal(s.itemTrip?.claim.phase, "grasp");
        gripGap = rig.rigs[0].pos(wrist).distanceTo(bowl);
      }
      if (s.itemTrip?.claim.phase === "settle") settled = bowl;
      if (!s.itemTrip) {
        final = { bowl, mine, hers };
        break;
      }
      tick();
    }
    t.diagnostic(`dock ${dock}: wrist gap ${gripGap?.toFixed(3)} m, peak ${peak.toFixed(3)} m/s`);
    assert.ok(gripGap < .12, "the wrist must reach the bowl by 0.30 s");
    assert.ok(peak < .9, "no cross-sofa flight on either pickup or return");
    assert.ok(lift > .07, "the visitor actually lifts the bowl");
    assert.ok(settled?.distanceTo(rests[dock]) < .005, "land before releasing the claim");
    assert.ok(final?.bowl.distanceTo(rests[dock]) < .005, "stay on the same tray after release");
    assert.equal(final.mine.dock ?? final.mine.slot, dock);
    assert.equal(final.hers.dock ?? final.hers.slot, 1 - dock);
    assert.ok(position("tray0").distanceTo(rests[dock]) < .005);
    assert.ok(position("bowl1").distanceTo(rests[1 - dock]) < .005);
    assert.deepEqual([final.mine.left, final.hers.left], [0, 4]);
    assert.deepEqual(bites, [1, 2, 3, 4]);
    assert.deepEqual(w.plates, [2, 1]);
    assert.equal(s.itemLedger.active.length, 0);
  });
}
