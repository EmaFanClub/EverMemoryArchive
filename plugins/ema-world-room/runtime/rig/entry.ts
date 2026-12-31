import type { Group } from "three";
import type { Slot } from "../contracts/actor.ts";
import type { ActorPose } from "../contracts/pose.ts";
import type { RigAssets, RigPair, HandContact } from "../contracts/rig.ts";
import type { MotionSource } from "../contracts/motion.ts";
import type { WorldFrame, MotionConfig } from "../contracts/world.ts";
import { attachPartner } from "./partner.ts";
import { sideEmbrace } from "./side-embrace.mjs";
import { roomGesture } from "./room-gesture.mjs";
import { attend } from "./attention.ts";
import { makeInterior } from "./indoor-light.mjs";
import { windowDisplay } from "../scene/window-preview.mjs";
import { createMotionComposer } from "./actor-runtime.ts";
import { createLocomotion } from "./locomotion.ts";
import { deskLayer, cueLayer, standingEmbrace, fixtureLayer } from "./body-layers.ts";
import { X, Q, turn, pitch, ease, pulse, blend } from "./math.ts";
import { sitting } from "./desk.mjs";
import { createPair } from "./skeleton.mjs";
import { createTerrain } from "./terrain.mjs";
import { createWalking } from "./walking.ts";
import { createPlaces } from "./places.mjs";
import { createWardrobe } from "./wardrobe.mjs";
import { createWash } from "./wash.mjs";
import { createClimate } from "./climate.mjs";
import { createLaundry } from "./laundry.mjs";
import { createPlantRig } from "./plants.mjs";
import { createVanity } from "./vanity.mjs";
import { createMeal } from "./meal.mjs";
import { createTea } from "./tea.mjs";
import { createWindow } from "./window.mjs";
import { createObjects } from "./objects.mjs";
import { createPersonal } from "./personal.mjs";
import { createSofa } from "./sofa.mjs";
import { createBook } from "./book.mjs";
import { createActivities } from "./activities.mjs";
import { nest, bedArms } from "./bed.mjs";
import { createTouch, drawnContact } from "./touch.mjs";

export { loadSnow, decode } from "./avatar.mjs";

