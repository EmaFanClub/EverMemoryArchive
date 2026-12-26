import {planning,cancelPreparation} from "./intent.mjs";
import {WorldActionRegistry} from "../../../../packages/ema/src/world-actions.ts";
import {beginJoint,advanceJoint} from "../../../../packages/ema/src/cognition/joint-session.ts";
import {dayIntent,leaveDay} from "./activities.mjs";
import {mealIntent} from "./meal.mjs";
import {sofaIntent} from "./sofa.mjs";
import {hd0House,hd0Company,hd0Catalog,hd0Gestures,hd0Join,hd0Local,hd0Plants,hd0Places,hd0DeviceBusy} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {trackTurn} from "./action-trace.mjs";
import {alongsideDevice} from "./witness.mjs";
import {touchLane,scopeFor,beginAffection,cancelAffection} from "./affection.mjs";
import {permits,touches} from "./affection-policy.mjs";
import {blocked,service} from "./service.mjs";
import {placesAction} from "./places.mjs";
import {stopRoute} from "./transitions.mjs";
import {garden,moist,clean} from "./plant-state.mjs";
import {plantIntent} from "./plants.mjs";
import {home,lightIntent} from "./home.mjs";
import {setCurtains} from "./indoor.mjs";

const registry=new WorldActionRegistry("hd0");
registry.register(hd0Catalog);
const running=new WeakMap();
const expressive=new WeakMap();
// The existing Escape handler checks this before consuming a key in the UI.
export const soloPending=s=>planning(s)||!!running.get(s)?.local || !!s?.house?.joint;
export function jointPhase(s){
  const phase=s.house?.joint?.phase;
  // A screen may still be in use by one person after the other walks away.
  if(phase&&s.activities?.shared?.day&&s.activities.shared.away!=null)return "blocked";
  return phase==="leaving"?"blocked":phase;
}
const route={sofa:"herSofa",desk:"herDeskSeat",bed:"herBedSeat",stand:"herUp"};
const lamps={lamp_dim:1,lamp_bright:2,lamp_off:0};
const curtains={curtain_open:1,curtain_close:0,curtain_auto:"auto"};
const has=(list,id)=>list.some(x=>x.id===id);
export function setWorldObjects(s,enabled){
  if(!s?.house)return;
  s.house.objectsGranted=enabled===true;
  if(!enabled&&(running.get(s)?.local||s.house.joint))stopSkill(s,"changed");
}
function scope(s,id,source){
  const normal=scopeFor(s,false,id,source);
  // The side variant is a pose, not an exception to a stop or cooldown.
  return normal==="gentle"&&id==="hug"?scopeFor(s,true,id,source):normal;
}
function allowed(s,context,id,source){
  const {seat,activity,fish,phase,free,seated}=context;
  if(!context.live)return "offline";
  if(phase==="interrupted")return "paused";
  const world=s.house.dwelling;
  if(hd0DeviceBusy(world?.device)&&!alongsideDevice(id))return "busy";
  if(id==="wave"&&(world?.active||s.house.foreground==="reading"||s.house.foreground==="browsing"||
      s.activities?.actors[1].book||s.tea||s.meal||s.sofa?.pillow))return "busy";
  if(world?.active){
    if(id==="break_activity")return s.house.objectsGranted||"permission";
    if(!has(hd0Gestures,id)||world.active[0]==="sleep")return "busy";
  }else if(id==="break_activity")return "not_needed";
  if(has(hd0Gestures,id))return true;
  if(id==="leave")return (s.house.pair||s.house.joint)&&["joining","joined"].includes(phase)||"not_needed";
  if(phase==="joining"||phase==="blocked"||running.has(s)||s.house.ask)return "busy";
  if(touches.includes(id)){
    if(!s.house.allowAffection||s.house.touchStopped)return "permission";
    if(touchLane(s,source)==="cooldown")return "busy";
    return permits(scope(s,id,source),id)||"location";
  }
  if(id==="invite")return phase==="solo"?true:"busy";
  if(Object.hasOwn(hd0Join,id)){
    if(!free||phase!=="solo")return "busy";
    if(seat!=="sofa"||!seated)return "location";
    if(id==="tea"&&s.tea)return "busy";
    if(id==="sit_with"&&fish==="sofa")return "not_needed";
    return ["tea","sit_with"].includes(id)||hd0Join[id]===activity||"requires_partner";
  }
  if(world&&(has(hd0House,id)||has(hd0Company,id))){
    if(!s.house.objectsGranted)return "permission";
    if(id==="refill"&&phase==="joined"&&s.house.pair?.kind==="tea"&&s.tea?.phase==="served")
      return world.available.includes(id)||"not_needed";
    if(!free||phase!=="solo"||s.house.readSeat||blocked(s,1)||service(s)||s.daily)return "busy";
    if(has(hd0House,id)){
      if(id.startsWith("curtain_")&&s.windowPreview)return "busy";
      return world.available.includes(id)||"not_needed";
    }
    if(id==="pillow")return seated&&fish==="sofa"&&s.places.roles[1].down>.93&&!s.sofa?.pillow||"location";
    if(activity==="read"||s.activities?.actors[0].book||blocked(s,0)||s.meal||s.sofa?.pillow)return "busy";
    return true;
  }
  if(!has(hd0Local,id))return "unsupported";
  if(!s.house.objectsGranted)return "permission";
  if(!free||s.house.moving||s.house.readSeat||blocked(s,1)||service(s))return "busy";
  if(has(hd0Places,id))return (id==="stand"?fish!=="away":fish!==id)||"not_needed";
  if(has(hd0Plants,id)){
    const [action,pot]=id.split("_"),item=garden(s).pots[pot];
    if(!item)return "location";
    return !(action==="water"&&moist(item)||action==="wipe"&&clean(item))||"not_needed";
  }
  if(Object.hasOwn(lamps,id))return home(s).levels.floor!==lamps[id]||"not_needed";
  if(Object.hasOwn(curtains,id))return !s.windowPreview&&s.curtains!==curtains[id]||"not_needed";
  return "unsupported";
}
// Counterfactual availability is read-only; never pass a predicted
// snapshot to an executor or let it stand in for the fresh registry check.
export function afterRelease(s,c,id){
  if(!s.house.dwelling?.active||!s.house.objectsGranted||running.has(s)||
     !c.live||!c.free||c.phase!=="solo"||s.house.moving||s.house.changed)return false;
  const future={...s,house:{...s.house,dwelling:{...s.house.dwelling,active:null}}};
  return allowed(future,c,id,"studio")===true;
}
export function openSkills(s,read,source="studio",only){
  let trace,initial,latest;
  const port=registry.open(()=>{
    const c=read();
    initial??=c;
    latest=c;
    const actionKeys=c.live&&c.keys?Object.fromEntries(
      Object.entries(c.keys).map(([id,key])=>[id,JSON.stringify([c.turn,key])])):undefined;
    return {actor:"resident",revision:c.revision,actionKeys,availability:id=>
      only&&!only.includes(id)?"unsupported":allowed(s,c,id,source)};
  },{onReceipt:r=>{
    if(!trace)return;
    // Only the local inspector sees this distinction. Never send a scene
    // snapshot or reason text with the outcome.
    if(r.reason==="changed"&&r.id){
      const reason=!latest.live?"offline":s.house.touchStopped||s.house.withdrawn?"interrupted":
        latest.turn!==initial.turn?"superseded":
        latest.seat!==initial.seat||latest.fish!==initial.fish?"seat_changed":
        latest.phase!==initial.phase||latest.contact!==initial.contact?"contact_changed":"changed";
      trace({...r,reason});
    }else trace(r);
  }});
  if(source!=='preview')trace=trackTurn(port.menu,source,!!s.house.dwelling);
  return {port,trace};
}
export function startSkill(s,id,port,nonce,join,source="studio"){
  const h=s.house;
  if(has(hd0Gestures,id)){
    const old=expressive.get(s);
    if(old)old.port.report("cancelled","interrupted");
    h.beat={start:s.now,kind:id};
    expressive.set(s,{port,beat:h.beat});
    return true;
  }
  if(id==="invite")return true; // Only a spoken invitation, no partner movement.
  if(id==="leave"){
    if(!h.joint)return join(id);
    stopSkill(s,"interrupted","resident");
    return true;
  }
  const job={id,port,revision:h.revision,until:s.now+190,local:has(hd0Local,id)};
  if(has(hd0Company,id)){
    if(id==="pillow"){
      sofaIntent(s,"sofa:pillow:1",()=>{});
      job.pillow=s.sofa?.pillow;
      if(!job.pillow)return false;
    }else if(id==="meal_with"){
      mealIntent(s,"meal:cook:1");
      job.meal=s.meal;
      if(job.meal?.maker!==1)return false;
      job.until=s.now+480;
    }else{
      const kind=({game_with:"game",tv:"tv",web_with:"web",sleep_with:"sleep"})[id];
      dayIntent(s,"life:"+kind);
      job.day=s.daily;
      if(job.day?.id!==kind)return false;
    }
    // Reached only through a confirmed request, never a draft or an invitation.
    h.joint=beginJoint(job.day??job.pillow??job.meal,["visitor","resident"]);
  }else if(touches.includes(id)){
    if(!beginAffection(s,id,{id:nonce,source,invited:scope(s,id,source)==="side"}))return false;
    job.touch=h.affection;
  }else if(Object.hasOwn(hd0Join,id)){
    if(!join(id))return false;
    job.pair=h.pair;
  }else if(has(hd0Plants,id)){
    const [action,pot]=id.split("_");
    plantIntent(s,"plant:"+action+":1:"+pot);
    const p=s.plants?.job;
    if(!p||p.id!==pot||p.maker!==1||p.action!==action)return false;
    job.plant=p;
  }else if(has(hd0Places,id)){
    placesAction(s,route[id]);
    job.place=id;
    job.until=s.now+48;
    if(!s.places&&!s.placeQueue?.includes(route[id]))return false;
  }else if(Object.hasOwn(lamps,id)){
    lightIntent(s,"home:light:floor:"+lamps[id]);
    return home(s).levels.floor===lamps[id];
  }else if(Object.hasOwn(curtains,id)){
    return setCurtains(s,curtains[id])&&s.curtains===curtains[id];
  }else return false;
  running.set(s,job);
  return true;
}
export function immediate(s,port){
  if(port.receipt.stage==="started"&&running.get(s)?.port!==port&&expressive.get(s)?.port!==port)
    port.report("completed");
}
// Entry can complete while the activity is still running. Track its exact
// instance independently; a later solo task must never be stopped by an old job.
function syncJoint(s){
  const h=s.house, session=h.joint;
  if(!session)return;
  const v=session.witness;
  let signal;
  if(v===s.daily&&!v.night){
    if(v.phase==="leaving")signal="superseded";
    else if(v.phase==="doing")signal="arrived";
  }else if(v===s.sofa?.pillow){
    if(v.next!==v.guest)signal="superseded";
    else if(v.k>.99)signal="arrived";
  }else if(v===s.meal&&!v.stopped&&v.phase!=="done"){
    if(v.phase==="eat")signal="arrived";
  }else signal="departed";
  if(!signal)return;
  const next=advanceJoint(session,v,{type:signal});
  if(next.phase==="ended")delete h.joint;
  else h.joint=next;
}
function withdrawJoint(s,why,member){
  const h=s.house, session=h?.joint;
  if(!session)return;
  const v=session.witness;
  const next=advanceJoint(session,v,why==="interrupted"?{type:"withdraw",member}:{type:"superseded"});
  if(next===session)return;
  h.joint=next;
  if(v===s.daily&&!v.night&&v.phase!=="leaving"){
    const shared=s.activities?.shared;
    // Do not send an already detached visitor through the joint rise routine.
    if(shared?.day===v.serial&&shared.away===0)leaveDay(s,"herUp");
    else dayIntent(s,"life:end");
  }
  if(v===s.meal&&v.phase!=="done")mealIntent(s,"release");
  if(v===s.sofa?.pillow)sofaIntent(s,"sofa:rise",()=>{});
}
export function stopSkill(s,why="interrupted",member="visitor"){
  cancelPreparation(s);
  const e=expressive.get(s);
  if(e){
    e.port.report("cancelled",why);
    if(e.beat===s.house.beat)e.beat.out=s.now;
    expressive.delete(s);
  }
  withdrawJoint(s,why,member);
  const j=running.get(s);
  if(!j)return;
  running.delete(s);
  if(j.touch&&s.house.affection===j.touch)cancelAffection(s,false);
  if(j.plant&&s.plants?.job===j.plant)plantIntent(s,"plant:stop");
  if(j.place)stopRoute(s,{actor:1,route:route[j.place],phase:"joining"});
  j.port.report("cancelled",why);
}
// Only a motion that already started may span an otherwise identical
// observation. Pending choices and invitation receipts keep their old lease.
export function continueApproach(s, revision) {
  const job = running.get(s), h = s.house;
  if (!job || job.revision !== h.revision) return;
  if (job.touch) {
    if (h.affection !== job.touch || job.touch.cancelled) return;
    job.touch.revision = revision;
  } else if (job.pair) {
    if (job.pair !== h.pair) return;
  } else if (!job.place && (!h.joint || h.joint.witness!==(job.day??job.pillow??job.meal))) return;
  job.revision = revision;
}
export function watchSkill(s){
  syncJoint(s);
  if(s.house.joint&&(s.house.local||s.rehearsal||s.house.changed||!s.house.objectsGranted))
    return stopSkill(s,"changed");
  const e=expressive.get(s);
  if(e){
    if(e.beat!==s.house.beat||e.beat.out!=null||s.house.changed||s.house.local||s.rehearsal){
      e.port.report("cancelled","interrupted");expressive.delete(s);
    }else if(s.now-e.beat.start>=3.2){
      e.port.report("completed");expressive.delete(s);
    }
  }
  const j=running.get(s);
  if(!j)return;
  const h=s.house;
  if(h.local||s.rehearsal||h.changed||h.revision!==j.revision||j.local&&!h.objectsGranted)
    return stopSkill(s,"changed");
  if(s.now>j.until)return stopSkill(s,"expired");
  const finish=ok=>{running.delete(s);j.port.report(ok?"completed":"failed",ok?undefined:"unconfirmed");};
  if(j.day){
    if(j.day!==s.daily||j.day.phase==="leaving"||j.day.night)return stopSkill(s);
    if(j.day.phase==="doing"&&(["game_with","sleep_with"].includes(j.id)||j.day.live))finish(true);
  }else if(j.meal){
    if(j.meal!==s.meal||j.meal.stopped)return stopSkill(s);
    if(j.meal.phase==="done")finish(true);
  }else if(j.pillow){
    if(j.pillow!==s.sofa?.pillow||j.pillow.next!==j.pillow.guest)return stopSkill(s);
    if(j.pillow.k>.99)finish(true);
  }else if(j.touch){
    if(j.touch.cancelled)return stopSkill(s);
    if(j.touch.contact)j.port.report("contact");
    if(h.affection!==j.touch)finish(j.touch.contact===true);
  }else if(j.pair){
    if(h.pair!==j.pair)return stopSkill(s);
    if(j.pair.phase==="joined")finish(true);
  }else if(j.plant){
    const v=j.plant;
    if(v.cancelled)return stopSkill(s);
    if(s.plants?.job!==v){
      const last=s.plants?.last;
      finish(last?.actor===1&&last.id===v.id&&last.action===v.action&&!last.cancelled&&
        (v.action==="check"||v.action==="water"&&last.ml>0||v.action==="wipe"&&last.wiped));
    }
  }else if(j.place){
    const r=s.places?.roles[1];
    if(j.place==="stand"?!r?.seat&&!r?.want&&!(s.places?.active>=0):
      r?.seat===j.place&&r.want===j.place&&r.phase==="idle"&&r.down>.93)finish(true);
    else if(s.places?.blocked>s.now)finish(false);
  }
}
