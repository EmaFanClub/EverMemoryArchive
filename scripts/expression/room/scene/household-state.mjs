import { residentLabel } from "../scene/label.mjs";
import {hd0House,hd0Shared,hd0Labels} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {readHousehold} from "../../../../packages/ema/src/worlds/hd0-view.ts";
export const houseIds=hd0House.map(d=>d.id);
export const sharedIds=hd0Shared.map(d=>d.id);
export const household=x=>readHousehold(x,houseIds,sharedIds);
export {pulseObjects,pulsePhases,readPulse} from "../../../../packages/ema/src/worlds/hd0-view.ts";

export function residentDevice(s){
  const h=s?.house,d=h?.dwelling?.device;
  if(!d||h.local||s.rehearsal||s.now-(h.deviceAt??h.receivedAt)>=32||s.now<h.receivedAt)return;
  const now=liveNow(s)*1000;
  if(now>=d.begin&&now<d.until)return d;
}

export function homeTitle(w){
  const id=w?.active?.[0];
  if(id==="sleep"&&w.glance)return residentLabel+" · "+(w.glance[2]?"回完消息，准备放下手机":"醒了一会儿，正在看手机");
  return houseIds.includes(id)?`${residentLabel} · `+hd0Labels[id]:"";
}
// null: a confirmed idle room. undefined: no current evidence either way.
// An expired activity does not imply that its owner has woken up.
export function residentJob(s) {
  const h = s.house;
  if (!h?.dwelling || h.local || s.rehearsal || s.now - h.receivedAt > 32) return;
  const job = h.dwelling.active;
  if (job && liveNow(s) > job[2] + 1) return;
  return job;
}
export function liveNow(s){
  const h=s.house;
  return h?.recordedAt+(s.now-h?.receivedAt);
}
