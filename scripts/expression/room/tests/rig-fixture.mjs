import { BufferGeometry, Group, MeshBasicMaterial, Scene } from "three";
import { createRoomRig } from "../rig/entry.ts";

// Synthetic bind pose, no selected model or artist exports in headless checks.
export function appearance(actor, span = .1) {
  const joints = {};
  const put = (name, x, y) => { joints[name] = { p: [x, y, 0], r: [0, 0, 0, 1] }; };
  for (const [name, y] of Object.entries({ Hips: 0, Spine: .08, Chest: .16, Neck: .24, Head: .28 }))
    put(name, 0, y);
  for (const side of ["L", "R"]) {
    const d = side === "L" ? 1 : -1;
    put("Shoulder" + side, d * .035, .2);
    put("UpperArm" + side, d * .06, .2);
    put("LowerArm" + side, d * (.06 + span), .2);
    put("Hand" + side, d * (.06 + 2 * span), .2);
    put("UpperLeg" + side, d * .04, -.01);
    put("LowerLeg" + side, d * .04, -.16);
    put("Foot" + side, d * .04, -.3);
  }
  return {
    header: { actor, bones: Object.keys(joints), joints },
    parts: [{ geometry: new BufferGeometry(), material: new MeshBasicMaterial(), name: "fixture" }],
  };
}

export function fixtureRig(partner, player) {
  const stage = new Group(), room = new Group();
  room.name = "HD0";
  new Scene().add(room, stage);
  return { stage, rig: createRoomRig(stage, Object.assign([], { partner, player })) };
}
