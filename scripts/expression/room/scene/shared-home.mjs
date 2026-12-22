import { startContact } from "../../../../packages/ema/src/expression/contact.ts";
import { contactCommand, observedLeaf } from "./book-contact.mjs";
import {isHandover} from "./intent.mjs";
import { visiting, handleVisit } from "./visit-actions.mjs";
import {observeHouse,stageHouse,walkToWork} from "./dwelling-pose.mjs";
import { personalNightCue } from "./night-model.mjs";
import { seatedZ } from "./sofa-layout.mjs";
// The server owns book placement. The local director owns the player and all
// staged interactions. Never copy back a full display frame as a room command.
import {library} from './library.mjs';
import {actors} from './activity-model.mjs';
import {lounge} from './sofa.mjs';
import {initPlaces,residentLaneFree} from './places.mjs';
import {residentSite} from './resident.mjs';
import {continueApproach,stopSkill} from './capabilities.mjs';
import {retireVisitSleeper} from './night.mjs';
import {household} from './household-state.mjs';
import {readHabitat} from './resident-state.mjs';

export function liveStage(s) {
  s.house={revision:-1,layout:-1,local:false,held:null};
  const l=library(s);
  l.preview=true; // never overwrite the separate rehearsal's library
  l.bins.sofa??=[];
}

export function localScene(s,cue) {
  if (visiting(s)) return handleVisit(s, cue);
  if (s.house?.affection && ["come","wave","nod"].includes(cue)) return;
  if (personalNightCue(s, cue)) {
    s.house.present = true;
    return;
  }
  if(s.house&&!s.rehearsal&&/^(my[A-Z]|walkOut$)/.test(cue))s.house.present=true;
  if(s.house && !s.rehearsal && /^(?:(?:activity|sofa):(?:task:0:(?:read|idle)|(?:listen|prev|next|pin|ribbon):0|go:0:sofa)|vinyl:(?:listen|play|pause|stop))$/.test(cue)){
    s.house.present=true;
    return;
  }
  if(s.house?.pair?.kind==="read"&&["nextPage","prevPage"].includes(cue))return;
  if(s.house && typeof cue==="string" && !/^(my[A-Z]|walkOut$|home:light:|prop:lamp|folio:(select|pin|night|table|sofa|home|lower)|vinyl:select)/.test(cue))
    s.house.local=true;
}

// A life revision also advances on rest, reflection or a new page. Compare
// successive *reported* poses, not the reported seat with the rendered body:
// an accepted visit may have moved her since the last report.
function projection(h, frame) {
  const job = frame.home?.active;
  return JSON.stringify([h.at,frame.activity,h.hand,h.version,job?.[0],job?.[1]]);
}

function followDestination(s, pose, frame) {
  const h=s.house, role=s.places.roles[1], goal=pose.places.roles[1];
  // Cold opens / time gaps project the latest scene. In a continuous visit,
  // a genuine new destination goes through the usual foot and seat solver.
  if (!h.projection || h.dwelling?.active || frame.home?.active ||
      !h.dwelling || !frame.home || s.now-h.receivedAt>32 ||
      s.rehearsal || s.daily || s.night?.slots?.[1]) return false;
  const dest=residentSite(pose.here);
  if (!dest || role.seat===dest || !residentLaneFree(s.places,dest)) return false;
  if (s.night?.slots?.[0] && s.night.slots[0].id!=="sleep") return false;
  if (dest==="sofa" || role.seat!=="sofa") role.slot=goal.slot;
  role.want=dest;
  return true;
}

function updateSpread(s,frame,h,make) {
  const state=s.house;
  // A reading heartbeat can advance the page without changing the decision.
  if(!state.local&&state.page!==h.page&&h.hand!==null){
    const next=make(frame);
    if(next){
      const her=actors(s)[1], book=structuredClone(actors(next)[1].book);
      // Accept the new spread without reopening a cover in the middle of a hug.
      if(state.affection?.reading&&book&&her.book?.id===book.id){
        book.open=her.book.open;
        book.phase=her.book.phase;
      }
      if (h.revision <= state.revision + 1 && !state.affection && !state.joint)
        observedLeaf(her.book, book);
      her.book=book;
      state.page=h.page;
    }
  }
}

