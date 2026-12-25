import {ActionPlans,planChoices,planDetail} from "../../../../packages/ema/src/action-plan.ts";
import {touches} from "./affection-policy.mjs";

// The world supplies affordances. It cannot select a preferred goal.
// Only a current, reciprocal decision can use the joint terminal. An outgoing
// invitation by itself is never a reason to break an activity.
const release="break_activity";
const terminal=[...touches,"stand","sofa","desk","bed","sleep_with"];
const edges=[
  {id:release,prepare:true,requires:["occupied"],remove:["occupied"],add:["available"]},
  ...terminal.map(id=>({id,requires:["available"]}))
];
const plans=new ActionPlans();
const pending=new WeakMap();
const handles=new WeakMap();
const withdrawn=new WeakSet();
export const planHandle=s=>handles.get(s);
export function continueConversation(s,epoch){
  const j=pending.get(s);
  if(j&&j.epoch===epoch-1)j.epoch=epoch;
}
export function withdraw(s,handle,stop){
  if(!handle||handles.get(s)!==handle)return false;
  // Only this explicit, current actor choice can witness a withdrawal.
  withdrawn.add(handle);
  // Do not stop something else if this plan has already ended.
  if(pending.has(s))plans.cancel(s);
  else stop();
  return true;
}
const feedback=new WeakMap();
export const planning=s=>!!plans.active(s);
export function goalMenu(s,view,can){
  if(s.house.held!=null||!view.doing||!view.actions.includes(release)||view.phase!=="solo"||
      s.house.ask||planning(s)||s.house.changed||s.house.moving)return new Map();
  return planChoices(["occupied"],edges,e=>e.prepare||can(e.id));
}
export function lastResult(s){
  const f=feedback.get(s);
  return f&&s.now<f.until&&Date.now()<f.expires?{...f.receipt}:undefined;
}
function signal(s,token,status){
  feedback.set(s,{until:s.now+300,expires:Date.now()+300000,receipt:{goal:token.goal,step:token.step,status}});
}
export function cancelPreparation(s){
  const j=pending.get(s);
  if(j){j.reason="interrupted";plans.cancel(s);}
}
export function isHandover(s,frame){
  const j=pending.get(s);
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
  if(planning(s)||!commit||!turn.routes?.has(m.skill)||!can())return false;
  const goal=m.skill;
  const j={goal,owner:h,epoch:turn.epoch,generation:h.discontinuity??0,layout:h.layout,partner,
    anchor:partner(),present,turn,id,m,serial:h.dwelling.rev,revision:h.revision,doing:turn.view.doing,
    until:s.now+16,expires:Date.now()+16000};
  // A valid answer may cross one observation refresh. Do not give a
  // later reply, a different visitor or a cloned scene this capability.
  const token=plans.choose(s,turn.routes,goal,r=>{
    const actorStopped=withdrawn.has(handles.get(s));
    handles.delete(s);
    pending.delete(s);
    signal(s,r,r.status);
    const phase=r.step===goal?"perform":"prepare";
    const cause=r.status==="cancelled"&&actorStopped?"withdrawn":j.reason;
    const detail=planDetail(r.status,{phase,cause})??planDetail(r.status,{phase});
    turn.trace({id:goal,stage:r.status,reason:cause,detail});
  });
  if(!token)return false;
  handles.set(s,{});
  j.token=token;
  pending.set(s,j);
  if(!plans.claim(s,token,()=>present(false)&&valid(s,j)&&can()))return false;
  const r=turn.port.choose(release,(_,check)=>{
    if(!check()||!valid(s,j)||!can())return false;
    // commit is bound to the original reply, never an operation chosen by JS.
    Promise.resolve(commit(id)).then(x=>{
      if(plans.active(s)!==token)return;
      if(x?.ok===true&&x.serial===j.serial+1)j.ack=true;
      else {
        j.reason=x?.reason==="busy"?"busy":"unconfirmed";
        plans.settle(s,token,j.reason==="busy"?"rejected":"unconfirmed");
      }
    }).catch(()=>plans.settle(s,token,"unconfirmed"));
    return true;
  });
  if(r.stage!=="started"){plans.settle(s,token,"rejected");return false;}
  signal(s,token,"preparing");
  turn.trace({id:goal,stage:"preparing"});
  return true;
}
export function advancePlan(s,run){
  const j=pending.get(s);
  if(!j)return;
  const h=s.house,w=h?.dwelling;
  if(!w||!valid(s,j)){
    j.reason=h===j.owner&&(!h.objectsGranted||(touches.includes(j.goal)&&!h.allowAffection))
      ?"permission":"interrupted";
    return plans.cancel(s);
  }
  if(s.now>=j.until||Date.now()>=j.expires){
    j.reason="expired";
    return plans.settle(s,j.token,"unconfirmed");
  }
  if(w.rev===j.serial&&h.revision===j.revision&&w.active?.[0]===j.doing)return;
  // Neither an ACK alone nor seeing someone awake proves our operation.
  if(w.rev!==j.serial+1||h.revision!==j.revision+1||w.active!==null||
     h.held!=null||h.foreground!=="resting"){
    j.reason="changed";return plans.cancel(s);
  }
  if(!j.ack||s.now<h.riseUntil)return;
  pending.delete(s);
  const next=plans.settle(s,j.token,"completed");
  if(!next||!plans.claim(s,next,()=>valid(s,j)))return;
  signal(s,next,"acting");
  j.turn.trace({id:j.goal,stage:"acting"});
  const settle=(status,detail)=>{
    j.reason=detail?.cause;
    return plans.settle(s,next,status);
  };
  try {
    if(!run(j,settle))settle("rejected");
  }catch{settle("failed");}
}
