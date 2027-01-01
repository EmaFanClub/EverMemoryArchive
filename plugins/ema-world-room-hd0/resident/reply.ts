import { randomBytes, randomUUID } from "node:crypto";
import type { ActorBinding, ScenePort } from "@prism-shadow/ema-actor/clock.js";
import { remoteActivityHint } from "../src/hd0-view.ts";

type LiveBody = {
  v:number; source:string; space:string; actor:string; at:number;
  current:{activity?:unknown; sleep?:[number,number]; glance?:{begin:number; readyAt:number; until:number; token:string; posted:number}};
  events?:{at:number; source?:string; kind:string}[];
  media?:("phone"|"computer")[];
  device?:{world:string; via:string; phase:string; begin:number; until:number};
};

function body(port:ScenePort,b:ActorBinding) {
  const snap=port.body?.() as LiveBody|undefined,now=Date.now();
  if(!snap?.current||snap.v!==1||snap.source!==b.source||snap.space!==b.space||snap.actor!==b.persona||
     !Number.isSafeInteger(snap.at)||now-snap.at>120000||snap.at>now+1000)throw Error("stale body");
  return {snap,now};
}

export function shows(port:ScenePort,b:ActorBinding,world:string,via:string,begin:number) {
  if(world!=="qqbot")return false;
  const {snap,now}=body(port,b), d=snap.device;
  return d?.world===world && d.via===via && d.begin===begin && ["active","posted"].includes(d.phase) &&
    Number.isSafeInteger(d.until) && d.until<=begin+120000 && now>=begin && now<d.until;
}

type Reply=NonNullable<ScenePort["reply"]>;
type Glance=(token:string,phase:"begin"|"posted"|"end")=>boolean;

// The host owns the grant and the turn. Only the live resident can move a device.
export function reply(port:ScenePort,b:ActorBinding,gesture:Glance,
  ...[world,access,owns]:Parameters<Reply>):ReturnType<Reply> {
  if(world!=="qqbot")return;
  const {snap,now}=body(port,b), {sleep,glance}=snap.current;
  if(sleep!==undefined&&(!Array.isArray(sleep)||sleep.length!==2||!sleep.every(Number.isSafeInteger)||
      sleep[0]*1000>now||sleep[1]*1000<=now))throw Error("sleep transition");
  if(!access){
    if(!sleep)return;
    throw Error("unbound person");
  }
  if(!sleep){
    const media=snap.media?.filter(v=>v==="phone"||v==="computer")??[];
    return {
      scope:"awake", interrupt:false, canReply:media.length>0,
      hint:remoteActivityHint(snap.current.activity,snap.at,now),
      async prepare(passive,via,valid) {
        if(!passive)throw Error("Device reply needs an open window");
        const held=snap.device;
        const choice=via??(held?.world===world && held.begin<=now && now<held.until
          ? media.find(v=>v===held.via) : undefined)??media[0];
        if(!choice||!media.includes(choice))throw Error("No available reply device");
        const session={via:choice,...access,token:randomBytes(32).toString("hex")};
        const change=async(phase:"opening"|"active"|"posted")=>{
          if(!owns()||!port.world)throw Error("Device owner changed");
          const ack=await port.world({op:"world.device",session:{...session,phase}});
          const view=ack?.device as LiveBody["device"];
          if(!owns()||ack?.ok!==true||view?.world!==world||view.via!==choice||view.phase!==phase||
             !Number.isSafeInteger(view.begin)||!Number.isSafeInteger(view.until)||view.until<=Date.now()||
             typeof ack.delay!=="number"||!Number.isSafeInteger(ack.delay)||ack.delay<0||ack.delay>3000)
            throw Error("Device unavailable");
          return {begin:view.begin,delay:ack.delay};
        };
        const {begin,delay}=await change("opening");
        const cancel=async()=>{
          try {
            if(owns())await port.world?.({op:"world.device",session:{...session,phase:"cancelled"}});
          } catch { /* The bounded lease expires on its own. Never retry a lost ACK. */ }
        };
        try {
          if(delay)await new Promise<void>(ok=>setTimeout(ok,delay+20));
          if(!valid())throw Error("Device turn expired");
          await change("active");
        } catch(error) {
          await cancel();
          throw error;
        }
        return {cancel,async posted(){await change("posted")},valid(){
          if(!valid())return false;
          const {device}=body(port,b).snap;
          return device?.world===world && device.via===choice && device.phase==="active" &&
            device.begin===begin && Date.now()<device.until;
        }};
      }
    };
  }
  const recent=snap.events?.some(x=>x?.source==="bedside"&&x.kind==="activity"&&Number.isSafeInteger(x.at)&&
    x.at>=Math.max(access.since,sleep[0]*1000)&&x.at<=now);
  const state=glance&&glance.until>now
    ? "你刚才短暂醒来拿起了手机。"+(glance.posted?"刚才的回复已发出。":"还没有确认发送。")
    : (recent?"这段睡眠中，你之前曾短暂醒来拿起手机，随后放下继续睡了。":"")+"你在睡眠中，手机有新提醒。";
  return {
    scope:sleep.join(":"), interrupt:true, canReply:true,
    hint:"\n【此刻的身体】"+state+"可以不回应。只有选择实际回复，才会先自动短暂醒来、在床上拿起手机再发；连续回复时沿用手里的手机。放下后继续原来的睡眠。这不是已经发送的凭据，不必解说动作，不向群里透露私下信息。\n",
    async prepare(passive,via,valid,onPickup) {
      if(via&&via!=="phone")throw Error("Only the bedside phone is reachable");
      const token=randomUUID();
      if(!passive||!gesture(token,"begin"))throw Error("cannot interrupt sleep");
      const change=(phase:"posted"|"end")=>{if(owns())gesture(token,phase);};
      const cancel=()=>change("end");
      try {
        const current=()=>{
          if(!valid())return;
          const {current:{glance},device}=body(port,b).snap;
          if(glance?.token!==token||device?.world!==world||device.via!=="phone"||
             device.begin!==glance.begin||device.until!==glance.until)return;
          return {readyAt:glance.readyAt,phase:device.phase,until:device.until};
        };
        const action=current();
        if(!action||!Number.isSafeInteger(action.readyAt)||action.readyAt>=action.until)
          throw Error("resident did not acknowledge phone");
        const lifting=action.readyAt-Date.now();
        if(lifting>0)await new Promise<void>(done=>setTimeout(done,lifting));
        const ready=()=>{
          const device=current();
          return !!device && (device.phase==="active"||device.phase==="posted") && Date.now()+3000<device.until;
        };
        if(!ready())throw Error("Device turn expired");
        onPickup();
        return {valid:ready,posted:()=>change("posted"),cancel};
      } catch(err) {
        cancel();
        throw err;
      }
    },
  };
}
