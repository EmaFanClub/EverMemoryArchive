import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { ActorBinding } from "@prism-shadow/ema-penguin/observation.js";
import { addressedElsewhere } from "@prism-shadow/ema-cognition/speaker.js";
import { join, resolve as resolvePath } from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { Actors } from "./actor-host.js";
import { boundActor } from "./actor-binding.js";
import { contactFor, sharedAccess } from "./shared-turn.js";

type LiveBody = {
  v:number; source:string; space:string; actor:string; at:number;
  current:{activity?:unknown; sleep?:[number,number]; glance?:{begin:number; readyAt:number; until:number; token:string; posted:number}};
  events?:{at:number; source?:string; kind:string}[];
  media?:("phone"|"computer")[];
  device?:{world:string; via:string; phase:string; begin:number; until:number};
};
function liveActor(world:string,b:ActorBinding,actors?:Actors) {
  const port=actors?.port(b.persona);
  if(!port||port.directory!==b.directory||port.key!==b.key||port.source!==b.source)throw Error("actor unavailable");
  // Only the QQ device protocol speaks this body format. A missing view
  // from a participating device is not permission to bypass it.
  if(world!=="qqbot"||!port.glance)return {port};
  const snap=port.body?.() as LiveBody|undefined,now=Date.now();
  if(!snap?.current||snap.v!==1||snap.source!==b.source||snap.space!==b.space||snap.actor!==b.persona||
     !Number.isSafeInteger(snap.at)||now-snap.at>120000||snap.at>now+1000)throw Error("stale body");
  return {snap,now,port};
}

export function inspectReply(world:string,channel:string,b:ActorBinding,cfg:EmaGlobalConfig,actors?:Actors){
  const actor=b.persona;
  const {snap,now,port}=liveActor(world,b,actors);
  // The World owns ordinary delivery permission. Pin the live actor.
  if(!snap)return {actor,port,scope:actor};
  const {sleep,glance}=snap.current;
  const awake=sleep===undefined;
  if(!awake&&(!Array.isArray(sleep)||sleep.length!==2||!sleep.every(Number.isSafeInteger)||
      sleep[0]*1000>now||sleep[1]*1000<=now))throw Error("sleep transition");
  // An awake resident can use the ordinary transport. Sleep requires a live pairing.
  const route=contactFor(world,channel,actor,cfg,actors);
  if(awake&&(!route||!existsSync(join(b.privateDir,"shared-access.json"))))return;
  if(!route)throw Error("unbound route");
  const g=sharedAccess(b,route,now);
  if(!g){
    if(awake)return;
    throw Error("unbound person");
  }
  const scope=JSON.stringify([g.route,g.since,...(sleep??[])]);
  if(awake){
    const media=snap.media?.filter(v=>v==="phone"||v==="computer")??[];
    return {awake:true as const,actor,port,route,media,device:snap.device,
      activity:snap.current.activity,observedAt:snap.at,
      since:g.since,routeKey:g.route,scope};
  }
  const recent=snap.events?.some(x=>
    x?.source==="bedside"&&x.kind==="activity"&&Number.isSafeInteger(x.at)&&
    x.at>=Math.max(g.since,sleep[0]*1000)&&x.at<=now);
  return {awake:false as const,actor,port,route,recent,scope,glance,device:snap.device};
}

type Device = Extract<ReturnType<typeof inspectReply>,{awake:boolean}>;

export function deviceCue(s:Device){
  if(s.awake)return {hint:s.port.remoteActivityHint?.(s.activity,s.observedAt,Date.now())??"",canReply:s.media.length>0};
  const last=s.glance;
  const state=last&&last.until>Date.now()
    ? "你刚才短暂醒来拿起了手机。"+(last.posted?"刚才的回复已发出。":"还没有确认发送。")
    : (s.recent?"这段睡眠中，你之前曾短暂醒来拿起手机，随后放下继续睡了。":"")+"你在睡眠中，手机有新提醒。";
  return {hint:"\n【此刻的身体】"+state+"可以不回应。只有选择实际回复，才会先自动短暂醒来、在床上拿起手机再发；连续回复时沿用手里的手机。放下后继续原来的睡眠。这不是已经发送的凭据，不必解说动作，不向群里透露私下信息。\n",
    canReply:true};
}

