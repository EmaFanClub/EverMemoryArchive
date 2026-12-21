import { residentLabel } from "../scene/label.mjs";
import {hd0House,hd0Shared,hd0Labels} from "../../../../packages/ema/src/worlds/hd0-actions.ts";

export const houseIds=hd0House.map(d=>d.id);
export const sharedIds=hd0Shared.map(d=>d.id);
export const pulseObjects=["tea","dishes","lamp","curtain","rack","cooler","plant.living","plant.shelf","plant.desk","plant.balcony"];
export const pulsePhases=["batch","busy","routine","cooldown","thinking","failed","judged","expired","limited"];
export function readPulse(p){
  if(!p||!pulsePhases.includes(p.phase)||!Number.isSafeInteger(p.count)||p.count<0||p.count>60||
    !Array.isArray(p.objects)||p.objects.length>4||!p.objects.every(k=>pulseObjects.includes(k)))return;
  return {phase:p.phase,count:p.count,objects:[...p.objects]};
}
const range=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const epoch=x=>range(x,4102444800)&&x>946684800;

// Indicator only. A device is not an item grant, a visit or an action.
function readDevice(d){
  if(!d||typeof d!=="object"||Array.isArray(d)||Reflect.ownKeys(d).length!==5||
     !["world","via","phase","begin","until"].every(k=>Object.hasOwn(d,k)))return;
  const {world,via,phase,begin,until}=d;
  if(world==="qqbot"&&["phone","computer"].includes(via)&&["opening","active","posted"].includes(phase)&&
     Number.isSafeInteger(begin)&&Number.isSafeInteger(until)&&begin>=946684800000&&until<4102444800000&&
     until>begin&&until-begin<=120000)return {world,via,phase,begin,until};
}

export function residentDevice(s){
  const h=s?.house,d=h?.dwelling?.device;
  if(!d||h.local||s.rehearsal||s.now-(h.deviceAt??h.receivedAt)>=32||s.now<h.receivedAt)return;
  const now=liveNow(s)*1000;
  if(now>=d.begin&&now<d.until)return d;
}

export function household(x){
  if(!x||x.v!==1||!range(x.rev,Number.MAX_SAFE_INTEGER))return;
  const {state,plants,available,active}=x;
  if(!Array.isArray(state)||state.length!==6||
    ![2,1,1,1,2,2].every((top,i)=>range(state[i],top)))return;
  if(!Array.isArray(plants)||plants.length!==4||
    !plants.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>range(n,100))))return;
  if(!Array.isArray(available)||available.length>houseIds.length||
    new Set(available).size!==available.length||!available.every(id=>houseIds.includes(id)))return;
  if(active!==null&&(!Array.isArray(active)||active.length!==3||
    !houseIds.includes(active[0])||!epoch(active[1])||!epoch(active[2])||
    active[2]<=active[1]||active[2]-active[1]>43200||available.length))return;
  let props={};
  const device=readDevice(x.device);
  if(device)props.device=device;
  const g=x.glance;
  if(active?.[0]==="sleep"&&Array.isArray(g)&&g.length===3&&g.every(n=>range(n,4102444800000))&&
      active[1]*1000<=g[0]&&g[1]<=active[2]*1000&&g[1]-g[0]>=6000&&g[1]-g[0]<=120000&&
      (!g[2]||g[2]>=g[0]&&g[2]<=g[1]))props.glance=[...g];
  if("cups" in x||"visitor" in x){
    const {cups,visitor}=x;
    if(!Array.isArray(cups)||cups.length!==2||!cups.every(x=>range(x,150))||
       Boolean(cups[1])!==Boolean(state[1])||!Array.isArray(visitor)||visitor.length>sharedIds.length||
       new Set(visitor).size!==visitor.length||!visitor.every(id=>sharedIds.includes(id)))return;
    Object.assign(props,{cups:[...cups],visitor:[...visitor]});
    if("plates" in x){
      const sides=x.plates;
      if(!Array.isArray(sides)||sides.length!==2||!sides.every(n=>range(n,2))||
        state[0]!== (sides.includes(1)?1:sides.includes(2)?2:0)||
        (visitor.includes("meal")&&sides[0]!==1)||(available.includes("meal")&&sides[1]!==1))return;
      props.plates=[...sides];
      if("bites" in x){
        if(!range(x.bites,3)||x.bites&&sides[0]!==1)return;
        props.bites=x.bites;
      }
    }
  }
  const pulse=readPulse(x.pulse);
  return {v:1,rev:x.rev,...props,...(pulse?{pulse}:{}),...(typeof x.night==="boolean"?{night:x.night}:{}),state:[...state],plants:plants.map(p=>[...p]),available:[...available],active:active&&[...active]};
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
