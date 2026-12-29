import {planHandle,withdraw,continueConversation,beginPlan,advancePlan,lastResult,cancelPreparation} from "./intent.mjs";
import {invitationBook} from "../../../../packages/ema/src/cognition/encounter.ts";
import {contactId,encounterId,stageStamps} from "./witness.mjs";
import {touchLane} from "./affection.mjs";
import {touches} from "./affection-policy.mjs";
import { visitorActivity } from "./visit-actions.mjs";
import { residentLabel } from "../scene/label.mjs";
import {sceneSignal,voiceFocus,releaseFocus,stepFocus} from "./parallel.mjs";
import { tickAffection, visitorBoundary } from "./affection.mjs";
import { stopWords } from "./affection-policy.mjs";
import { actors, placeOf } from "./activity-model.mjs";
import { available, stopRoute } from "./transitions.mjs";
import { assignLeg, legReady, ownsLeg, retireJourney } from "./places.mjs";
import { sharedIntent } from "./shared.mjs";
import { personalIntent } from "./personal.mjs";
import { teaIntent, teaBusy } from "./tea.mjs";
import {cleanMotion} from "./room-policy.mjs";
import {afterRelease, openSkills, startSkill, immediate, watchSkill, stopSkill, jointPhase} from "./capabilities.mjs";
import {describeWorldFacts} from "../../../../packages/ema/src/world-actions.ts";
import {hd0SceneFacts,hd0Company,hd0House,hd0Join,hd0Gestures,hd0Local} from "../../../../packages/ema/src/worlds/hd0-actions.ts";

// A decision authorizes one visit, not a script. Keep local witnesses
// (book identity, seat, revision, generation) OUT of Studio and memory.
const seated = (s, j) => placeOf(s, j) === "sofa" && s.places?.roles[j]?.down > 0.93;
const at = (s, j) => (["sofa", "desk", "bed"].includes(placeOf(s, j)) ? placeOf(s, j) : "away");
function live(s) {
  return !!s?.house && !s.house.local && !s.rehearsal && s.house.revision >= 0;
}
function free(s) {
  return (
    available(s, 1) &&
    !s.activities?.shared &&
    (!s.tea || s.tea.phase === "served") &&
    !s.house.pair && !s.house.affection &&
    !s.night?.slots?.some(Boolean) &&
    s.house.held == null &&
    !actors(s)[1].book &&
    actors(s).every((a) => a.task !== "nap")
  );
}
function notice(s, text) {
  s.house.pairNote = { text, at: s.now };
}
export function surroundings(s) {
  if (!live(s)) return;
  const a = actors(s)[0],
    seat = at(s, 0);
  const reading = a.task === "read" && a.book?.phase === "read" && s.library.loans?.[0] === a.book.id;
  const music = a.listening && s.vinyl?.phase === "playing";
  const activity = visitorActivity(s, a, seat, reading, music);
  return { seat, activity };
}
function fingerprint(s) {
  const v = surroundings(s);
  return (
    v &&
    [
      encounterId(s.house),
      s.house.layout,
      v.seat,
      v.activity,
      s.places?.roles[0]?.slot,
      actors(s)[0].book?.id,
      s.night?.slots?.[0]?.serial,
      v.activity === "listen" ? s.vinyl?.selected : null,
      v.activity === "listen" ? s.vinyl?.side : null,
    ].join("/")
  );
}
export function softenSpeech(s,chat=false) {
  if(!chat)cancelPreparation(s);
  releaseFocus(s);
  const h = s?.house;
  if (h?.beat && h.beat.out == null) h.beat.out = s.now;
  if (h) h.turn = (h.turn ?? 0) + 1;
  if(h&&chat)continueConversation(s,h.turn);
}
export function endCompany(s, reason = "已停下") {
  const h = s?.house;
  if (!h) return;
  softenSpeech(s);
  if(h.ask)confirmCompany(s,false);
  if (h.readSeat) {
    stopRoute(s, { actor: 0, route: "mySofa", phase: "joining" });
    delete h.readSeat;
  }
  const p = h.pair;
  if (!p) return;
  const c = s.activities?.shared;
  if (p.kind === "tea" && s.tea && teaBusy(s)) teaIntent(s, "release");
  retireJourney(s,p);
  if (c && c.serial === p.serial) {
    const a = actors(s)[1];
    if (p.kind === "read" && !a.book && a.task === "read") a.task = "idle";
    if (p.kind === "listen") a.listening = p.wasListening;
    sharedIntent(s, "life:end", () => {});
  }
  delete h.pair;
  delete h.arrival;
  notice(s, reason);
}

