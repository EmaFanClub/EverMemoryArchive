// A short sensory window, not an intention or an activity. The WeakMap
// cannot enter a scene snapshot, an undo, localStorage or another viewer.
import {isHD0VisitorActivity} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
const sensed=new WeakMap();
export function samplePresence(s,near,activity){
  const h=s?.house, now=s?.now;
  if(!h)return;
  if(!near||!["near","beside"].includes(near)||!isHD0VisitorActivity(activity)||
     !Number.isFinite(now)||h.local||s.rehearsal||!h.dwelling){
    sensed.delete(h);return;
  }
  let a=sensed.get(h);
  if(!a||now<a.last||now-a.last>2){
    a={recent:[],last:now};sensed.set(h,a);
  }
  a.last=now;
  const signature=near+"/"+activity;
  if(signature!==a.candidate){a.candidate=signature;a.since=now;}
  if(now-a.since<.65)return;
  if(near!==a.near)a.recent.push([now,near]);
  if(a.activity&&a.activity!==activity)a.recent.push([now,activity]);
  a.near=near;a.activity=activity;
  a.recent=a.recent.filter(([t])=>now-t<18).slice(-3);
}
export function sceneSignal(s){
  const h=s.house;
  if(!h?.dwelling||!h.foreground||h.local||s.rehearsal)return;
  const a=sensed.get(h),fresh=a?.near&&s.now>=a.last&&s.now-a.last<2;
  return {activity:h.dwelling.active?"working":h.foreground,
    near:fresh?a.near:"none",recent:fresh?a.recent.filter(([t])=>s.now-t<18).map(([,cue])=>cue):[]};
}
// Voice and head can end before, after or between task transitions.
// The lane carries no words, coordinates or callback with motor authority.
export function voiceFocus(s,choice,delivery){
  const h=s.house;
  if(!h||h.local||s.rehearsal||h.withdrawn||h.dwelling?.active?.[0]==="sleep")return;
  if(!["stay","listen","glance"].includes(choice))return;
  h.speechFocus={choice,start:s.now,until:s.now+(choice==="glance"?1.6:choice==="listen"?4:3),
    delivery,revision:h.revision};
}
export function releaseFocus(s){
  const a=s?.house?.speechFocus;
  if(a&&a.out==null){a.out=s.now;a.until=Math.min(a.until,s.now+.32);}
}
export function stepFocus(s){
  const h=s.house,a=h?.speechFocus;
  if(!a)return;
  if(h.local||s.rehearsal||h.dwelling?.active?.[0]==="sleep"||a.revision!==h.revision){
    delete h.speechFocus;return;
  }
  if(s.now<a.until&&a.out==null&&a.choice==="listen"&&s.roomVoice>0)
    a.until=Math.min(a.start+9,Math.max(a.until,s.now+.75));
  if(s.now>=a.until)delete h.speechFocus;
}
