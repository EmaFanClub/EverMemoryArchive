import type { ActorPort, Actors } from "../actors/actor-host.js";
import { deviceCue, inspectReply, prepareDevice } from "./qq-screen.js";
import { hash, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { EmaRouter, ContextSink, EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { priorityBasis } from "@prism-shadow/ema-cognition/input-batcher.js";
import { addressedElsewhere } from "@prism-shadow/ema-cognition/speaker.js";
import { inboxModeFor as modeFor, recordInboxReceipt as recordReceipt, type InboxEvent } from "@prism-shadow/ema-cognition/inbox-store.js";
import { boundActor } from "../actors/actor-binding.js";
import { contactFor, onRoute, sharedAccess } from "../actors/shared-turn.js";

type Target = {personaId:string;latestCfg:EmaGlobalConfig};
type Resolve = (world:string, channel:string, preferred?:string)=>Target|null;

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
    return inspectReply(world,channel,b,target.latestCfg,actors);
  }
  function begin(actor:string,batch:readonly EmaInput[],phone:()=>void){
    const first=batch[0];
    const none={hint:"",canReply:true,close(){}};
    if(!first)return none;
    const {world,partId:channel}=first;
    try {
      const s=inspect(world,channel);
      if(!s)return none;
      if(s.actor!==actor||!batch.every(m=>onRoute(m,world,channel,actor)))return {...none,canReply:false};
      const {route}=s;
      if(route&&!batch.every(m=>route.people.includes(m.sender.id)&&!addressedElsewhere(m)))return none;
      const k=key(world,channel);
      const turn={scope:s.scope,port:s.port,phone,expires:Date.now()+120000};
      turns.set(k,turn);
      const close=()=>{if(turns.get(k)===turn)turns.delete(k);};
      return route ? {...deviceCue(s),close} : {...none,close};
    }catch{return {...none,canReply:false};}
  }
  function bind(world:string){
    function check(channel:string){
      const s=inspect(world,channel);
      if(!s)return;
      const turn=turns.get(key(world,channel));
      // Ordinary transport still belongs to this instance, even without a device turn.
      if(!turn&&(!s.route||s.awake))return {port:s.port,turn,route:undefined};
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
      return prepareDevice(s,passive,via,actors,()=>{
        const current=check(channel);
        return current?.route&&current.turn===s.turn ? current : undefined;
      },()=>{
        const phone=s.turn.phone;
        delete s.turn.phone;
        try{phone?.();}catch{/* evidence cannot authorize or duplicate sends */}
      });
    }
    return {available,prepare};
  }
  return {begin,bind};
}

export function createInbox(personasDir:string,actors?:Actors) {
  const folder=(actor:string)=>boundActor(join(personasDir,actor),"default_project",actors)?.privateDir;
  return {
    classify(input:EmaInput,{personaId:actor,latestCfg}:Target){
      if(latestCfg.personasDir!==personasDir)return;
      try {
        const basis=priorityBasis(input,()=>contactFor(input.world,input.partId,actor,latestCfg,actors)?.people);
        return {actor,basis,mode:modeFor(folder(actor))};
      } catch { return; /* A priority lookup must not drop a World message. */ }
    },
    record(event:InboxEvent){
      actors?.port(event.actor)?.input(event.ref,event.stage);
      const dir=folder(event.actor);
      if(dir)recordReceipt(dir,event);
    }
  };
}