import {witness} from "./witness.mjs";
export function mergeHome(s,frame,make) {
  // A transport rollback is not an equivalent refresh. Do not adopt its
  // pose, or let a later valid heartbeat resurrect a previously issued offer.
  const h=s?.house,f=frame?.habitat;
  if(h&&frame?.status==="ready"&&(f?.revision<h.revision||f?.layout<h.layout||
     frame.home?.rev<h.dwelling?.rev))h.discontinuity=(h.discontinuity??0)+1;
  const merged=projectHome(s,frame,make);
  if(merged&&s.house&&!s.house.local&&!s.rehearsal)witness(s.house,frame);
  return merged;
}
function projectHome(s,frame,make) {
  const h=frame?.status==="ready"&&readHabitat(frame.habitat);
  const state=s?.house;
  if(!h||!state||!Number.isSafeInteger(h.layout)||h.revision<state.revision||h.layout<state.layout)return false;
  const l=library(s);
  const same=state.layout===h.layout&&state.revision===h.revision;
  if(frame.home&&state.dwelling?.rev>frame.home.rev)return false;
  const key=projection(h,frame);
  const unchanged=!state.local && !s.rehearsal && state.projection===key;
  // An arriving real occupation wins over an accepted local one. Do not
  // acknowledge the new revision until the old support has unwound; the live
  // feed presents its latest frame again. Revision-only refreshes keep moving.
  const changedHome=state.dwelling&&frame.home?.rev>state.dwelling.rev&&state.projection!==key;
  const handover=!state.local&&!s.rehearsal&&!unchanged&&(h.revision>state.revision||changedHome);
  if(handover&&(state.joint||s.night?.slots[1]?.visitRemainder)){
    if((state.dwelling&&!household(frame.home))||!make(frame))return false;
    if(state.joint){
      if(state.joint.phase!=="leaving")stopSkill(s,"changed");
      return false;
    }
    if(retireVisitSleeper(s))return false;
  }
  // In-flight book transfers and shared arrivals retain their strict checks.
  const heldHere=l.loans?.[0];
  const sameLoan=heldHere==null || (heldHere!==h.hand && h.bins.table.includes(heldHere));
  const refresh=unchanged && state.layout===h.layout && !state.changed &&
    (!state.affection?.reading || (state.held===h.hand && frame.home && !frame.home.active &&
      frame.activity==="reading" && !state.dwelling?.active)) && (!state.pair || (sameLoan && state.held===h.hand)) &&
      (!s.activities?.flow || (s.activities.flow.actor===0 && s.activities.flow.contact && sameLoan)) && !l.job;
  if((same&&!changedHome) || refresh){
    updateSpread(s,frame,h,make);
    if(!same){
      continueApproach(s,h.revision);
      state.revision=h.revision;
    }
    observeHouse(s,frame);
    if(!state.local && !state.projection) state.projection=key;
    return true;
  }
  // No delayed dispatch across a change in authoritative pose.
  if(state.affection&&!state.local){state.changed=true;return false;}
  // A superseding layout must not wait indefinitely for a held transfer.
  const localFlow = s.activities?.flow;
  if (localFlow?.actor === 0 && localFlow.contact && !sameLoan && h.layout > state.layout) {
    contactCommand(s, 0, "cancel");
  }
  // Do not displace an item during a local pickup, or snap an actor out of a pair.
  let mine=l.loans?.[0];
  if(s.reading||s.wantBook||l.job||s.activities?.flow)return false;
  if(mine!=null && (h.hand===mine || !h.bins.table.includes(mine))){
    if(state.local)return false;
    if(state.pair){state.changed=true;return false;}
    const me=actors(s)[0];
    if(me.book?.id!==mine)return false;
    // A real move wins over a local preview. Do not put the volume back
    // on the table or send the visitor's bookmark to the owner.
    me.book=null;
    if(me.task==="read")me.task="idle";
    mine=l.loans[0]=null;
    delete state.ask;
    state.pairNote={text:"书的位置变了，已保留本地书签",at:s.now};
  }
  if(state.pair && !state.local){
    const p=state.pair;
    const sofa=s.places?.roles[1]?.slot===0?"sofaWindow":"sofaInner";
    if(p.phase==="joined" && h.at===sofa && h.hand==null && frame.activity==="resting" && state.layout===h.layout) {
      state.revision=h.revision;
      state.projection=key;
      observeHouse(s,frame);
      return true;
    }
    if(h.revision!==state.revision || state.layout!==h.layout){state.changed=true;return false;}
  }
  if(l.loans?.[1]!=null&&l.loans[1]!==state.held)return false;
  const guestChanged=state.revision!==h.revision||changedHome;
  // A release does not transport the body back to the last book marker.
  // Preserve its support until the seat solver takes it from here.
  const released=guestChanged&&!state.local&&!s.rehearsal&&state.held==null&&
    isHandover(s,frame)&&!!household(frame.home)&&!!make(frame);
  if(released&&state.dwelling.active[0]==="sleep"&&s.places?.roles[1].seat==="bed")
    state.riseUntil=s.now+1.45;
  const needsPose=guestChanged&&!state.local&&!unchanged&&!released;
  const pose=needsPose?make(frame):null;
  if(pose){
    const mark=stageHouse(s,pose,frame);
    const slot=pose.places.roles[1];
    const player=s.places?.roles[0];
    if((player?.seat&&player.seat===slot.seat&&player.slot===slot.slot)||
      s.hug||s.pat||s.nearPair||(s.daily&&!s.daily.solo)||s.placeQueue?.length||
      Math.hypot(s.p.x-pose.a.x,s.p.z-pose.a.z)<.38)return false;
    if(!s.places)initPlaces(s);
    if(!walkToWork(s,frame,mark)&&!followDestination(s,pose,frame)){
      if(s.places.active>=0)return false;
      Object.assign(s.a,{x:pose.a.x,z:pose.a.z,yaw:pose.a.yaw,speed:0});
      s.places.roles[1]=structuredClone(slot);
    }
    const actor=actors(s)[1], source=actors(pose)[1];
    const previous = actor.book;
    delete actor.displayTransfer;
    // Project the existing receipt only at the actual support, without locking
    // the visitor's route. A cold start or a skipped decision is not a pickup.
    const atSupport = h.at === "night" || h.at === "table";
    if (atSupport && state.revision >= 0 && h.revision === state.revision + 1 &&
        !state.local && state.support === h.at && s.places.active < 0 &&
        Math.hypot(s.a.x - pose.a.x, s.a.z - pose.a.z) < .04) {
      const taking = !previous && source.book && l.bins[h.at]?.at(-1) === h.hand;
      const dropping = previous?.id != null && !source.book && h.bins[h.at]?.at(-1) === previous.id;
      if (taking || dropping) actor.displayTransfer = {
        actor: 1, site: h.at, phase: taking ? "lifting" : "lowering", contact: startContact(),
        book: taking ? source.book : previous,
      };
    }
    actor.task=source.task;
    if(source.book)actor.book=structuredClone(source.book);
    else delete actor.book;
    lounge(s).people[1].window=pose.sofa.people[1].window;
  } else if(needsPose)return false;
  if(unchanged)updateSpread(s,frame,h,make);
  if(!state.local&&guestChanged)state.projection=key;
  // A local interaction may be in progress: reserve the official hand but
  // never put a prop into the staged actor's hands on a heartbeat.
  l.bins={...structuredClone(h.bins),bin:[]};
  l.vase=h.vase;
  l.loans=[mine??null,h.hand];
  l.change++;
  state.revision=h.revision;
  state.layout=h.layout;
  state.held=h.hand;
  state.support=h.at;
  state.page=h.page;
  observeHouse(s,frame);
  return true;
}

