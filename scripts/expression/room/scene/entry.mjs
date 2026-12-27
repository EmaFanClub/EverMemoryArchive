import { installRain, showRain } from "./rain-sound.mjs";
import { curtainIntent, tickCurtains } from "./indoor.mjs";
export { indoorSnapshot, setCurtains } from "./indoor.mjs";
export { windowOutlook } from "./outlook.mjs";
export { applyRealWorld, realWorldSnapshot } from "./real-world.mjs";
import { installFan, showFan } from "./climate-sound.mjs";
import { climateIntent, tickClimate } from "./climate.mjs";
import { climateRequest, climateLabel } from "./climate-model.mjs";
export { climateRequest, climateSnapshot } from "./climate-model.mjs";
import { cleaning } from "./service.mjs";
import { laundryIntent, tickLaundry } from "./laundry.mjs";
import { laundryLabel, laundryRequest } from "./laundry-model.mjs";
export { laundrySnapshot, laundryRequest } from "./laundry-model.mjs";
import { plantIntent, tickPlants } from "./plants.mjs";
import { plantLabel, plantRequest } from "./plant-state.mjs";
export { plantSnapshot, plantRequest } from "./plant-state.mjs";
import { teaBusy, teaIntent, tickTea, teaLabel } from "./tea.mjs";
import { mealBusy, mealIntent, tickMeal, mealLabel } from "./meal.mjs";
export { mealSnapshot } from "./meal.mjs";
export { teaSnapshot } from "./tea.mjs";
import { takeOver, tickRehearsal } from "./rehearsal.mjs";
import { stepsFor, checkpoint } from "./rhythm.mjs";
import { installRhythm, showRhythm } from "./rhythm-bar.mjs";
import { nightIntent, nightMovement, tickNight } from "./night.mjs";
export { nightSnapshot, groomSnapshot } from "./night-model.mjs";
import { sharedIntent, sharedMovement, tickShared } from "./shared.mjs";
import { sharedBookKey } from "./shared-model.mjs";
export { sharedSnapshot } from "./shared-model.mjs";
import { lifecycleIntent, tickLifecycle, lifecycleSnapshot } from "./lifecycle.mjs";
export { lifecycleSnapshot };
import { sofaIntent, tickSofa } from "./sofa.mjs";
export { activityDefinitions, activeActivities } from "./activity-model.mjs";
import { personalIntent, tickPersonal } from "./personal.mjs";
export { personalSnapshot } from "./personal.mjs";
export { sofaSnapshot } from "./sofa.mjs";
import { libraryIntent, tickLibrary, jobLabel } from "./library.mjs";
export { shelfSnapshot } from "./library.mjs";
import { tickVinyl, vinylIntent } from "./vinyl.mjs";
export { vinylSnapshot } from "./vinyl.mjs";
export { renderSide } from "./score.mjs";
import { installCompass } from "./compass.mjs";
export { pickVisitor } from "./compass.mjs";
export { pointRain, useRain, chooseRain } from "./rain-focus.mjs";
export { expandRain } from "./rain-orbit.mjs";
import { installObjects, showObjects } from "./object-bar.mjs";
import { carrying, props, objectLabel, objectIntent, tickObjects } from "./objects.mjs";
export { objectSnapshot, requestMemo } from "./objects.mjs";
import { home, lightIntent } from "./home.mjs";
export { homeSnapshot, readMemo } from "./home.mjs";
import { actor, desk, loc, d, exit, turn, angle, clamp, sight } from "./coordinates.mjs";
import { dayIntent, activityRequest, leaveDay, tickDay, dayLabel } from "./activities.mjs";
import {
  patAction,
  queueForHug,
  cancelLayers,
  interactionRequest,
  patInputs,
  layers,
  patTick,
  hugActive,
  walkingFor,
  patLabel,
} from "./touch.mjs";
import {
  PLACE_ACTIONS,
  placesAction,
  tripCommands,
  placeRequest,
  adoptPlaces,
  placeTick,
  where,
} from "./places.mjs";
import {
  readAction,
  readingRequest,
  BOOK_CMDS,
  bookInput,
  beginRead,
  advanceRead,
  statusReading,
} from "./reading.mjs";
import { offerHug, releaseHug, updateHug, alignHug, startHug } from "./hug.mjs";
import { installDays, showDays } from "./activity-bar.mjs";
import { installPat, applyPatInput, showPat } from "./touch-bar.mjs";
import { installBookInput, paperDOM, showBook } from "./book-view.mjs";
import { installPlaces, showPlaces, placeDOM } from "./place-bar.mjs";
import { ledge, walkPath, shareSpace, makeRoom } from "./destinations.mjs";
import { gait, move, plan } from "./movement.mjs";
import { distance, clear } from "./floor.mjs";

