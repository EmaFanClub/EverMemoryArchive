import {hd0SkillObject} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {houseIds} from "../scene/household-state.mjs";
// Bind an authenticated Studio reply, not a guessed message or client action,
// to the one physical writer. A closed/stale page cannot start it later.
export function houseBroker(observer,channel,clock=Date.now,{ambient=false}={}){
  const pending=new Map();
  function remember(x,r,frame){
    pending.delete(x.client);
    const w=frame?.home,chosen=r?.motion?.skill;
    // Only this one interruption may be committed. Never accept a list
    // of steps, a different terminal target, or a client-supplied command.
    const skill=x.room?.goals?.includes(chosen)?"break_activity":chosen;
    if(!w||r?.ok!==true||x.id!==r.id||r.sceneChanged||frame.status!=="ready"||
       frame.habitat?.revision!==x.revision||!x.room?.actions.includes(skill))return;
    if(r.motion?.target!==undefined&&hd0SkillObject(chosen)?.id!==r.motion.target)return;
    if(skill==="break_activity"?!w.active:!houseIds.includes(skill)||!w.available.includes(skill))return;
    if(pending.size>=32)pending.delete(pending.keys().next().value);
    pending.set(x.client,{id:x.id,skill,revision:x.revision,serial:w.rev,until:clock()+5000});
  }
  async function confirm({client,id}){
    const p=pending.get(client);
    const expired={ok:false,reason:"stale"};
    if(!p||id!==p.id)return expired;
    pending.delete(client);
    const f=observer.read(client);
    if(clock()>=p.until||f?.status!=="ready"||p.revision!==f.habitat?.revision||p.serial!==f.home?.rev)return expired;
    const answer=await channel.send(client,{op:"house",revision:p.revision,serial:p.serial,skill:p.skill});
    if(answer?.ok===true&&answer.serial===p.serial+1)return {ok:true,serial:answer.serial};
    return {ok:false,reason:answer?.reason==="busy"?"busy":"unconfirmed"};
  }
  async function serve({client,...request}){
    const {revision,serial,skill}=request;
    const stale={ok:false,reason:"stale"};
    // Permission to use an object is not permission to send an observation.
    // Bind the operation here; the channel checks its exact wire shape.
    if("op" in request || "cue" in request && !ambient)
      return {ok:false,reason:"invalid"};
    const f=observer.read(client);
    if(f?.status!=="ready"||revision!==f.habitat?.revision||serial!==f.home?.rev||
       !f.home?.visitor?.includes(skill))return stale;
    if("bite" in request ? request.bite!==f.home.bites+1 : skill==="meal" && "bites" in f.home)return stale;
    return channel.send(client,{op:"serve",...request});
  }
  return {remember,confirm,serve};
}