// Re-read both the authorization and the live device after waiting. The deadline
// tells us when to look, never whether the device can send.
export async function prepareDevice(s:Device,passive:boolean,via:"phone"|"computer"|undefined,
    actors:Actors|undefined,check:()=>Device|undefined,onPickup:()=>void){
  if(s.awake){
    if(!passive)throw Error("Device reply needs an open window");
    // Reuse a live device only if the World still offers it. Otherwise keep its order.
    const now=Date.now(), device=s.device;
    const held=device?.world==="qqbot" && device.begin<=now && now<device.until
      ? s.media.find(v=>v===device.via) : undefined;
    const choice=via??held??s.media[0];
    if(!choice||!s.media.includes(choice))throw Error("No available reply device");
    const session={via:choice,route:s.routeKey,since:s.since,token:randomBytes(32).toString("hex")};
    const {port}=s, directory=resolvePath(port.directory), source=port.source;
    const owns=()=>actors?.port(s.actor)===port && port.directory===directory && port.source===source;
    const change=async(phase:"opening"|"active"|"posted")=>{
      if(!owns()||typeof port.world!=="function")throw Error("Device owner changed");
      const ack=await port.world({op:"world.device",session:{...session,phase}});
      const view=ack?.device as LiveBody["device"];
      if(!owns()||ack?.ok!==true||view?.world!=="qqbot"||view.via!==choice||view.phase!==phase||
         !Number.isSafeInteger(view.begin)||!Number.isSafeInteger(view.until)||view.until<=Date.now()||
         typeof ack.delay!=="number"||!Number.isSafeInteger(ack.delay)||ack.delay<0||ack.delay>3000)
        throw Error("Device unavailable");
      return {begin:view.begin,delay:ack.delay};
    };
    const {begin,delay}=await change("opening");
    // A lost ACK is never retried. Only the original owner can release this token.
    const cancel=async()=>{
      try {
        if(owns())await port.world?.({op:"world.device",session:{...session,phase:"cancelled"}});
      } catch { /* The bounded device lease expires on its own. */ }
    };
    try {
      if(delay)await new Promise<void>(ok=>setTimeout(ok,delay+20));
      if(!check())throw Error("Device turn expired");
      await change("active");
    } catch (error) {
      await cancel();
      throw error;
    }
    const valid=()=>{
      const state=check();
      return !!(state?.awake && state.device?.via===choice &&
        state.device.phase==="active" && state.device.begin===begin && Date.now()<state.device.until);
    };
    return {valid,async posted(){await change("posted")},cancel};
  }
  if(via && via!=="phone")throw Error("Only the bedside phone is reachable");
  const token=randomUUID();
  if(!passive||!s.port.glance?.(token,"begin"))throw Error("cannot interrupt sleep");
  const change=(phase:"posted"|"end")=>{
    if(actors?.port(s.actor)===s.port)s.port.glance?.(token,phase);
  };
  const cancel=()=>change("end");
  try {
    const current=()=>{
      const state=check();
      if(!state||state.awake||state.glance?.token!==token)return;
      const {glance,device}=state;
      if(device?.world!=="qqbot"||device.via!=="phone"||device.begin!==glance.begin||device.until!==glance.until)return;
      return {readyAt:glance.readyAt,phase:device.phase,until:device.until};
    };
    const action=current();
    if(!action||!Number.isSafeInteger(action.readyAt)||action.readyAt>=action.until)
      throw Error("resident did not acknowledge phone");
    const lifting=action.readyAt-Date.now();
    if(lifting>0)await new Promise<void>(done=>setTimeout(done,lifting));
    const valid=()=>{
      const device=current();
      return !!device && (device.phase==="active"||device.phase==="posted") && Date.now()+3000<device.until;
    };
    if(!valid())throw Error("Device turn expired");
    onPickup();
    return {valid,posted:()=>change("posted"),cancel};
  } catch (err) {
    cancel();
    throw err;
  }
}