export { setRoomRate, seekRhythm, rhythmSnapshot, setRhythmIntent } from "./rhythm.mjs";
import { endCompany, tickCompany } from "./companionship.mjs";
export { commitVisitor, objectPreview, offerTurn, answerTurn, finishFocus, endCompany, softenSpeech, surroundings } from "./companionship.mjs";
import { cancelAffection } from "./affection.mjs";
import { stopSkill } from "./capabilities.mjs";
export { setWorldObjects, soloPending } from "./capabilities.mjs";
export { stopWords } from "./affection-policy.mjs";
export { confirmCompany, pauseCompany, residentSkill, localMask } from "./companionship.mjs";
export { setAffection, beginAffection, cancelAffection, scopeFor, visitorBoundary } from "./affection.mjs";
import { localScene } from "./shared-home.mjs";
import { visiting, inviteVisit, ordinaryUI } from "./visit-actions.mjs";
export { bindVisit, confirmedVisit } from "./visit-actions.mjs";
export {samplePresence,sceneSignal,releaseFocus} from "./parallel.mjs";
export {homePose} from "./dwelling-pose.mjs";
export {liveStage,mergeHome,carryReader} from "./shared-home.mjs";
import { projectResident } from "./resident.mjs";
export { tickResident, followResident } from "./resident.mjs";
export function residentPose(frame) {
  return projectResident(initial(), frame);
}
export function initial() {
  return {
    now: 0,
    game: 0,
    mode: "game",
    since: 0,
    cue: "stay",
    cued: -10,
    plan: [],
    next: 0,
    p: actor(3.47, 3.17, 0.27),
    a: actor(desk.x, desk.z, 0),
    speaking: false,
    thinking: false,
    called: 0,
    blocked: false,
  };
}
export function validate(c) {
  for (let [n, lo, hi] of [
    ["speed", 0.25, 1.4],
    ["companion", 0.28, 1.24],
    ["beat", 0.24, 0.55],
    ["distance", 0.56, 1.5],
    ["zoom", 0.85, 3.35],
    ["height", 0.05, 1.14],
    ["fps", 15, 60],
  ]) {
    if (!Number.isFinite(c[n]) || c[n] < lo || c[n] > hi) throw Error("参数越界：" + n);
  }
  return true;
}
function enter(s, mode) {
  s.mode = mode;
  s.since = s.now;
  s.next = 0;
  s.plan = [];
  s.blocked = false;
  s.thresholdWait = null;
}
import {endItem,tickItems,handAction} from "./item-trips.mjs";
export {startUse,moveItem,tripLabel,endItem,handAction} from "./item-trips.mjs";
export function perform(s, cue) {
  // A suspended prop belongs to the presentation of this meeting. This
  // explicit dismissal cannot clear the persistent kitchen or restart a pair.
  if (cue === "meal:stow" || cue === "tea:stow") {
    if (cue === "meal:stow" && s.meal?.stopped && !s.meal.cleanup) mealIntent(s, "meal:clear");
    if (cue === "tea:stow" && s.tea?.stopped) teaIntent(s, "tea:clear");
    return;
  }
  if (s.house?.joint?.witness === s.meal && s.meal &&
      /^(?:my[A-Z]|walkOut$|activity:go:0:|sofa:seat:0:)/.test(cue)) stopSkill(s);
  if(s.itemTrip && /^(release|life:|prop:|my[A-Z]|walkOut|activity:|folio:|sofa:|personal:|tea:|meal:)/.test(cue)){
    endItem(s,"已停下");
    if(cue==="release"||cue==="prop:cancel")return;
  }
  if(s.house?.joint && ["release","prop:cancel","life:end"].includes(cue)){
    stopSkill(s);return;
  }
  if(s.house?.affection && ["release","prop:cancel","patStop","closeRead","life:end"].includes(cue)){
    cancelAffection(s);return;
  }
  if (s.house?.affection && /^(?:my[A-Z]|walkOut$|activity:go:0:|sofa:seat:0:)/.test(cue))
    cancelAffection(s);
  if (s.house?.pair && ["release","prop:cancel","closeRead","life:end"].includes(cue)) {
    endCompany(s);
    return;
  }
  if (s.house && (s.house.pair || s.house.readSeat) && /^(?:my[A-Z]|walkOut|activity:go:0|release|prop:cancel|closeRead)/.test(cue))
    endCompany(s);
  const routed = localScene(s,cue);
  if (visiting(s)) {
    if (!routed) return;
    cue = routed;
    if(/^sofa:(lap|back):0:[01]$/.test(cue)){
      const role=s.places?.roles[0];
      if(role?.seat!=="sofa"||role.phase!=="idle")return handAction(s,cue);
    }
  }
  if (s.rehearsal) takeOver(s);
  if (
    typeof cue !== "string" ||
    curtainIntent(s, cue) ||
    lightIntent(s, cue) ||
    vinylIntent(s, cue) ||
    climateIntent(s, cue) ||
    laundryIntent(s, cue) ||
    plantIntent(s, cue) ||
    mealIntent(s, cue) ||
    teaIntent(s, cue) ||
    nightIntent(s, cue) ||
    sharedIntent(s, cue, perform) ||
    lifecycleIntent(s, cue) ||
    personalIntent(s, cue, (k) => perform(s, k)) ||
    sofaIntent(s, cue, (k) => perform(s, k)) ||
    libraryIntent(s, cue) ||
    objectIntent(s, cue) ||
    dayIntent(s, cue)
  )
    return;
  return performCore(s, cue);
}
function performCore(s, cue) {
  if (patAction(s, cue)) return;
  if (cue === "hug" && s.nearPair && !s.nearPair.release) {
    const h = (s.hug = s.nearPair);
    s.nearPair = null;
    h.start = s.now - (0.92 + h.travel);
    h.squeezeTime = 0;
    return;
  }
  if (s.pat && cue === "hug" && !s.hug) queueForHug(s);
  if (
    s.pat &&
    (Object.hasOwn(PLACE_ACTIONS, cue) ||
      ["home", "closeRead", "release", "read", "come"].includes(cue)) &&
    !(cue === "come" && s.wantHug)
  )
    cancelLayers(s, true);
  if (s.nearPair && (cue === "come" || cue === "home")) {
    s.nearPair.after = cue;
    return;
  }
  if (placesAction(s, cue)) return;
  if (readAction(s, cue)) return;
  if (cue === "hug") {
    if (!s.hug && !s.wantHug) offerHug(s);
    return;
  }
  if (cue === "release") {
    releaseHug(s);
    return;
  }
  if (cue === "home") {
    s.wantHug = 0;
    s.hugStep = null;
  }
  if (s.hug) {
    if (cue === "home" || cue === "come") releaseHug(s, cue);
    return;
  }
  if (cue === "come") {
    s.called++;
    if (s.mode === "game") enter(s, "notice");
    else if (s.mode === "sit") {
      let t = 3.72 - (s.now - s.since);
      enter(s, "rise");
      s.since = s.now - t;
    } else if (["talk", "approach", "return"].includes(s.mode)) enter(s, "approach");
    s.cue = "listen";
    s.cued = s.now;
  } else if (cue === "home") {
    if (["talk", "approach"].includes(s.mode)) enter(s, "return");
    else if (["wait", "notice"].includes(s.mode)) enter(s, "game");
    else if (s.mode === "rise") {
      let t = 3.72 - (s.now - s.since);
      enter(s, "sit");
      s.since = s.now - t;
    }
  } else if (
    ["stay", "listen", "nod", "wave", "offer", "inviteHug", "smile", "lookWindow"].includes(cue)
  ) {
    s.cue = cue;
    s.cued = s.now;
  }
}
function installInteractionInput() {
  const dock = document.querySelector("#dock .bar"),
    log = document.querySelector("#lines");
  if (!dock || !log) return;
  const key = Symbol.for("HD0.room.hug.control");
  window[key]?.();
  const ctrl = new AbortController(),
    opts = { signal: ctrl.signal };
  const removeFan = installFan(opts);
  const removeRain = installRain(opts);
  const removeRhythm = installRhythm(opts);
  const removeObjects = installObjects(opts);
  const removeDays = installDays(dock, opts);
  const removePat = installPat(dock, opts);
  const removeBookInput = installBookInput(dock, opts);
  const removePlaces = installPlaces(dock, opts);
  const removeCompass = installCompass(dock, opts);
  // Only newly submitted local requests; no scan of stored messages or drafts.
  const observer = new MutationObserver((batch) => {
    for (const record of batch)
      for (const line of record.addedNodes) {
        if (line.nodeName !== "P" || !line.querySelector("b.self")) continue;
        const message = line.childNodes[1]?.textContent || "";
        const activity =
          climateRequest(message) ||
          laundryRequest(message) ||
          plantRequest(message) ||
          activityRequest(message);
        if (activity) {
          tripCommands.push(activity);
          continue;
        }
        const touch = interactionRequest(message);
        if (touch) {
          patInputs.push(touch);
          continue;
        }
        const place = placeRequest(message);
        if (place) {
          tripCommands.push(place);
          continue;
        }
        const cmd = readingRequest(message);
        if (cmd && BOOK_CMDS.has(cmd)) bookInput.value = cmd;
      }
  });
  // A Studio message is conversation, never a local controller event.
  if (!ordinaryUI() && !document.documentElement.hasAttribute("data-studio-chat"))
    observer.observe(log, { childList: true });
  window[key] = () => {
    ctrl.abort();
    observer.disconnect();
    removeCompass();
    removePat();
    removeBookInput();
    removePlaces();
    removeDays();
    removeObjects();
    removeFan();
    removeRain();
    removeRhythm();
  };
}
// Do not detach the current room's controls at module-import time. The hot
// loader may still be waiting for the rig, and the book view dereferences
// its parent on every UI frame. Swap only in the synchronous commit pass.
// Repeat ordinary simulation ticks. Never enlarge the physical step or
// trick the browser's media, network, or real-time input clocks.
export function step(s, inp, c, dt) {
  if(s.house&&!s.rehearsal&&(inp.x||inp.z)){
    s.house.present=true;
    if(s.house.affection)cancelAffection(s);
    if(!s.house.moving || s.house.pair || s.house.readSeat)endCompany(s);
    s.house.moving=true;
  } else if(s.house)s.house.moving=false;
  if (!Number.isFinite(dt) || dt <= 0) return;
  const t = s.rehearsal;
  if (t) {
    if (inp.x || inp.z || patInputs.length || tripCommands.length || bookInput.value) takeOver(s);
    t.advancing = true;
  }
  tickCurtains(s, dt);
  const ticks = stepsFor(s, inp);
  try {
    for (let i = 0; i < ticks; i++) {
      advanceRoom(s, inp, c, dt, i === 0);
      if (t) tickRehearsal(s);
      if (checkpoint(s)) break;
    }
  } finally {
    if (t) delete t.advancing;
  }
}
function advanceRoom(s, inp, c, dt, real) {
  // Match the orbit's local right/forward axes during a doorway shot.
  const theta = globalThis[Symbol.for("HD0.terrain.heading")] || 0;
  if (theta && (inp.x || inp.z)) {
    const cs = Math.cos(theta),
      sn = Math.sin(theta);
    inp = { ...inp, x: inp.x * cs - inp.z * sn, z: inp.z * cs + inp.x * sn };
  }
  const before = [loc(s.p), loc(s.a)];
  props(s);
  home(s);
  if (s.climate?.job) {
    patInputs.length = 0;
    if (!s.climate.job.maker && (inp.x || inp.z)) {
      climateIntent(s, "climate:stop");
      inp = { x: 0, z: 0 };
    }
  }
  if (s.laundry?.job) {
    patInputs.length = 0;
    if (s.laundry.job.maker === 0 && (inp.x || inp.z)) {
      laundryIntent(s, "laundry:stop");
      inp = { x: 0, z: 0 };
    }
  }
  if (s.plants?.job) {
    patInputs.length = 0;
    if (s.plants.job.maker === 0 && (inp.x || inp.z)) {
      plantIntent(s, "plant:stop");
      inp = { x: 0, z: 0 };
    }
  }
  if (cleaning(s)) {
    // Stop first; WASD must not steer someone off the step, walk away
    // from the tap, or discard the only copy of a partly washed bowl.
    if (inp.x || inp.z) mealIntent(s, "release");
    inp = { x: 0, z: 0 };
    patInputs.length = 0;
  } else if (mealBusy(s)) {
    if (inp.x || inp.z) mealIntent(s, "release");
    if (s.meal?.stopped) inp = { x: 0, z: 0 };
    patInputs.length = 0;
  }
  if (s.stoolReturn) {
    inp = { x: 0, z: 0 };
    patInputs.length = 0;
  }
  if (teaBusy(s)) {
    if (inp.x || inp.z) teaIntent(s, "release");
    if (s.tea?.stopped) inp = { x: 0, z: 0 };
    patInputs.length = 0;
  }
  if (visiting(s) && patInputs.length) {
    // Legacy touch widgets can propose an interaction, never start one.
    const event = patInputs.splice(0).find(row => row.cmd);
    if (event && !s.house.affection) inviteVisit(s, event.cmd.replace(/Me$/, ""));
  }
  if (s.activities?.flow && patInputs.length) patInputs.length = 0;
  if (carrying(s) && patInputs.length) {
    patInputs.length = 0;
    objectIntent(s, "touch");
  } else {
    if(patInputs.length)localScene(s,"touch");
    applyPatInput(s);
  }
  const diverted = nightMovement(s, inp) || sharedMovement(s, inp);
  if (diverted) inp = { x: 0, z: 0 };
  if (
    s.daily &&
    !(s.activities?.shared?.day && s.activities.shared.away === 0) &&
    (inp.x || inp.z) &&
    s.daily.phase !== "leaving"
  )
    leaveDay(s, "", "walking");
  // Finish a supported rise before giving the floor back to the keyboard.
  const halt = s.daily?.phase === "leaving" && (s.daily.k > 0 || s.daily.arrival?.[0] > 0);
  const job = s.objects.job;
  const holdStep =
    job && (!job.actor || job.kind === "give") && !["walk", "face"].includes(job.phase);
  const contactStep = s.activities?.flow?.actor === 0 && s.activities.flow.contact;
  stepRoom(s, halt || holdStep || contactStep ? { x: 0, z: 0 } : inp, c, dt);
  if (s.pat) for (const h of layers(s)) patTick(s, inp, c, dt, h);
  ledge(s, s.p, 0, before[0], dt);
  ledge(s, s.a, 1, before[1], dt);
  tickDay(s, dt);
  tickObjects(s, inp, dt);
  tickTea(s, dt);
  tickMeal(s, dt);
  tickPlants(s, dt);
  tickLaundry(s, dt);
  tickClimate(s, dt);
  tickNight(s, dt, perform);
  if (real) tickVinyl(s, dt);
  tickShared(s, dt);
  if(s.house)tickCompany(s);
  tickSofa(s, dt);
  tickPersonal(s, dt);
  if(s.itemTrip)tickItems(s,inp,dt);
  tickLifecycle(s, inp, dt);
  tickLibrary(s, inp, dt, () => performCore(s, "read"));
  if (s.hugIntent && (!hugActive(s) || s.hug?.release)) s.hugIntent = null;
}
function stepRoom(s, inp, c, dt) {
  if (dt <= 0) return;
  const a = s.a,
    p = s.p,
    prior = loc(p),
    prev = loc(a);
  s.now += dt;
  const t = s.now - s.since;
  let x = inp.x,
    z = inp.z,
    mag = Math.hypot(x, z);
  for (const action of tripCommands.splice(0)) perform(s, action);
  if (bookInput.value) {
    const k =
      bookInput.value === "toggleBook" ? (sharedBookKey(s)?.cmd ?? "toggleBook") : bookInput.value;
    bookInput.value = "";
    perform(
      s,
      k === "toggleBook"
        ? s.reading || s.wantBook || s.library?.job || s.places?.after === "read"
          ? "closeRead"
          : "read"
        : k,
    );
  }
  if (s.nearPair) {
    const h = s.nearPair;
    if (!h.release && (!s.pat || mag > 0.0001 || h.after || s.wantBook || s.placeQueue?.length)) {
      h.release = s.now;
      h.last = h.clock;
    }
    updateHug(s, dt, prev);
    gait(p, prior, dt);
    return;
  }
  adoptPlaces(s);
  if (s.places) {
    if (!cleaning(s)?.stopped) placeTick(s, inp, c, dt);
    return;
  }
  if (s.wantBook && mag > 0.0001) perform(s, "closeRead");
  if (s.wantBook && !s.hug && !s.reading) {
    if (["approach", "talk"].includes(s.mode)) beginRead(s);
    else if (["game", "return", "sit"].includes(s.mode)) perform(s, "come");
    else if (s.mode === "wait" && d(p, exit) < 0.54) {
      // Step out of the swivel chair's exit lane as part of the requested walk.
      const path = walkPath(loc(p), [3.48, 1.89]);
      const next = path?.find((q) => distance(loc(p), q) > 0.025);
      if (next) {
        x = next[0] - p.x;
        z = next[1] - p.z;
        const length = Math.hypot(x, z);
        x /= length;
        z /= length;
        mag = 1;
      } else {
        s.blockedBook = s.now + 3;
        s.wantBook = false;
      }
    }
  }
  if (s.reading) {
    advanceRead(s, dt, mag, c);
    return;
  }
  if (s.wantHug && s.now >= s.wantHug) {
    s.wantHug = 0;
    s.hugStep = null;
    s.noLane = s.now + 2.8;
  }
  if (mag > 0.0001 && (s.wantHug || s.hug)) releaseHug(s);
  if (s.hug) {
    updateHug(s, dt, prev);
    if (s.hug && mag > 0.0001 && s.hug.wrap < 0.05) {
      const stride = (dt * c.speed * (inp.slow ? 0.52 : 1)) / Math.max(1, mag);
      move(p, x * stride, z * stride, "p", s);
    }
    gait(p, prior, dt);
    return;
  }
  if (mag > 0.0001) {
    const stride = (dt * c.speed * (inp.slow ? 0.52 : 1)) / Math.max(1, mag);
    move(p, x * stride, z * stride, "p", s);
    p.yaw = turn(p.yaw, Math.atan2(x, -z), 1 - Math.exp(-dt * 13));
  } else if (
    !s.library?.job &&
    !s.objects?.job &&
    s.objects?.owner !== 0 &&
    s.activities?.flow?.actor !== 0 &&
    !["return", "game", "sit"].includes(s.mode) &&
    !walkingFor(s, 0)
  )
    p.yaw = turn(p.yaw, angle(p, a), 1 - Math.exp(-dt * 5.3));
  gait(p, prior, dt);
  if (s.mode === "game") {
    s.game += dt;
    return;
  }
  if (s.mode === "notice" && t < 0.67) return;
  if (s.mode === "wait" || s.mode === "notice") {
    if (d(p, exit) < 0.54) {
      if (s.mode !== "wait") enter(s, "wait");
      return;
    }
    enter(s, "rise");
    return;
  }
  if (s.mode === "rise" || s.mode === "sit") {
    const u = s.mode === "rise" ? t : 3.72 - t;
    const shift = clamp((u - 1.36) / 2.36, 0, 1);
    a.x = desk.x + (exit.x - desk.x) * shift;
    a.z = desk.z + (exit.z - desk.z) * shift;
    a.yaw = -1.75;
    if (t >= 3.72) {
      if (s.mode === "rise") {
        Object.assign(a, exit);
        enter(s, "approach");
      } else {
        Object.assign(a, desk, { yaw: 0 });
        enter(s, "game");
      }
    }
    return;
  }
  if (s.mode === "approach" || s.mode === "return") {
    const home = s.mode === "return";
    const wait = s.thresholdWait;
    const reached =
      wait &&
      distance(loc(a), wait.spot) < 0.012 &&
      distance(loc(p), wait.caller) < 0.03 &&
      clear(loc(a), loc(p), sight);
    if (
      !home &&
      (reached || (d(a, p) <= c.distance + 0.045 && shareSpace(loc(a), loc(p)))) &&
      !a.lift &&
      !p.lift
    ) {
      enter(s, "talk");
      if (!s.house?.affection && s.now - s.cued > 1.8) perform(s, "wave");
    } else if (home && d(a, exit) < 0.033) {
      if (d(p, exit) < 0.544) {
        s.blocked = true;
        gait(a, prev, dt);
        return;
      }
      Object.assign(a, exit, { speed: 0, yaw: -1.75 });
      enter(s, "sit");
      return;
    } else {
      if (
        !a.lift &&
        s.now >= s.next &&
        (s.plan.length === 0 ||
          s.blocked ||
          (!home && distance(s.plannedTo || [0, 0], loc(p)) > 0.14))
      ) {
        s.plan = plan(s, c, home);
        s.next = s.now + 0.47;
        s.plannedTo = loc(p);
      }
      while (s.plan.length && distance(s.plan[0], loc(a)) < 0.0001) s.plan.shift();
      if (s.plan.length && !a.lift) {
        const [px, pz] = s.plan[0],
          gap = Math.hypot(px - a.x, pz - a.z),
          v = Math.min(1, (c.companion * dt) / Math.max(0.001, gap));
        a.yaw = turn(a.yaw, Math.atan2(px - a.x, a.z - pz), 1 - Math.exp(-dt * 10));
        move(a, (px - a.x) * v, (pz - a.z) * v, "a", s);
      }
      if (a.lift || distance(prev, loc(a)) > 0.00025) s.stuck = 0;
      else s.stuck = (s.stuck || 0) + dt;
      s.blocked = s.stuck > 0.44;
      if (
        !home &&
        s.blocked &&
        d(a, p) < 1.52 &&
        shareSpace(loc(a), loc(p)) &&
        !a.lift &&
        !p.lift
      ) {
        enter(s, "talk");
        perform(s, "nod");
      }
    }
  }
  alignHug(s, c, dt);
  makeRoom(s, inp, c, dt);
  if (
    s.mode === "talk" &&
    !s.objects?.job &&
    s.objects?.owner !== 1 &&
    s.activities?.flow?.actor !== 1 &&
    !s.yieldPath &&
    !walkingFor(s, 1)
  )
    a.yaw = turn(a.yaw, angle(a, p), 1 - Math.exp(-dt * 6.8));
  gait(a, prev, dt);
  startHug(s);
}
const direct = (_, show) => show();
export function description(s, observe = direct) {
  if (typeof document !== "undefined") {
    if (!paperDOM?.root?.isConnected) observe("controls", installInteractionInput);
    observe("panel.Book", () => showBook(s));
    observe("panel.Places", () => showPlaces(s));
    observe("panel.Objects", () => showObjects(s));
    observe("panel.Pat", () => showPat(s));
    observe("panel.Days", () => showDays(s));
    observe("panel.Rhythm", () => showRhythm(s));
    observe("panel.Fan", () => showFan(s));
    observe("panel.Rain", () => showRain(s));
    // The floating tag belongs to the resident. A visitor going somewhere
    // already has a separate status, and is not the subject of this label.
    if (s.house?.revision >= 0 && !s.house.local && s.places && placeDOM?.partner)
      return placeDOM.partner;
  }
  if (s.library?.job) return jobLabel(s);
  if (s.library?.until > s.now && s.library.notice) return s.library.notice;
  if (s.activities?.flow) {
    const f = s.activities.flow;
    const msg = lifecycleSnapshot(s, f.actor).message;
    if (msg) return msg.replace(/^Astra · /, "");
  }
  const air = climateLabel(s);
  if (air) return air;
  const clothes = laundryLabel(s);
  if (clothes) return clothes;
  const plants = plantLabel(s);
  if (plants) return plants;
  const meal = mealLabel(s);
  if (meal) return meal;
  const tea = teaLabel(s);
  if (tea) return tea.replace(/^Astra · /, "");
  const object = objectLabel(s);
  if (object) return object.replace(/^Astra · /, "");
  const day = dayLabel(s);
  if (day) return day;
  const joint = s.activities?.shared;
  if (joint?.id === "read" && joint.members.length === 2)
    return "共读 · 第 " + (s.activities.actors[joint.owner].book.page * 2 + 1) + " 页";
  if (s.p.lift || s.a.lift)
    return (s.p.lift ? "你 · " : "") + ((s.p.lift || s.a.lift).up ? "撑起身子" : "慢慢落地");
  if (s.patMiss > s.now) return patLabel(s);
  if (s.places) return where(s);
  if (s.reading) return statusReading(s.reading);
  if (s.blockedBook > s.now) return "通往沙发的路被挡住了";
  if (s.hug)
    return {
      open: "向你张开手",
      approach: "轻轻靠近",
      fold: "环住你",
      hold: "抱着你",
      release: "慢慢松开",
    }[s.hug.phase];
  if (s.hugStep) return "侧一步，避开沙发";
  if (s.wantHug && s.mode === "talk") return "转过来抱你";
  if (s.noLane > s.now) return "这里有点挤，换个位置吧";
  const gap = d(s.a, s.p);
  if (s.blocked) return "路被挡住了 · 让一下就能继续";
  return {
    game: "在玩游戏",
    notice: "听见了，正回头",
    wait: "椅子左边有点挤，退后一步",
    rise: "正在离座",
    approach: "正向你走来",
    talk: s.thinking
      ? "在想你的话"
      : s.speaking
        ? "在回答"
        : gap > 1.85
          ? "在看着你 · 可再次呼唤"
          : "在听",
    return: "在回电脑前",
    sit: "正在坐下",
  }[s.mode];
}

export { activityRequest, interactionRequest, placeRequest, readingRequest, performCore, enter };

export { activityCatalog, activitySnapshot } from "./activities.mjs";
export {
  patRequest,
  interact,
  stopInteraction,
  switchInteractionMode,
  holdTouch,
} from "./touch.mjs";

export { windowDisplay, setWindowPreview } from "./window-preview.mjs";