// Only an explicit return can replace an actor from rehearsal. Start with
// the authoritative pose. Never carry the simulated partner, lap pillow,
// shared loan, consent, command or an old animation into the real visit.
export function carryReader(old,next){
  const role=old?.places?.roles?.[0], me=old?.activities?.actors[0];
  const book=me?.book, h=next?.house;
  if(!old?.house?.local || !h || h.local || h.revision<0 || old.rehearsal ||
     old.daily || old.activities?.flow || old.library?.job || old.places?.active>=0 ||
     role?.seat!=="sofa" || role.want!=="sofa" || role.down<.99 || role.phase!=="idle" ||
     me?.task!=="read" || book?.phase!=="read" || book.newLines || h.held===book.id ||
     old.library?.loans?.[0]!==book.id || !next.library.bins.table.includes(book.id)) return false;
  const companion=next.places.roles[1];
  if(companion.seat==="sofa" && role.slot===companion.slot) return false;
  const z=seatedZ(role.slot,0);
  if(!Number.isFinite(z) || Math.hypot(old.p.x-next.a.x,z-next.a.z)<.38)return false;
  Object.assign(next.p,{x:old.p.x,z,yaw:old.p.yaw,speed:0});
  Object.assign(next.places.roles[0],{seat:"sofa",site:"sofa",want:"sofa",slot:role.slot,phase:"idle",down:1});
  Object.assign(actors(next)[0],{task:"read",book:structuredClone(book)});
  next.library.loans[0]=book.id;
  h.present=true;
  lounge(next);
  return true;
}