// Text is never a positive motor instruction. Only owner safety controls
// can synchronously withdraw/restore contact permission.
// One fresh visitor turn, not restored chat, an inspector preview or a
// resident tick. Neither the text nor submitting a draft selects an action.
const visitorTurn=new WeakMap(),directed=new WeakSet();
export function commitVisitor(s, raw) {
  if (!live(s)) return;
  const h=s.house;
  const prior=invitations.read(h.ask,s.now)?.turn;
  const carry=prior&&current(s,prior.turn,prior.motion.skill)&&!stopWords(raw);
  if(h.ask&&!carry)confirmCompany(s,false);
  visitorBoundary(s,raw);
  h.quietUntil=s.now+12;
  softenSpeech(s,true);
  h.dialogueEpoch=h.turn;
  if(carry)prior.turn.epoch=h.turn;
  h.withdrawn=stopWords(raw);
  visitorTurn.delete(s);
  if(h.withdrawn)pauseCompany(s);
  else if(typeof raw==="string"&&raw.trim()&&!carry)visitorTurn.set(s,{h,epoch:h.turn});
}
export function pauseCompany(s) {
  stopSkill(s);
  endCompany(s);
}
// Only facts that affect a physical encounter, never the fading activity
// caption. Recompute reach and posture in scopeFor at execution time.
function contactKey(s){
  const roles=s.places?.roles;
  return JSON.stringify([contactId(s.house),at(s,0),at(s,1),roles?.[0]?.slot,roles?.[1]?.slot,
    ...actors(s).map(a=>[a.task,a.book?.id]),s.night?.slots?.map(n=>n?.serial)]);
}
function partnerKey(s){
  const me=actors(s)[0],v=s.vinyl;
  return JSON.stringify([at(s,0),s.places?.roles[0]?.slot,me.task,me.book?.id,
    me.listening&&[v?.selected,v?.side,v?.phase],s.night?.slots?.[0]?.serial]);
}
function scene(s,epoch){
  const h=s.house;
  const v=surroundings(s);
  if(!v)return {live:false,revision:"offline"};
  const phase=h.withdrawn?"interrupted":h.pair?.phase||jointPhase(s)||
    (h.moving||h.affection||s.night?.slots?.some(Boolean)?"blocked":"solo");
  const c={...v,phase,live:true,fish:at(s,1),free:free(s),seated:seated(s,0),
    turn:epoch??h.turn??0,contact:contactKey(s),partner:partnerKey(s),
    gesture:JSON.stringify([contactId(h),at(s,1),at(s,0)]),
    write:JSON.stringify([h.revision,h.dwelling?.rev,h.layout]),
    revision:[fingerprint(s),epoch??h.turn??0,at(s,1),phase].join(":")};
  c.keys=stageStamps(c);
  return c;
}
export function localMask(s){
  if(!live(s)||!s.house.objectsGranted)return 0;
  const available=openSkills(s,()=>scene(s),"preview").port.menu.available;
  return hd0Local.reduce((bits,d,i)=>(!s.house.dwelling||i<4)&&available.includes(d.id)?bits|(1<<i):bits,0);
}
// The inspector must not open an action turn, collect a draft or retain a snapshot.
function observations(s){
  const {seat,activity}=surroundings(s);
  const awareness=sceneSignal(s),doing=s.house.dwelling?.active?.[0];
  return {seat,activity,fish:at(s,1),...(awareness?{awareness}:{}),...(doing?{doing}:{})};
}
export function objectPreview(s){
  if(!live(s))return "";
  return describeWorldFacts(hd0SceneFacts(observations(s)));
}
export function offerTurn(s){
  const turn=prepare(s,"studio");
  const fresh=visitorTurn.get(s);
  visitorTurn.delete(s);
  if(turn&&fresh&&fresh.h===s.house&&fresh.epoch===turn.epoch&&!turn.ticket)
    directed.add(turn);
  return turn;
}
// These are conditional Studio goals, not executable actions or queued steps.
const afterActivity=[...touches,"stand","sofa","desk","bed","sleep_with"];
function prepare(s,source,only){
  if (!live(s))return;
  const h=s.house;
  const context=scene(s);
  const epoch=h.turn??0;
  const plan=planHandle(s);
  if(plan&&source==="studio"&&!only)only=hd0Gestures.map(d=>d.id);
  let owner;
  const {port,trace}=openSkills(s,()=>owner
    ? scene(s,owner.epoch===(h.turn??0)?epoch:undefined) : context,source,only);
  const held=source==="studio"&&invitations.read(h.ask,s.now);
  const ticket=held&&current(s,held.turn.turn,held.skill)?h.ask:undefined;
  const view={v:2,...observations(s),phase:context.phase,actions:port.menu.available};
  if(source==="studio"){
    const feedback=lastResult(s);
    if(feedback)view.feedback=feedback;
    if(!plan&&view.actions.includes("break_activity")){
      const goals=afterActivity.filter(id=>afterRelease(s,context,id));
      if(goals.length){
        view.goals=Object.freeze(goals);
        trace.routes(goals);
      }
    }
  }
  if(ticket)view.pending=held.skill;
  if(touchLane(s,source)==="request"&&touches.some(id=>view.actions.includes(id)||view.goals?.includes(id)))
    view.requested=true;
  owner={plan,dialogue:h.dialogueEpoch,view,goals:view.goals,key:fingerprint(s),keys:context.keys,
    epoch,deadline:s.now+60,book:actors(s)[0].book,port,trace,source,ticket};
  return owner;
}
function current(s,t,skill,epoch=t.epoch){
  return live(s)&&!s.house.withdrawn&&epoch===(s.house.turn??0)&&s.now<t.deadline&&
    t.book===actors(s)[0].book&&
    (skill&&t.keys?.[skill]?t.keys[skill]===scene(s).keys?.[skill]:t.key===fingerprint(s));
}
// A motor may advance the scene clock itself. Only its original dialogue and
// the epoch immediately after it ran can still receive a voice choice.
export function finishFocus(s,turn,epoch,focus){
  if(turn.dialogue!==s.house?.dialogueEpoch||!current(s,turn,undefined,epoch))return;
  const choice=cleanMotion(turn.view,{focus})?.focus;
  if(choice)voiceFocus(s,choice);
}
// State snapshots are structuredClone'd. A clone must not inherit a
// confirmation token, executor, or callback into the old scene.
const invitations = invitationBook();
export function confirmCompany(s,yes) {
  const ticket=s?.house?.ask;
  if(!ticket)return false;
  const ask=invitations.take(ticket)?.turn;
  delete s.house.ask;
  if(!ask)return false;
  if(!yes||s.now>=ask.until){
    ask.turn.port.choose(null,()=>false);
    ask.turn.trace({stage:"cancelled",reason:yes?"expired":"declined"});
    return false;
  }
  return execute(s,ask.turn,ask.motion,ask.id);
}
export function answerTurn(s, turn, motion, id, commit, present=()=>true) {
  if(!turn?.port||turn.port.receipt.stage!=="offered"||invitations.read(s.house?.ask,s.now)?.turn.turn===turn)return false;
  const m=cleanMotion(turn.view,motion);
  const accepting=m?.skill==="sleep_with"&&m.reply==="request";
  if(accepting&&(!directed.delete(turn)||turn.source!=="studio"||s.house?.ask||
      turn.dialogue!==turn.epoch||!present(false)||!current(s,turn,m.skill))){
    turn.port.choose(null,()=>false);
    return false;
  }
  if(m?.cancelGoal){
    turn.port.choose(null,()=>false);
    return turn.source==="studio"&&live(s)&&turn.dialogue===s.house.dialogueEpoch&&s.now<turn.deadline&&
      withdraw(s,turn.plan,()=>stopSkill(s,"interrupted","resident"));
  }
  if(m?.skill&&turn.goals?.includes(m.skill)){
    const can=()=>turn.source==="studio"&&current(s,turn,"break_activity")&&
      s.house.dwelling?.active?.[0]===turn.view.doing&&afterRelease(s,scene(s),m.skill)&&
      (!touches.includes(m.skill)||touchLane(s,"studio")!=="request"||m.reply==="request");
    return beginPlan(s,turn,m,id,commit,present,partnerKey.bind(null,s),can);
  }
  if(m?.focus&&current(s,turn,m.skill)){
    voiceFocus(s,m.focus);
    turn.trace?.({stage:m.focus});
  }
  if(m?.answer){
    turn.port.choose(null,()=>false);
    const held=invitations.read(turn.ticket,s.now);
    if(!current(s,turn,held?.skill)||!held||turn.ticket!==s.house.ask||held.skill!==turn.view.pending)return false;
    return confirmCompany(s,m.answer==="accept");
  }
  if(!m?.skill){
    turn.port.choose(motion?.skill??null,()=>false);
    return false;
  }
  if(s.house?.dwelling&&(hd0House.some(d=>d.id===m.skill)||m.skill==="break_activity")){
    // Revalidate while the message is still current. Only the trusted
    // backend knows the operation. The page returns an opaque receipt id.
    if(turn.source!=="studio"||!current(s,turn,m.skill)||!commit){
      turn.port.choose(null,()=>false);return false;
    }
    const r=turn.port.choose(m.skill,(key,check)=>{
      if(!check()||!current(s,turn,m.skill))return false;
      Promise.resolve(commit(id)).then(result=>{
        if(result?.ok===true)turn.trace({stage:"registered"});
        else turn.port.report("failed",result?.reason==="busy"?"busy":"unconfirmed");
      }).catch(()=>turn.port.report("failed","unconfirmed"));
      return true;
    });
    return r.stage==="started";
  }
  if(!accepting&&current(s,turn,m.skill)&&(["read_with","listen_with","tea"].includes(m.skill)||hd0Company.some(d=>d.id===m.skill))){
    if(s.house.ask)return false;
    // Check the original response lease above. Only then start the
    // visitor's separate confirmation interval, just as the UI does.
    const until=s.now+25;
    turn.deadline=until;
    const ticket=s.house.ask={id,until};
    invitations.open(ticket,{turn,motion:m,id,until},m.skill,until);
    turn.trace({id:m.skill,stage:"pending"});
    return false;
  }
  return execute(s,turn,m,id);
}
function execute(s,turn,m,id){
  const {port}=turn;
  const result=port.choose(m.skill,(skill,check)=>{
    if(!current(s,turn,skill)||!check())return false;
    const h=s.house;
    const started=startSkill(s,skill,port,id,k=>join(s,turn,k,id),turn.source);
    if(!started)return false;
    h.present=true;
    if(turn.source!=="resident"&&!(turn.ticket&&turn.ticket===h.ask&&hd0Gestures.some(a=>a.id===skill)))
      h.turn=turn.epoch+1;
    return true;
  });
  immediate(s,port);
  return result.stage==="started";
}
export function residentSkill(s,skills,skill,id,onEnd){
  const turn=prepare(s,"resident",skills);
  if(turn?.trace)turn.trace.onEnd=onEnd;
  return answerTurn(s,turn,skill?{skill}:undefined,id);
}
function join(s,turn,skill,id){
  const h=s.house;
  if(skill==="leave"){endCompany(s,`${residentLabel}结束了共同活动`);return true;}
  if(!free(s)||!seated(s,0))return false;
  const kind=hd0Join[skill],
    a = actors(s)[1];
  const p = {
    kind,
    id,
    phase: "joining",
    key: partnerKey(s),
    wasListening: a.listening,
    until: s.now + (kind === "tea" ? 175 : 46),
  };
  if (kind === "read" || kind === "listen") {
    sharedIntent(s, "activity:join:1:" + kind, () => {});
    const c = s.activities.shared;
    if (!c || c.id !== kind || c.owner !== 0 || c.job?.actor !== 1) {
      notice(s, "暂时没法一起坐，保留你手里的东西");
      return false;
    }
    p.serial = c.serial;
  } else if (kind === "sit") {
    if (!seated(s,1) && !assignLeg(s,p,"herSofa")) return false;
  } else if (kind === "tea") {
    if (s.tea) return false;
    teaIntent(s, "tea:brew:1");
    if (!s.tea) {
      notice(s, "桌边暂时腾不出手");
      return false;
    }
    s.tea.offerOnly = true;
  } else return false;
  h.pair = p;
  notice(s, kind === "tea" ? `${residentLabel}去准备茶了` : `${residentLabel}愿意一起坐`);
  return true;
}
export function tickCompany(s) {
  const h = s.house;
  if (!h) return;
  stepFocus(s);
  if(h.affection)tickAffection(s);
  const pending=invitations.read(h.ask,s.now);
  if(h.ask&&(!pending||!current(s,pending.turn.turn,pending.skill)))
    confirmCompany(s,false);
  watchSkill(s);
  advancePlan(s,(job,settle)=>{
    // Re-open the registry for exactly one terminal action with a NEW
    // physical witness. The earlier receipt only authorized the prerequisite.
    const terminal=prepare(s,"studio",[job.goal]);
    if(!terminal?.view.actions.includes(job.goal))return false;
    terminal.trace.onEnd=settle;
    // The original joint decision was already accepted. Do not offer
    // another invitation when the exact preparation is acknowledged.
    if(job.goal==="sleep_with")
      return job.m.reply==="request"&&execute(s,terminal,job.m,job.id);
    return answerTurn(s,terminal,job.m,job.id);
  });
  if (h.changed) {
    delete h.changed;
    endCompany(s, `${residentLabel}的安排有了变化`);
    return;
  }
  if (h.beat && (s.now - h.beat.start > 3.2 || s.now - h.beat.out > 0.32)) delete h.beat;
  if (!live(s)) {
    if (h.pair || h.readSeat) endCompany(s);
    return;
  }
  if (h.readSeat) {
    if (s.now > h.readSeat.until || s.places.blocked > s.now) {
      endCompany(s);
      notice(s, "沙发旁的路被挡住了");
    } else if (seated(s, 0) && s.places.active < 0) {
      delete h.readSeat;
      personalIntent(s, "activity:task:0:read", () => {});
      if (!actors(s)[0].book) notice(s, "手边没有可以拿的书");
    }
  }
  const p = h.pair;
  if (!p) return;
  if (!seated(s, 0) || (p.phase === "joining" && (p.key !== partnerKey(s) || s.now > p.until)))
    return endCompany(s, "现场有变化，已停下");
  if (p.kind === "sit" && p.travelId) {
    if (!ownsLeg(s,p,1) || s.places?.blocked > s.now) return endCompany(s);
    if (!legReady(s,p,1)) return;
    retireJourney(s,p);
  }
  if (p.serial) {
    const c = s.activities.shared;
    if (c?.serial !== p.serial || (c.members.length !== 2 && !c.job)) return endCompany(s);
    if (p.kind === "listen" && s.vinyl?.phase !== "playing") return endCompany(s);
    if (c.members.length !== 2 || (p.kind === "read" && c.blend < 1)) return;
  }
  if (p.kind === "tea") {
    if (!s.tea || s.tea.stopped) return endCompany(s);
    if (!s.tea.delivered || s.tea.phase !== "served") return;
  }
  if (!seated(s, 1)) {
    if (p.phase === "joined" || s.places.blocked > s.now) endCompany(s);
    return;
  }
  if (p.phase === "joining") {
    const [me, her] = s.places.roles;
    if (![0, 1].includes(her.slot) || me.slot === her.slot) return endCompany(s);
    p.phase = "joined";
    notice(s, { read: "一起看书", listen: "一起听歌", sit: "一起坐着", tea: "两杯茶已送到" }[p.kind]);
    if (p.id)
      h.arrival = {
        id: p.id,
        revision: h.revision,
        seat: her.slot === 0 ? "sofaWindow" : "sofaInner",
        kind: p.kind,
      };
  }
}
