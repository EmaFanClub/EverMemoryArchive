import {planDetail} from "../../../../packages/ema/src/action-plan.ts";
import {touches} from "./affection-policy.mjs";

// Only the chosen intention lives here. A later conversation can withdraw it
// with the same opaque handle, but cannot inherit its permissions or its ACK.
const active=new WeakMap();
const feedback=new WeakMap();
const release="break_activity";
export const planning=s=>active.has(s);
export const planHandle=s=>active.get(s)?.handle;
function preparing(s){
  const j=active.get(s);
  return j?.step===release?j:undefined;
}
export function continueConversation(s,epoch){
  const j=preparing(s);
  if(j&&j.epoch===epoch-1)j.epoch=epoch;
}
export function withdraw(s,handle,stop){
  const j=active.get(s);
  if(!j||j.handle!==handle)return false;
  j.withdrawn=true;
  if(j.step===release)finish(s,j,"cancelled");
  else stop();
  return true;
}
export function lastResult(s){
  const f=feedback.get(s);
  return f&&s.now<f.until&&Date.now()<f.expires?{...f.receipt}:undefined;
}
function signal(s,{goal,step},status){
  feedback.set(s,{until:s.now+300,expires:Date.now()+300000,receipt:{goal,step,status}});
}
function finish(s,j,status,cause){
  if(active.get(s)!==j)return;
  active.delete(s);
  signal(s,j,status);
  const phase=j.step===release?"prepare":"perform";
  if(status==="cancelled"&&j.withdrawn)cause="withdrawn";
  const detail=planDetail(status,{phase,cause})??planDetail(status,{phase});
  j.trace({id:j.goal,stage:status,reason:cause,detail});
}
export function cancelPreparation(s){
  const j=preparing(s);
  if(j)finish(s,j,"cancelled","interrupted");
}
export function isHandover(s,frame){
  const j=preparing(s);
  return !!j&&s.house.dwelling?.active?.[0]===j.doing&&frame.home?.rev===j.serial+1&&
    frame.home.active===null&&frame.habitat.revision===j.revision+1&&
    frame.habitat.layout===j.layout&&frame.habitat.hand===null&&frame.activity==="resting";
}
function valid(s,j){
  const h=s.house;
  return h===j.owner&&!h.changed&&!h.local&&!s.rehearsal&&!h.moving&&!h.withdrawn&&
    h.objectsGranted&&(!touches.includes(j.goal)||h.allowAffection&&!h.touchStopped)&&
    !h.ask&&!h.pair&&!h.joint&&!h.affection&&!s.daily&&!s.night?.slots?.some(Boolean)&&
    (h.discontinuity??0)===j.generation&&(h.turn??0)===j.epoch&&h.layout===j.layout&&
    s.now-h.receivedAt<=32&&j.present(h.dwelling?.rev===j.serial)&&j.partner()===j.anchor;
}
export function beginPlan(s,turn,m,id,commit,present,partner,can){
  const h=s.house;
  if(active.has(s)||!commit||!can())return false;
  const j={goal:m.skill,step:release,handle:{},owner:h,epoch:turn.epoch,generation:h.discontinuity??0,
    layout:h.layout,partner,anchor:partner(),present,trace:turn.trace,id,m,
    serial:h.dwelling.rev,revision:h.revision,doing:turn.view.doing,
    until:s.now+16,expires:Date.now()+16000};
  active.set(s,j);
  let ready=false;
  try{ready=present(false)&&valid(s,j);}catch{/* No live witness. */}
  if(!ready||active.get(s)!==j){
    finish(s,j,"rejected");
    return false;
  }
  const r=turn.port.choose(release,(_,check)=>{
    if(!check()||!valid(s,j)||!can()||active.get(s)!==j)return false;
    // Only the original reply can confirm this operation.
    Promise.resolve(commit(id)).then(x=>{
      if(active.get(s)!==j)return;
      if(x?.ok===true&&x.serial===j.serial+1)j.ack=true;
      else if(x?.reason==="busy")finish(s,j,"rejected","busy");
      else finish(s,j,"unconfirmed","unconfirmed");
    }).catch(()=>finish(s,j,"unconfirmed"));
    return true;
  });
  if(r.stage!=="started"||active.get(s)!==j){
    finish(s,j,"rejected");
    return false;
  }
  signal(s,j,"preparing");
  j.trace({id:j.goal,stage:"preparing"});
  return true;
}
export function advancePlan(s,run){
  const j=preparing(s);
  if(!j)return;
  const h=s.house,w=h?.dwelling;
  if(!w||!valid(s,j)){
    const denied=h===j.owner&&(!h.objectsGranted||(touches.includes(j.goal)&&!h.allowAffection));
    return finish(s,j,"cancelled",denied?"permission":"interrupted");
  }
  if(s.now>=j.until||Date.now()>=j.expires)return finish(s,j,"unconfirmed","expired");
  if(w.rev===j.serial&&h.revision===j.revision&&w.active?.[0]===j.doing)return;
  // Neither an ACK alone nor seeing someone awake proves our operation.
  if(w.rev!==j.serial+1||h.revision!==j.revision+1||w.active!==null||
     h.held!=null||h.foreground!=="resting")return finish(s,j,"cancelled","changed");
  if(!j.ack||s.now<h.riseUntil||active.get(s)!==j)return;
  j.step=j.goal;
  signal(s,j,"acting");
  j.trace({id:j.goal,stage:"acting"});
  const settle=(status,detail)=>finish(s,j,status,detail?.cause);
  try {
    if(!run(j,settle))settle("rejected");
  }catch{settle("failed");}
}