export function createRoomRig(stage: Group, assets: RigAssets, onFault?: (stage: string) => void) {
  let preflighting = false;
  const motion = createMotionComposer({
    onFault:
      onFault &&
      ((key) => {
        if (preflighting) throw Error("Motion preflight failed: " + key);
        onFault(key);
      }),
    redraw: (slot, pose) => rigs[slot].draw(pose, motion.bodies[slot].time),
  });
  const { layer } = motion;
  function observe(name: string, draw: () => void) {
    if (!onFault) return draw(); // strict in headless checks
    try {
      return draw();
    } catch {
      onFault(name);
    }
  }
  const { actors, rigs } = createPair(stage, assets) as RigPair;
  const player = !assets.length && assets.partner
    ? attachPartner(stage, actors[0], assets.player ?? assets.partner, 0) : undefined;
  const partner = assets.partner && attachPartner(stage, actors[1], assets.partner);
  const objects = createObjects(stage);
  const windowView = createWindow(stage);
  const interior = makeInterior(stage);
  const tea = createTea(stage);
  const meal = createMeal(stage);
  const vanity = createVanity(stage);
  const plants = createPlantRig(stage);
  const laundry = createLaundry(stage);
  const climate = createClimate(stage);
  const { terrainFrame, crossingHeight, mantle, deckFoot } = createTerrain({ stage });
  const { moveFeet, walkStyle, reachLength, balance, sitStyle, thighLength, shinLength } =
    createWalking({ deckFoot, bodies: motion.bodies });
  const {
    lapHand,
    getController,
    settleStanding,
    seatPose,
    seatRotation,
    restingLegs,
    updateStation,
    seatedKneeHalf,
  } = createPlaces({ stage, sitStyle, reachLength, thighLength, shinLength });
  const { dressLive, finishWardrobe } = createWardrobe({ actors, seatedKneeHalf, restingLegs });
  const { washPair, dressBath } = createWash({ actors, rigs, stage });
  const { readPose, leaves, bookView, makeBook } = createBook({ stage });
  const sofa = createSofa(stage);
  const personal = createPersonal(makeBook, [
    player?.grips ?? rigs[0].grips,
    partner?.grips ?? rigs[1].grips,
  ]);
  const { dayPose, dayScene } = createActivities({
    stage,
    rigs,
    actors,
    lapHand,
    getController,
    washPair,
  });
  const { softenPat, cheekPose, placeCheek, hairRest, strokeSnow } = createTouch({ actors, rigs });
  const locomotion = createLocomotion({
    crossingHeight,
    mantle,
    moveFeet,
    balance,
    walkStyle,
    reachLength,
    settleStanding,
  });
  function driveLive(s: WorldFrame, c: MotionConfig, { preview = false } = {}) {
    preflighting = preview;
    const t = s.now;
    terrainFrame(s);
    // Stage 1: root motion and supported base pose in simulation time.
    const poses = motion.begin(s, (sample) => locomotion(s, c, sample));
    let swivel = layer("desk", (p) => deskLayer(s, p)) ?? 0;
    layer("cue", (p) => cueLayer(s, p[1]));
    const close = s.hug || s.nearPair;
    if (close) layer("embrace", (p) => standingEmbrace(s, p, close));
    const read = s.reading;
    if (read)
      layer("sharedRead", (p) => {
        p[0] = readPose(p[0], s.p, 0, read, t);
        p[1] = readPose(p[1], s.a, 1, read, t);
        if (s.cue === "nod")
          p[1].head.multiply(pitch(0.099 * pulse(0, 0.23, 0.43, 0.84, t - s.cued)));
      });
    leaves.show(read);
    const places = s.places;
    if (places)
      layer("seat", (p) => {
        p[0] = seatPose(p[0], s, 0, t);
        p[1] = seatPose(p[1], s, 1, t);
        swivel = seatRotation(places.roles[1], 1);
        if (places.patJoin && places.age < 0.42) {
          const prior = sitting(7.45 + 2.02 * Math.sin(t * 1.79));
          prior.hip.y -= 0.012;
          prior.feet = restingLegs(prior.hip, prior.q, 1, true, t);
          p[1] = blend<ActorPose>(prior, p[1], ease(0, 0.42, places.age));
        }
      });
    layer("activity", (p) => {
      p[0] = dayPose(p[0], s, 0);
      p[1] = dayPose(p[1], s, 1);
    });

    // Stage 2: fixtures and carried objects. A layer only acquires the
    // channels it actually wrote; it can release one arm without the other.
    const [me, self] = poses;
    layer("objects", (p) => objects.pose(s, p));
    if (!preview) {
      observe("window", () => windowView(windowDisplay(s)));
      observe("interior", () => interior(s));
    }
    layer("sofa", (p) => sofa.pose(s, p));
    layer("personal", (p) => personal(s, p));
    layer("tea", (p) => tea.pose(s, p));
    layer("meal", (p) => meal.pose(s, p));
    layer("vanity", (p) => vanity.pose(s, p));
    layer("plants", (p) => plants(s, p));
    layer("laundry", (p) => laundry(s, p));
    layer("climate", (p) => climate(s, p));
    if (s.residentWork) layer("fixture", () => fixtureLayer(s, self));

    // Stage 3: paired constraints, speech and non-exclusive overlays.
    const bed = layer("bed", (p) => nest(s, p));
    const stroking = !bed && !s.sofa?.pillow?.k ? layer("pat", (p) => softenPat(s, p)) : undefined;
    const voice = s.roomVoice ?? 0;
    if (voice > 0 || s.speaking)
      layer("speech", () => {
        self.voice = voice > 0 ? voice : 0.82;
      });
    const peck = layer("cheek", (p) => cheekPose(s, p));
    const attention = s.house?.affection
      ? null
      : layer("attention", () => attend(s, me, self, motion.bodies[1].focus));
    const beat = !s.house?.affection || s.house.affection.phase === "walking"
      ? layer("gesture", () => roomGesture(s, me, self)) : undefined;
    const side = s.house?.affection?.side
      ? layer("sideEmbrace", (p) => sideEmbrace(s, p)) : undefined;
    layer("seatFit", () => dressLive(me, self, s));

    // Stage 4: refine contacts against the actual deformed head and hands.
    motion.startIK();
    rigs[0].draw(me, t);
    rigs[1].draw(self, t);
    layer("objectGrip", (p) => objects.afterDraw(rigs, p, t));
    layer("teaGrip", (p) => tea.afterDraw(rigs, p, t));
    layer("mealGrip", (p) => meal.afterDraw(rigs, p, t));
    layer("vanityGrip", (p) => vanity.afterDraw(rigs, p, t));
    const kiss = peck && layer("cheekIK", () => placeCheek(peck, t));
    if (!preview) observe("station", () => updateStation(s, me, self));
    let contact: HandContact | undefined = bed
      ? layer("bedIK", () => bedArms(bed, rigs, t))
      : layer("pillowIK", (p) => sofa.stroke(s, p, rigs));
    if (stroking || peck) {
      const k = stroking?.k;
      // The lock under her palm can't keep swinging like free hair.
      const tuft = k == null ? undefined : actors[k].B.Hair_Root;
      if (stroking && k != null && tuft && hairRest[k]) {
        tuft.quaternion.slerp(hairRest[k], 0.9 * stroking.touch);
        tuft.updateMatrixWorld(true);
      }
      const foldEar = (idx: Slot, pose: ActorPose) => {
        if (!pose.patEar) return;
        const ear = actors[idx].B["Rabbit_Ear" + pose.patEar.side];
        if (!ear?.parent) return;
        const axis = turn(X, pose.head).applyQuaternion(
          ear.parent.getWorldQuaternion(Q()).invert(),
        );
        ear.quaternion.premultiply(Q().setFromAxisAngle(axis, pose.patEar.bend));
        ear.updateMatrixWorld(true);
      };
      if (stroking) {
        contact = layer("patIK", () => strokeSnow(stroking));
        rigs[stroking.j].draw(stroking.g, t);
      }
      foldEar(0, me);
      foldEar(1, self);
      if (peck) {
        const { k, r } = peck;
        // Tuck the nearer lock behind the cheek just before contact.
        const side = peck.near === 1 ? "L" : "R";
        for (const name of ["Side_Hair_A", "Side_Hair_B"]) {
          const lock = actors[k].B[name + side];
          if (!lock?.parent) continue;
          const axis = turn(X, r.head).applyQuaternion(
            lock.parent.getWorldQuaternion(Q()).invert(),
          );
          lock.quaternion.premultiply(Q().setFromAxisAngle(axis, 0.25 * peck.turnIn));
          lock.updateMatrixWorld(true);
        }
      }
    }
    motion.validate();
    finishWardrobe();
    sofa.hat(s, actors[0].hat);
    if (close && actors[0].hat) {
      const hat = actors[0].hat,
        k = ease(0.61, 0.96, close.progress);
      hat.rotation.x -= 0.37 * k;
      hat.position.y += 0.018 * k;
      hat.updateMatrixWorld(true);
    }
    if (read && actors[0].hat) {
      const hat = actors[0].hat,
        k = read.down[0];
      hat.rotation.x -= 0.21 * k;
      hat.rotation.z += (read.first === 0 ? 1 : -1) * 0.098 * k;
      hat.updateMatrixWorld(true);
    }
    if (stroking && actors[0].hat) {
      const hat = actors[0].hat;
      const receive = stroking.k === 0;
      const pitch = receive ? (close ? 0.31 : read ? 0.48 : 0.65) : close || read ? 0.14 : 0.34;
      hat.rotation.x -= pitch * stroking.lean;
      if (receive && stroking.mode === "sofa") hat.rotation.z -= 0.39 * stroking.lean;
      hat.position.y += 0.014 * stroking.lean;
      if (receive) hat.position.z -= 0.021 * stroking.lean;
      hat.updateMatrixWorld(true);
    }
    if (peck && actors[0].hat) {
      const hat = actors[0].hat;
      const free = 1 - (stroking?.lean || 0);
      hat.rotation.x -=
        ("hug" in peck && peck.hug ? 0.31 : read ? 0.45 : 0.65) * peck.turnIn * free;
      hat.position.z -= 0.018 * peck.turnIn * free;
      hat.updateMatrixWorld(true);
    }
    if (!preview && typeof document !== "undefined") {
      observe("bookView", () => bookView(read, s));
      observe("dayProps", () => dayScene(s, me, self));
    }
    dressBath(s, me, self);
    player?.sync(me, t);
    partner?.sync(self, t);
    // Solving a pose is not a receipt. Only a successful foreground paint
    // may return these same-frame witnesses to the live action owner.
    if (preview || !motion.healthy()) return { swivel, contact, kiss, attention: null };
    const owners = motion.bodies[1].owners;
    const channel = beat?.kind === "wave" ? "leftHand" : beat?.kind === "smile" ? "expression" : "head";
    const gesture = owners[channel] === "gesture" ? beat : undefined;
    const touch = drawnContact(s, side, contact, kiss);
    return { swivel, contact, kiss, attention, gesture, touch, body: s.house, now: t };
  }
  return {
    actors,
    // The display avatar can be a skin driven by a hidden reference rig. Keep
    // the logical bones for picking but respect the visible root, including POV.
    pickActors: partner ? [player ? {base: player.root, B: actors[0].B} : actors[0], {base: partner.root, B: actors[1].B}] : actors,
    rigs,
    driveLive,
    motionStatus: motion.status,
    motionCheckpoint: motion.checkpoint,
    inheritMotion(other?: MotionSource | null) {
      motion.resume(other?.motionCheckpoint?.());
    },
  };
}
