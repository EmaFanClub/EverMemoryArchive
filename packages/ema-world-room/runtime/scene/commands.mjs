import { takeOver } from "./room-clock.ts";
import { stopSkill } from "./capabilities.mjs";
import { endItem, handAction } from "./item-trips.mjs";
import { cancelAffection } from "./affection.mjs";
import { endCompany } from "./companionship.mjs";
import { localScene } from "./shared-home.mjs";
import { visiting } from "./visit-actions.mjs";
import { curtainIntent } from "./indoor.mjs";
import { lightIntent } from "./home.mjs";
import { vinylIntent } from "./vinyl.mjs";
import { climateIntent } from "./climate.mjs";
import { laundryIntent } from "./laundry.mjs";
import { plantIntent } from "./plants.mjs";
import { mealIntent } from "./meal.mjs";
import { teaIntent } from "./tea.mjs";
import { nightIntent } from "./night.mjs";
import { sharedIntent } from "./shared.mjs";
import { lifecycleIntent } from "./lifecycle.mjs";
import { personalIntent } from "./personal.mjs";
import { sofaIntent } from "./sofa.mjs";
import { libraryIntent } from "./library.mjs";
import { objectIntent } from "./objects.mjs";
import { dayIntent } from "./activities.mjs";
import { patAction, queueForHug, cancelLayers } from "./touch.mjs";
import { PLACE_ACTIONS, placesAction } from "./places.mjs";
import { readAction } from "./reading.mjs";
import { offerHug, releaseHug } from "./hug.mjs";
import { enter } from "./mode.ts";

// New commands and follow-ups share the same cancellation and visit checks.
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
    cancelAffection(s,false);
  if (s.house?.pair && ["release","prop:cancel","closeRead","life:end"].includes(cue)) {
    endCompany(s);
    return;
  }
  if (s.house?.pair && /^(?:my[A-Z]|walkOut|activity:go:0|release|prop:cancel|closeRead)/.test(cue))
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

// An accepted activity can issue a physical cue without re-entering dayIntent.
export function performCore(s, cue) {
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
  if (readAction(s, cue, perform)) return;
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
