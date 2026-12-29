import {mealBusy} from "./service.mjs";
import {advanceInterlude,suspendActivity,contactLane} from "../../../../packages/ema/src/cognition/encounter.ts";
import {hd0TouchLimit} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { actors, placeOf } from "./activity-model.mjs";
import { available } from "./transitions.mjs";
import { assignLeg, legReady, ownsLeg, retireJourney } from "./places.mjs";
import { offerHug, releaseHug } from "./hug.mjs";
import { patAction, stopInteraction } from "./touch.mjs";
import { enter } from "./entry.mjs";
import { permits, stopWords, resumeTouch } from "./affection-policy.mjs";

// One transient visit. Never synthesize a menu click, override an independent
// touch layer, move the player's feet, transfer a loan or wake either actor.
export function setAffection(s, enabled) {
  if (!s?.house) return;
  s.house.allowAffection = enabled === true;
  if (!enabled && s.house.affection) cancelAffection(s);
}
function stable(s, j, seat) {
  const r = s.places?.roles[j];
  return seat && r?.seat === seat && r.want === seat && r.phase === "idle" && r.down > 0.93;
}
// Reading may yield the resident's hands for one chosen touch. A display-only
// volume has no id; an actual volume must still be loaned to this actor.
// Neither a menu preview nor a spoken sentence changes the reader's task.
function canCarry(s, her) {
  const { held, foreground } = s.house;
  const b = her.book;
  return foreground === "reading" && her.task === "read" && b && !b.newLines && !her.bookRest &&
    (b.id ?? null) === held && s.library?.loans?.[1] === held &&
    !s.house.pair && !s.activities.shared;
}
export function touchLane(s,source){
  const h=s.house;
  return contactLane(s.now,h.nextTouch??0,h.reopenTouch??Infinity,
    source==="studio"&&h.dialogueEpoch!==undefined&&h.dialogueEpoch===h.turn);
}
export function scopeFor(s, invited = false, requested, source) {
  if(s?.house?.dwelling?.active)return "none";
  const h = s?.house;
  if (
    !h?.allowAffection ||
    h.local ||
    h.revision < 0 ||
    s.rehearsal ||
    h.affection ||
    h.readSeat ||
    h.moving ||
    s.p.lift ||
    s.a.lift ||
    s.daily ||
    s.night?.slots?.some(Boolean) ||
    (s.tea && s.tea.phase !== "served") ||
    mealBusy(s) ||
    s.climate?.job ||
    s.plants?.job ||
    s.laundry?.job ||
    s.yieldPath ||
    !available(s, 1) ||
    !available(s, 0) ||
    h.touchStopped || h.withdrawn || touchLane(s,source)==="cooldown"
  )
    return;
  const [me, her] = actors(s);
  if ((her.book || h.held != null) &&
      (!["hug","pat","kiss"].includes(requested) || her.book?.phase !== "read" || !canCarry(s, her))) return;
  if (me.task === "nap" || her.task === "nap" || s.p.speed > 0.045 || s.a.speed > 0.07)
    return;
  const place = placeOf(s, 0);
  if (h.pair && h.pair.phase !== "joined") return;
  if (s.activities.shared && !h.pair) return;
  if (["sofa","desk","bed"].includes(place) && stable(s, 0, place)) {
    if (place === "sofa" && invited && requested === "hug" && me.book?.phase === "read" && !me.book.newLines)
      return "side";
    return hd0TouchLimit(place, !!me.book || s.activities.shared?.id === "read");
  }
  // A standing surface is not a free approach lane.
  if (place === "bed" || place === "desk") return;
  if (!s.places?.roles[0].seat && !me.book && !h.pair) return hd0TouchLimit("away",false);
}
function note(s, text) {
  s.house.pairNote = { text, at: s.now };
}
// The visible rest is a temporary support, not a shelf transfer. Only
// the resident retains the loan; the writer may advance its bookmark.
function lease(s){
  const h=s.house,her=actors(s)[1];
  return canCarry(s,her)?JSON.stringify([h.foreground,h.held,h.projection]):"";
}
function resume(s,x,event){
  x.interlude=advanceInterlude(x.interlude,lease(s),event);
  return x.interlude.phase;
}
function atSource(s,x){
  const {seat,slot}=x.rest;
  return stable(s,1,seat)&&(seat!=="sofa"||s.places.roles[1].slot===slot);
}
// Ending contact does not put a book back in a distant hand. The visit's
// receipt can be cancelled now; its support must unwind on its own clock.
function pickup(s,x) {
  x.phase="retrieving";
  x.pickup=s.now;
  x.fromSupport=x.rest.k;
}
// Losing the route is not evidence of arrival. A replacement destination
// wins; only the support, never an old action or a retry, may survive it.
function leaveSupported(s,x) {
  const her=actors(s)[1];
  if(x.rest.k===1 && her.book && (her.book.id??null)===x.rest.volume)
    her.bookRest=x.rest;
  x.cancelled=true;
  resume(s,x,"abandon");
  retireJourney(s,x);
  closeVisit(s,x);
}
function finish(s, x) {
  if(x.rest?.k===1 && x.travelId && !ownsLeg(s,x,1))return leaveSupported(s,x);
  retireJourney(s,x);
  if(!x.rest || !x.rest.k || resume(s,x,"finished")!=="returning")
    return closeVisit(s,x);
  delete x.side;
  x.phase="returning";
  x.route=x.interlude.source.route;
  x.until=s.now+48;
  if(atSource(s,x)){
    resume(s,x,"arrived");
    pickup(s,x);
  }else if(!assignLeg(s,x,x.route))leaveSupported(s,x);
}
function closeVisit(s, x) {
  const h = s.house;
  if (h.affection !== x) return;
  delete h.affection;
  h.nextTouch = s.now + 95;
  h.reopenTouch=s.now+2;
  if (!x.contact && !x.stopping) note(s, "这次没能靠近，已停下");
}
export function cancelAffection(s, withdraw = true) {
  const h = s?.house;
  if (!h) return;
  if (withdraw) {
    h.touchStopped = true;
    h.turn = (h.turn ?? 0) + 1;
    delete h.ask;
    if (h.beat) h.beat.out = s.now;
  }
  const x = h.affection;
  if (!x || x.cancelled) return;
  x.cancelled = true;
  x.stopping = true;
  if (x.phase==="returning" || x.phase==="retrieving") return;
  if (x.phase==="folding" || x.phase==="parking") {
    if(x.interlude)resume(s,x,"abandon");
    // A half-lowered volume is still in her hand. Reverse from the actual
    // position instead of completing a fictitious release or snapping back.
    if(x.rest?.k>0)return pickup(s,x);
    return closeVisit(s,x);
  }
  if (x.phase==="walking") return finish(s,x);
  if (x.side) {
    x.fade = s.now;
    x.last = x.weight ?? 0;
    return;
  }
  if (x.kind === "hug") {
    releaseHug(s);
    if (s.mode === "approach") {
      s.plan = [];
      enter(s, "talk");
    }
  } else if (x.layer === s.pat) {
    s.pat.resume = null;
    stopInteraction(s, s.pat.command);
  }
  if (!s.hug && !s.pat) finish(s, x);
}
export function visitorBoundary(s, words) {
  if (!s?.house) return false;
  if (resumeTouch(words)) {
    s.house.touchStopped = false;
    s.house.nextTouch = s.now;
    return false;
  }
  if (!stopWords(words)) return false;
  const active = !!s.house.affection;
  cancelAffection(s);
  return active;
}
function reach(s, x) {
  x.phase = "reaching";
  x.start = s.now;
  if (x.kind === "hug") {
    if (x.seat === "sofa") {
      x.side = true;
      x.weight = 0;
      return true;
    }
    if (s.places) return false;
    offerHug(s);
    s.hugIntent = { mode: "once", oneShot: true, held: false };
    return !!s.wantHug;
  }
  const cmd = x.kind === "pat" ? "patMe" : "kissMe";
  patAction(s, cmd, "once");
  x.layer = s.pat;
  return x.layer?.command === cmd;
}
export function beginAffection(s, kind, { invited = false, id, source = "studio" } = {}) {
  if (!permits(scopeFor(s, invited, kind, source), kind)) return false;
  const h = s.house;
  const seat = s.places?.roles[0].seat || "";
  const x = (h.affection = {
    kind,
    id,
    source,
    revision: h.revision,
    seat,
    phase: "walking",
    until: s.now + 48,
  });
  h.present = true;
  delete h.ask;
  delete h.attention;
  delete h.settling;
  const her = actors(s)[1];
  if (her.task === "window") her.task = "idle";
  if (her.book) {
    x.reading = true;
    const r=s.places?.roles[1];
    if(r&&["desk","sofa","bed"].includes(r.seat)&&stable(s,1,r.seat)){
      const {seat,slot}=r;
      const route=seat==="sofa"?"herSofa"+slot:seat==="desk"?"herDeskSeat":"herBedSeat";
      x.rest={seat,slot,x:s.a.x,z:s.a.z,yaw:s.a.yaw,k:0,volume:her.book.id??null};
      x.interlude=suspendActivity({route,seat,slot},lease(s));
    }
    x.phase = "folding";
    return true;
  }
  return approach(s, x);
}
function approach(s, x) {
  x.phase = "walking";
  const { seat } = x;
  if (seat && !stable(s, 1, seat)) {
    x.route = { sofa: "herSofa", desk: "herDeskSeat", bed: "herBedSeat" }[seat];
    if (!x.route) {
      finish(s, x);
      return false;
    }
    if(!assignLeg(s,x,x.route)){finish(s,x);return false;}
  } else if (!seat && s.places) {
    x.route = "herUp";
    if(!assignLeg(s,x,x.route)){finish(s,x);return false;}
  } else if (!reach(s, x)) {
    finish(s, x);
    return false;
  }
  return true;
}
export function tickAffection(s) {
  const h = s.house,
    x = h?.affection;
  if (!x) return;
  const recovering=x.phase==="returning" || x.phase==="retrieving";
  if(recovering && lease(s)!==x.interlude.lease)return leaveSupported(s,x);
  if(x.phase==="returning" && (!ownsLeg(s,x,1) || s.now>x.until))return leaveSupported(s,x);
  if (
    !x.cancelled &&
    (h.local ||
      h.changed ||
      s.rehearsal ||
      h.revision !== x.revision ||
      (!recovering && (h.moving || (s.places?.roles[0].want || "") !== x.seat)) ||
      (x.reading && (!canCarry(s, actors(s)[1]) || h.dwelling?.active)) ||
      s.now > x.until ||
      (!recovering && ((s.places?.roles[0].seat || "") !== x.seat ||
        s.places?.blocked > s.now)))
  ) {
    if (s.places?.blocked > s.now && !h.changed && !h.local) note(s, "过道太窄，暂时没法靠近");
    cancelAffection(s, false);
    return;
  }
  if (x.phase === "folding") {
    if (!actors(s)[1].book.open) {
      if(!x.rest)approach(s,x);
      else { x.phase="parking";x.start=s.now; }
    }
    return;
  }
  if(x.phase==="parking"){
    x.rest.k=Math.min(1,(s.now-x.start)/1.32);
    if(x.rest.k===1){
      x.rest.since=s.now;
      if(resume(s,x,"released")==="yielded")approach(s,x);
      else cancelAffection(s,false);
    }
    return;
  }
  if(x.phase==="returning"){
    if(!atSource(s,x) || !legReady(s,x,1))return;
    if(resume(s,x,"arrived")!=="recovering")return cancelAffection(s,false);
    retireJourney(s,x);
    pickup(s,x);
  }
  if(x.phase==="retrieving"){
    x.rest.k=Math.max(0,(x.fromSupport??1)-(s.now-x.pickup)/1.32);
    if(!x.rest.k){resume(s,x,"reclaimed");closeVisit(s,x);}
    return;
  }
  if (x.phase === "walking") {
    if (s.places && !ownsLeg(s,x,1)) return cancelAffection(s,false);
    if (x.seat ? !legReady(s,x,1) || !stable(s,1,x.seat) : s.places) return;
    retireJourney(s,x);
    if (!reach(s, x)) finish(s, x);
    return;
  }
  if (x.side) {
    const age = s.now - x.start;
    if (!x.stopping && age >= 5.75) {
      x.stopping = true;
      x.fade = s.now;
      x.last = x.weight;
    }
    x.weight = x.stopping ? x.last * Math.max(0, 1 - (s.now - x.fade) / 0.84) : Math.min(1, age / 1.62);
    x.response = Math.max(0, Math.min(1, (x.weight - 0.35) / 0.65));
    if (x.weight === 1) x.contact = true;
    if (x.stopping && !x.weight) finish(s, x);
    return;
  }
  if (x.kind === "hug") {
    if (s.hug?.phase === "hold" && s.hug.response > 0.9) x.contact = true;
    if (!s.wantHug && !s.hug) finish(s, x);
  } else {
    if (!x.layer || s.pat !== x.layer) return finish(s, x);
    if (x.layer.weight > 0.95) x.contact = true;
  }
}
