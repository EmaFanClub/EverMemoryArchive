import {hd0Stage,hd0Gestures,hd0House,hd0Company,hd0Join,hd0DeviceBusy} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {actionStamps,evidenceClock} from "../../../../packages/ema/src/cognition/encounter.ts";
const observations=evidenceClock(), contacts=evidenceClock();
export const contactId=h=>(h.discontinuity??0)+":"+contacts.token(h,serial(h));
const serial=h=>JSON.stringify([h.revision,h.dwelling?.rev]);
export const encounterId=h=>observations.token(h,serial(h));
export function factsOf(frame){
  if(frame?.status!=="ready"||!frame.home||!frame.habitat||
      !Number.isSafeInteger(frame.habitat.layout)||typeof frame.habitat.at!=="string"||
      typeof frame.activity!=="string"||!Array.isArray(frame.home.available))return;
  const {revision,...body}=frame.habitat;
  const {rev,...environment}=frame.home;
  if(!Number.isSafeInteger(revision)||!Number.isSafeInteger(rev))return;
  return JSON.stringify([frame.activity,body,environment]);
}
// Shared by the transport and the scene. A pulse, lamp, plant or other
// inventory change says nothing about the actors. Still pin the reader,
// activity, seat and grant set. Never infer equivalence from a bare rev.
export function contactFacts(frame){
  if(!factsOf(frame))return;
  const {at,hand,page,version}=frame.habitat;
  return JSON.stringify([frame.activity,at,hand,page,version,frame.home.active,frame.home.available,hd0DeviceBusy(frame.home.device)]);
}
// Server and viewer agree on which actions transfer across a refresh.
// A writer keeps its original CAS pair. A seat invitation is not a write.
const writers=new Set([...hd0House.map(d=>d.id),"break_activity"]);
const gestures=new Set(hd0Gestures.map(d=>d.id));
const joint=new Set([...Object.keys(hd0Join),...hd0Company.map(d=>d.id),"leave"]);
// Device use is a World fact, not a second Room lease. Keep speech, a
// hands-free expression and withdrawal, never a new physical commitment.
export const alongsideDevice=id=>gestures.has(id)&&id!=="wave"||id==="invite"||id==="leave";
export const persistent=id=>writers.has(id);
export const transient=id=>hd0Stage.some(d=>d.id===id)&&!persistent(id);
export const physicalSkill=id=>gestures.has(id)||["hug","pat","kiss","invite"].includes(id);
export function stageStamps(c){
  return actionStamps(hd0Stage,{
    actor:c.contact,phase:c.phase,gesture:c.gesture,partner:c.partner,write:c.write
  },id=>persistent(id)?["actor","phase","write"]:
    gestures.has(id)||id==="invite"?["gesture","phase"]:
    joint.has(id)?["actor","phase","partner"]:["actor","phase"]);
}
export function witness(h,frame){
  const key=factsOf(frame);
  if(key&&h.revision===frame.habitat.revision&&h.dwelling?.rev===frame.home.rev){
    observations.observe(h,serial(h),key);
    contacts.observe(h,serial(h),contactFacts(frame));
  }
}
