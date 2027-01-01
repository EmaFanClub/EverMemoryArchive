import type { ActorPort, Actors } from "./actor-host.js";
import { useMedium } from "./text-world.js";
import { hash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ActorBinding } from "@prism-shadow/ema-penguin/observation.js";
import { escapeXml } from "@prism-shadow/ema-cognition/input-xml.js";
import type { EmaRouter, ContextSink, EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { InboxAttention } from "@prism-shadow/ema-cognition/input-batcher.js";
import {
  inboxModeFor as modeFor, recordInboxReceipt as recordReceipt, type InboxBasis,
} from "@prism-shadow/ema-cognition/inbox-store.js";
import { boundActor } from "./actor-binding.js";
import { contactFor, sharedAccess } from "./shared-turn.js";
import { sanitizeSingleLineText } from "./persona-store.js";

type Target = {personaId:string;latestCfg:EmaGlobalConfig};
type Resolve = (world:string, channel:string, preferred?:string)=>Target|null;

// These are dispatch hints, not authorizations or inferences from message text.
// A transport may declare the intended audience in its normalized envelope.
// Only a pinned peer in the pinned channel can get the relationship boost.
export function priorityBasis(input:EmaInput,target:Target,actors?:Pick<Actors,"local">):InboxBasis {
  const m=input.metadata;
  if(m?.partyAudience==="member" || m?.audience==="other")return "ordinary";
  if(m?.partyAudience==="companion" || m?.audience==="reply")return "reply";
  if(input.sender.isOwner===true)return "owner";
  if(m?.audience==="direct" || m?.audience==="mention")return "direct";
  const match=contactFor(input.world,input.partId,target.personaId,target.latestCfg,actors);
  if(match?.people.includes(input.sender.id))return "contact";
  return "ordinary";
}

// A preference for this exchange, not a sender name or identity claim.
export function addressCue(name?:string) {
  const label=sanitizeSingleLineText(name ?? "");
  return label ? `\n这次交谈中，若要称呼对方，可以用「${escapeXml(label)}」。` : "";
}

// A group transport is not proof of a group conversation. Only the
// existing, independently pinned one-peer projection may supply this cue.
// It changes neither the recipient, source membership nor permission to post.
export function conversationCue(batch:readonly EmaInput[],paired:boolean,name?:string):string {
  if (!paired || !batch.length || batch.some(m=>m.metadata?.partyAudience==="member" ||
      m.metadata?.audience==="other"))return "";
  return "\n【收信环境】这是你和已绑定联系人的双人对话。对方自然说话也在跟你交谈，不需要点名或 @。"+
    "当轮 Message 是来信；GroupContext 只是先前的片段，别当作新消息逐条补回。是否回应、怎么回应由你决定。"+
    addressCue(name)+"\n";
}

export { modeFor, recordReceipt };

// The World ID comes from the mounted host, not the event. Use only the
// already-approved one-peer route, including both identity namespaces. No
// synthetic EmaInput, extra schedule, self-activity, model call or reply.
export function contextSink(world:string, resolve:Resolve, personasDir:string, tracker:ContextPerception, actors?:Actors):ContextSink {
  return notice=>{
    if(notice.reason!=="reply-unavailable")return;
    const channel=notice.channel,sender=notice.sender;
    const check=()=>{
      const target=resolve(world,channel);
      if(!target || target.latestCfg.personasDir!==personasDir)return;
      const actor=target.personaId;
      const route=contactFor(world,channel,actor,target.latestCfg,actors);
      if(!route?.people.includes(sender))return;
      const b=boundActor(join(personasDir,actor),"default_project",actors);
      if(!b||b.persona!==actor)return;
      const g=sharedAccess(b,route);
      return g && {dir:b.privateDir,actor,grant:[b.source,g.route,g.since].join(":")};
    };
    try {
      const bound=check();
      if(!bound)return;
      const {actor,dir}=bound;
      const event={ref:randomUUID(),actor,queued:Date.now(),basis:"contact" as const,mode:modeFor(dir),count:0};
      const valid=()=>{
        try {
          const current=check();
          return current?.actor===actor && current.dir===dir && current.grant===bound.grant;
        } catch { return false; }
      };
      const release=actors?.port(actor)?.notice(world,valid);
      const handle=tracker.capture({actor,world,channel},stage=>{
        if(stage==="included"||stage==="superseded")release?.();
        if(stage==="observed" || valid())recordReceipt(dir,{...event,at:Date.now(),stage});
      },valid);
      return {...handle,release};
    }catch{return;}
  };
}

// The inspector never supplies a destination. Recheck both the private grant
// and the live owner after the adapter query; a missing witness is not "closed".
export async function replyWindow(actor:string, proof:string, load:()=>EmaGlobalConfig,
  actors:Actors, router:Pick<EmaRouter,"read">) {
  function current() {
    const cfg=load(), pin=cfg.activities?.personas[actor], port=actors.port(actor);
    if (!pin || !port) return;
    const contact=actors.local?.(pin.world)?.contact;
    const route=contact?.route(pin.world,pin.channelId,actor,cfg);
    if (!route || !contact?.passive) return;
    const binding=boundActor(join(cfg.personasDir,actor),"default_project",actors);
    if (!binding || binding.persona!==actor || binding.directory!==port.directory ||
        binding.source!==port.source || binding.key!==port.key) return;
    const g=sharedAccess(binding,route);
    if (!g || hash("sha256", JSON.stringify([binding.key,binding.source,g.route,g.since]))!==proof) return;
    return {port,contact,route};
  }
  try {
    const pair=current();
    if (pair) {
      const status=await pair.contact.passive!(router,pair.route.channel,actor,pair.route.device?.account);
      const latest=current();
      if (latest?.port===pair.port && latest.contact===pair.contact && (status==="open" || status==="closed")) return status;
    }
  } catch { /* Offline, incompatible, revoked or no longer paired. */ }
  return "unknown";
}

// A reply belongs to a live actor instance. A replacement, even at the same
// directory and with the same grant, cannot inherit a turn in progress.
type Turn = {scope:string; port:ActorPort; expires:number; phone?:()=>void};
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
export function residentBody(b:ActorBinding,actors?:Actors) {
  const live=liveActor("qqbot",b,actors);
  if(!live.snap)throw Error("no body");
  return live;
}
export function responseAccess(resolve:Resolve,personasDir:string,actors?:Actors){
  const turns=new Map<string,Turn>();
  const key=(world:string,channel:string)=>JSON.stringify([world,channel]);
  const connected=new Set<string>();
  function inspect(world:string,channel:string){
    const target=resolve(world,channel);
    if(!target||target.latestCfg.personasDir!==personasDir)throw Error("route unavailable");
    const actor=target.personaId;
    const b=boundActor(join(personasDir,actor),"default_project",actors);
    if(!b){
      if(connected.has(actor)||turns.has(key(world,channel))||
         (actors&&actors.status(actor).state!=="unmanaged"))throw Error("actor unavailable");
      return; // hosts without a resident retain their normal transport contract
    }
    connected.add(actor);
    if(b.persona!==actor)throw Error("actor unavailable");
    const {snap,now,port}=liveActor(world,b,actors);
    // The World owns ordinary delivery permission. Pin the live actor.
    if(!snap)return {actor,port,scope:actor};
    const {sleep,glance}=snap.current;
    const awake=sleep===undefined;
    if(!awake&&(!Array.isArray(sleep)||sleep.length!==2||!sleep.every(Number.isSafeInteger)||
        sleep[0]*1000>now||sleep[1]*1000<=now))throw Error("sleep transition");
    // An awake resident can use the ordinary transport. Sleep requires a live pairing.
    const route=contactFor(world,channel,actor,target.latestCfg,actors);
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
  function begin(actor:string,batch:readonly EmaInput[],phone:()=>void){
    const first=batch[0];
    const none={hint:"",canReply:true,close(){}};
    if(!first)return none;
    const {world,partId:channel}=first;
    try {
      const s=inspect(world,channel);
      if(!s)return none;
      if(s.actor!==actor||!batch.every(m=>m.world===world&&m.partId===channel&&
        (m.metadata?.targetPersona===undefined||m.metadata.targetPersona===actor)))return {...none,canReply:false};
      const {route}=s;
      if(route&&!batch.every(m=>route.people.includes(m.sender.id)&&
        m.metadata?.partyAudience!=="member"&&m.metadata?.audience!=="other"))return none;
      const k=key(world,channel);
      const turn={scope:s.scope,port:s.port,phone,expires:Date.now()+120000};
      turns.set(k,turn);
      const close=()=>{if(turns.get(k)===turn)turns.delete(k);};
      if(!route)return {...none,close};
      if(s.awake)return {hint:s.port.remoteActivityHint?.(s.activity,s.observedAt,Date.now())??"",canReply:s.media.length>0,close};
      const last=s.glance;
      const state=last&&last.until>Date.now()
        ? "你刚才短暂醒来拿起了手机。"+(last.posted?"刚才的回复已发出。":"还没有确认发送。")
        : (s.recent?"这段睡眠中，你之前曾短暂醒来拿起手机，随后放下继续睡了。":"")+"你在睡眠中，手机有新提醒。";
      return {hint:"\n【此刻的身体】"+state+"可以不回应。只有选择实际回复，才会先自动短暂醒来、在床上拿起手机再发；连续回复时沿用手里的手机。放下后继续原来的睡眠。这不是已经发送的凭据，不必解说动作，不向群里透露私下信息。\n",
        canReply:true,close};
    }catch{return {...none,canReply:false};}
  }
  function bind(world:string){
    function check(channel:string){
      const s=inspect(world,channel);
      const turn=turns.get(key(world,channel));
      if(!s){
        if(turn)throw Error("turn no longer bound");
        return;
      }
      if(!turn&&!s.route)return {...s,turn};
      if(!turn&&s.awake)return; // Other channels and authorized autonomous sends.
      if(!turn||turn.port!==s.port||turn.scope!==s.scope||turn.expires<=Date.now())throw Error("no live turn");
      return {...s,turn};
    }
    function available(channel:string){
      try{check(channel);return true;}catch{return false;}
    }
    async function prepare(channel:string,passive:boolean,via?:"phone"|"computer"){
      const s=check(channel);
      if(!s?.route){
        if(via)throw Error("No device grant");
        const valid=()=>{
          try {
            const next=check(channel);
            return next?.turn===s?.turn&&next?.port===s?.port;
          }catch{return false;}
        };
        return {valid,posted(){}};
      }
      if(s.awake){
        if(!passive)throw Error("Device reply needs an open window");
        // Reuse a live device only if the World still offers it. Otherwise keep its order.
        const now=Date.now(), device=s.device;
        const held=device?.world===world && device.begin<=now && now<device.until
          ? s.media.find(v=>v===device.via) : undefined;
        const choice=via??held??s.media[0];
        if(!choice||!s.media.includes(choice))throw Error("No available reply device");
        const session={via:choice,route:s.routeKey,since:s.since,token:randomBytes(32).toString("hex")};
        const change=(phase:"opening"|"active"|"posted")=>
          useMedium(s.port.directory,s.port.source,{...session,phase},
            ()=>actors?.port(s.actor)===s.port ? s.port : undefined);
        const {begin,delay,cancel}=await change("opening");
        try {
          if(delay)await new Promise<void>(ok=>setTimeout(ok,delay+20));
          if(check(channel)?.turn!==s.turn)throw Error("Device turn expired");
          await change("active");
        } catch (error) {
          await cancel();
          throw error;
        }
        const valid=()=>{
          const state=check(channel);
          return !!(state?.awake && state.turn===s.turn && state.device?.via===choice &&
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
          const state=check(channel);
          if(state?.turn!==s.turn||state.awake||state.glance?.token!==token)return;
          const {glance,device}=state;
          if(device?.world!==world||device.via!=="phone"||device.begin!==glance.begin||device.until!==glance.until)return;
          return {readyAt:glance.readyAt,phase:device.phase,until:device.until};
        };
        const action=current();
        if(!action||!Number.isSafeInteger(action.readyAt)||action.readyAt>=action.until)
          throw Error("resident did not acknowledge phone");
        // The actor's deadline tells us when to look, not whether the phone is ready.
        const lifting=action.readyAt-Date.now();
        if(lifting>0)await new Promise<void>(done=>setTimeout(done,lifting));
        const valid=()=>{
          const device=current();
          return !!device && (device.phase==="active"||device.phase==="posted") && Date.now()+3000<device.until;
        };
        if(!valid())throw Error("Device turn expired");
        const phone=s.turn.phone;
        delete s.turn.phone;
        try{phone?.();}catch{/* evidence cannot authorize or duplicate sends */}
        return {valid,posted:()=>change("posted"),cancel};
      } catch (err) {
        cancel();
        throw err;
      }
    }
    return {available,prepare};
  }
  return {begin,bind};
}

export function createInbox(resolve:Resolve,personasDir:string,actors?:Actors): InboxAttention {
  const folder=(actor:string)=>boundActor(join(personasDir,actor),"default_project",actors)?.privateDir;
  return {
    classify(input){
      const preferred=input.metadata?.targetPersona;
      const target=resolve(input.world,input.partId,typeof preferred==="string"?preferred:undefined);
      if(!target || target.latestCfg.personasDir!==personasDir)return;
      const actor=target.personaId;
      return { actor, basis:priorityBasis(input,target,actors), mode:modeFor(folder(actor)) };
    },
    record(event){
      actors?.port(event.actor)?.input(event.ref,event.stage);
      const dir=folder(event.actor);
      if(dir)recordReceipt(dir,event);
    }
  };
}
