// Headless integration checks. No requests, controller, clock, local saves,
// audio or headset. Real HD0 geometry is required: many solvers legitimately
// skip when their fixture has not been mounted.
import {
  initial,
  step,
  perform,
  interact,
  homePose,
  liveStage,
  mergeHome,
  residentPose,
  setAffection,
  beginAffection,
} from "../scene/entry.mjs";

const idle = { x: 0, z: 0 };
function requireMotion(ok, what) {
  if (!ok) throw Error("Motion regression: " + what);
}
function ownership(rig) {
  const rows = rig.motionStatus();
  for (const { blocked } of rows)
    requireMotion(!blocked.length, "unexpected channel rejection " + JSON.stringify(blocked));
  return rows.map((v) => v.channels);
}

export function checkMotion(rig, tuning) {
  const tick = (s, n = 1) => {
    for (let i = 0; i < n; i++) step(s, idle, tuning, 1 / 30);
  };
  const draw = (s) => rig.driveLive(homePose(s), tuning);
  // A capability or a change of activity label is not evidence of motion.
  // Sample a moving hand in body space, after IK, while its layer is active.
  const tasks = [
    ["prop:water:0", "objects", 0, 35],
    ["tea:read:1", "tea", 1, 72],
    ["meal:cook:0", "meal", 0, 71],
    ["activity:groom:1:morning", "vanityGrip", 1, 45],
    ["plant:care:1:living", "plants", 1, 65],
    ["laundry:wash:0:towel", "laundry", 0, 49],
    ["climate:on:1", "climate", 1, 30],
  ];
  for (const [command, layer, j, seconds] of tasks) {
    const s = initial(),
      body = rig.rigs[j],
      first = {};
    perform(s, command);
    let excursion = 0;
    for (let n = 0; n < seconds * 30 && excursion < 0.026; n += 4) {
      tick(s, 4);
      draw(s);
      const row = ownership(rig)[j];
      for (const side of ["left", "right"]) {
        if (row[side + "Hand"] !== layer) continue;
        const point = body.pos(side === "left" ? "HandL" : "HandR").sub(body.pos("Hips"));
        first[side] ??= point;
        excursion = Math.max(excursion, point.distanceTo(first[side]));
      }
    }
    requireMotion(excursion > 0.012, command + " missing hand travel: " + excursion);
  }
  for (const site of ["standing", "bed", "sofa"]) {
    const s = initial();
    perform(s, { standing: "come", bed: "life:sleep", sofa: "sofa:pillow:1" }[site]);
    tick(s, 990);
    draw(s);
    const start = rig.rigs[0].pos("HandL"),
      other = rig.rigs[0].pos("HandR");
    if (site === "sofa") {
      perform(s, "sofa:task:0:read");
      tick(s, 60);
      perform(s, "sofa:pat:1:stay");
    } else for (const cmd of ["hug", "kissMe", "patHer"]) interact(s, cmd, "stay");
    let seen = false;
    for (let i = 0; i < 36 * 30 && !seen; i += 5) {
      tick(s, 5);
      const { contact, kiss } = draw(s);
      const row = ownership(rig)[0];
      const arm = { standing: "patIK", bed: "bedIK", sofa: "pillowIK" }[site];
      const ready =
        site === "sofa" ||
        (kiss && (site === "bed" ? s.daily?.embrace?.wrap > 0.6 : s.hug?.phase === "hold"));
      if (!ready || !contact || ![row.leftHand, row.rightHand].includes(arm)) continue;
      seen =
        Math.max(
          start.distanceTo(rig.rigs[0].pos("HandL")),
          other.distanceTo(rig.rigs[0].pos("HandR")),
        ) > 0.03;
    }
    requireMotion(seen, site + " paired constraints");
  }
  // Incoming activity, gaze and mouth must coexist with the two hands.
  const room = (activity) => {
    const s = initial();
    liveStage(s);
    const frame = {
      status: "ready",
      seq: 1,
      activity,
      age: 0,
      habitat: {
        v: 1,
        at: "sofaWindow",
        hand: null,
        revision: 2,
        layout: 0,
        vase: false,
        bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] },
        version: null,
        page: null,
      },
    };
    requireMotion(mergeHome(s, frame, residentPose), "sofa projection");
    setAffection(s, true);
    tick(s, 45);
    return s;
  };
  const reader = room("reading");
  draw(reader);
  const limbs = ["FootL", "FootR", "HandL", "HandR"];
  const body = rig.rigs[1];
  const still = limbs.map((key) => body.pos(key));
  const { B } = rig.actors[1];
  const face = rig.actors[1].motionOnly
    ? rig.pickActors[1].base.children.find(m => m.morphTargetDictionary?.voice !== undefined)
    : rig.actors[1].face;
  const head = B.Head.getWorldQuaternion(B.Head.quaternion.clone());
  const lips = () => face.morphTargetInfluences[face.morphTargetDictionary.Mouth_a_1 ?? face.morphTargetDictionary.voice];
  const closed = lips();
  reader.house.speechFocus = {
    choice: "listen",
    start: reader.now - 0.72,
    until: reader.now + 2,
    revision: 2,
  };
  reader.roomVoice = 0.83;
  draw(reader);
  const row = ownership(rig)[1];
  requireMotion(
    row.mouth === "speech" &&
      row.head === "attention" &&
      row.leftHand === "personal" &&
      row.rightHand === "personal",
    "reader ownership",
  );
  requireMotion(
    Math.abs(lips() - closed) > 0.01 &&
      head.angleTo(B.Head.getWorldQuaternion(head.clone())) > 0.01,
    "gaze and speech",
  );
  for (const [i, key] of limbs.entries())
    requireMotion(body.pos(key).distanceTo(still[i]) < 0.001, "reading while speaking: " + key);

  const seated = room("resting");
  perform(seated, "mySofa");
  tick(seated, 720);
  draw(seated);
  const slots = seated.places.roles.map((r) => r.slot);
  requireMotion(beginAffection(seated, "hug", { invited: true }), "seated approach");
  for (let n = 0; n < 900 && !(seated.house.affection?.response > 0.8); n++) tick(seated);
  // The existing sofa slide intentionally moves both sitters inward.
  // Compare at the same instant & seat separation, not before that slide.
  requireMotion(seated.house.affection?.response > 0.8, "no seated reply");
  const h = seated.house.affection;
  draw({ ...seated, house: { ...seated.house, affection: { ...h, weight: 0, response: 0 } } });
  const feet = rig.rigs.map((r) => [r.pos("FootL"), r.pos("FootR")]);
  const hands = rig.rigs.map((r) => [r.pos("HandL"), r.pos("HandR")]);
  draw(seated);
  for (const [i, r] of ownership(rig).entries()) {
    const role = seated.places.roles[i];
    requireMotion(
      role.down > 0.94 && role.slot === slots[i] && role.seat === "sofa",
      "changed seat " + i,
    );
    const inside = r.leftHand === "sideEmbrace" ? 0 : 1;
    requireMotion(
      rig.rigs[i].pos(inside ? "HandR" : "HandL").distanceTo(hands[i][inside]) > 0.04,
      "no seated movement " + i,
    );
    requireMotion(
      [r.leftHand, r.rightHand].filter((v) => v === "sideEmbrace").length === 1,
      "seated free hand " + i,
    );
    for (const [j, key] of ["FootL", "FootR"].entries())
      requireMotion(rig.rigs[i].pos(key).distanceTo(feet[i][j]) < 0.001, "seated foot " + i);
  }
  return { movingHands: tasks.length, paired: 4, readingAndTalking: true };
}