type Row = {side:"self"|"peer"; at:number; text:string};
type Screen = {ok:false} | {ok:true; via:"phone"|"computer"; begin:number; rows:Row[]};

// The client can point to a device, not to a QQ account, group or member.
// Only the host can resolve the same private route as the current resident.
function resolve(cfg:EmaGlobalConfig, id:string, via:string, begin:number, actors?:Actors) {
  if(!actors||!/^[a-zA-Z0-9_-]+$/.test(id))return;
  const channel=cfg.activities?.personas?.[id]?.channelId;
  if(!channel)return;
  const route=contactFor("qqbot",channel,id,cfg,actors);
  if(!route?.device)return;
  const b=boundActor(join(cfg.personasDir,id),"default_project",actors);
  if(!b||b.persona!==id)return;
  const g=sharedAccess(b,route,begin);
  if(!g)return;
  const {snap,now,port}=liveActor("qqbot",b,actors);
  if(!snap)return;
  const d=snap.device;
  if(d?.world!=="qqbot"||d.via!==via||d.begin!==begin||!["active","posted"].includes(d.phase)||
    !Number.isSafeInteger(d.until)||d.until>begin+120000||now<begin||now>=d.until)return;
  return {port,...g,channel,people:route.people,bot:"bot:"+route.device.account,pin:route.device.pin};
}

export async function readQQScreen(config:()=>EmaGlobalConfig,input:unknown,
  read:(uri:string)=>Promise<unknown>, actors?:Actors):Promise<Screen> {
  const denied={ok:false} as const;
  try {
    if(!input||typeof input!=="object"||Object.keys(input).some(k=>!["id","via","begin","pin"].includes(k)))return denied;
    const {id,via,begin,pin}=input as {id:string;via:string;begin:number;pin?:string};
    if(typeof id!=="string"||(via!=="phone"&&via!=="computer")||!Number.isSafeInteger(begin))return denied;
    const current=()=>resolve(config(),id,via,begin,actors);
    const access=current();
    if(!access || pin!==undefined && pin!==access.pin)return denied;
    const valid=()=>{
      const next=current();
      return next?.port===access.port && next.route===access.route && next.since===access.since;
    };
    const live=await read("/world/qqbot/status") as {configured:boolean;gatewayState:string;defaultPersona:string;appId:string};
    if(!live?.configured || live.gatewayState!=="ready" || live.defaultPersona!==id ||
       "bot:"+live.appId!==access.bot || !valid())return denied;
    const {channel,people,bot,since}=access;
    const page=await read("/world/qqbot/channels/"+encodeURIComponent(channel)+"/items?limit=30") as
      {world:string;channelId:string;items:EmaInput[]};
    if(page?.world!=="qqbot"||page.channelId!==channel||!Array.isArray(page.items)||!valid())return denied;
    const rows:Row[]=[], seen=new Set<string>();
    for(const m of page.items.slice(0,30)){
      if(m?.world!=="qqbot"||m.partId!==channel||typeof m.id!=="string"||!m.id||seen.has(m.id)||
        !Number.isSafeInteger(m.timestamp)||m.timestamp<since||m.timestamp>Date.now()+1000||
        m.metadata?.recalled||m.metadata?.draft||addressedElsewhere(m))continue;
      const self=m.metadata?.direction==="outbound";
      if(self?m.sender?.id!==bot:!people.includes(m.sender?.id)||m.sender?.id===bot)continue;
      const raw=typeof m.content==="string"?m.content.trim():"";
      const text=raw?raw.slice(0,1000):m.attachments?.length?"[附件]":"";
      if(!text)continue;
      seen.add(m.id);
      rows.push({side:self?"self":"peer",at:m.timestamp,text});
    }
    return {ok:true,via,begin,rows:rows.sort((a,b)=>a.at-b.at).slice(-12)};
  } catch { return denied; }
}
