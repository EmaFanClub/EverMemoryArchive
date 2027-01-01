import type { ActorPort, Actors } from "./host.js";
import { existsSync } from "node:fs";
import type { ActorBinding } from "./clock.js";
import { hash, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { EmaRouter, ContextSink, EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { priorityBasis } from "@prism-shadow/ema-cognition/input-batcher.js";
import { addressedElsewhere } from "@prism-shadow/ema-cognition/speaker.js";
import { inboxModeFor as modeFor, recordInboxReceipt as recordReceipt, type InboxEvent } from "@prism-shadow/ema-cognition/inbox-store.js";
import { boundActor } from "./binding.js";
import { contactFor, onRoute, sharedAccess } from "./shared-turn.js";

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

function livePort(b:ActorBinding,actors?:Actors){
  const port=actors?.port(b.persona);
  if(!port||port.directory!==b.directory||port.key!==b.key||port.source!==b.source)throw Error("actor unavailable");
  return port;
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
    const port=livePort(b,actors);
    const owns=()=>actors?.port(actor)===port&&port.directory===b.directory&&port.source===b.source&&port.key===b.key;
    const peer=contactFor(world,channel,actor,target.latestCfg,actors);
    const grant=peer&&existsSync(join(b.privateDir,"shared-access.json"))?sharedAccess(b,peer):undefined;
    const reply=port.reply?.(world,grant&&{route:grant.route,since:grant.since},owns);
    if(reply&&!grant)throw Error("unbound person");
    const scope=grant ? JSON.stringify([grant.route,grant.since,reply?.scope]) : actor;
    return {actor,port,scope,route:grant&&peer,reply};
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
      return s.reply ? {hint:s.reply.hint,canReply:s.reply.canReply,close} : {...none,close};
    }catch{return {...none,canReply:false};}
  }
  function bind(world:string){
    function check(channel:string){
      const s=inspect(world,channel);
      if(!s)return;
      const turn=turns.get(key(world,channel));
      // Ordinary transport still belongs to this instance, even without a device turn.
      if(!turn&&!s.reply?.interrupt)return {port:s.port,turn,reply:undefined};
      if(!turn||turn.port!==s.port||turn.scope!==s.scope||turn.expires<=Date.now())throw Error("no live turn");
      return {...s,turn};
    }
    function available(channel:string){
      try{check(channel);return true;}catch{return false;}
    }
    async function prepare(channel:string,passive:boolean,via?:"phone"|"computer"){
      const s=check(channel);
      if(!s?.reply){
        if(via)throw Error("No device grant");
        const valid=()=>{
          try {
            const next=check(channel);
            return next?.turn===s?.turn&&next?.port===s?.port;
          }catch{return false;}
        };
        return {valid,posted(){}};
      }
      return s.reply.prepare(passive,via,()=>check(channel)?.turn===s.turn,()=>{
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

type Row = {side:"self"|"peer"; at:number; text:string};
type Screen = {ok:false} | {ok:true; via:"phone"|"computer"; begin:number; rows:Row[]};

// The client can point to a device, not to an account, group or member.
// Only the host can resolve the same private route as the current resident.
function resolveScreen(world:string,cfg:EmaGlobalConfig, id:string, via:string, begin:number, actors?:Actors) {
  if(!actors||!/^[a-zA-Z0-9_-]+$/.test(id))return;
  const channel=cfg.activities?.personas?.[id]?.channelId;
  if(!channel)return;
  const route=contactFor(world,channel,id,cfg,actors);
  if(!route?.device)return;
  const b=boundActor(join(cfg.personasDir,id),"default_project",actors);
  if(!b||b.persona!==id)return;
  const g=sharedAccess(b,route,begin);
  if(!g)return;
  const port=livePort(b,actors);
  if(!port.shows?.(world,via,begin))return;
  return {port,...g,channel,people:route.people,account:route.device.account,pin:route.device.pin};
}

export async function readDeviceScreen(world:string,config:()=>EmaGlobalConfig,input:unknown,
  read?: (uri:string)=>Promise<unknown>, actors?:Actors):Promise<Screen> {
  const denied={ok:false} as const;
  try {
    if(!read||!input||typeof input!=="object"||Object.keys(input).some(k=>!["id","via","begin","pin"].includes(k)))return denied;
    const {id,via,begin,pin}=input as {id:string;via:string;begin:number;pin?:string};
    if(typeof id!=="string"||(via!=="phone"&&via!=="computer")||!Number.isSafeInteger(begin))return denied;
    const current=()=>resolveScreen(world,config(),id,via,begin,actors);
    const access=current();
    if(!access || pin!==undefined && pin!==access.pin)return denied;
    const screen=actors?.local?.(world)?.contact?.screen;
    if(!screen)return denied;
    const valid=()=>{
      const next=current();
      return next?.port===access.port && next.route===access.route && next.since===access.since &&
        actors?.local?.(world)?.contact?.screen===screen;
    };
    const {channel,people,account,since}=access;
    const rows=await screen({actor:id,channel,account,people,since},async uri=>{
      const result=await read(uri);
      if(!valid())throw Error("Device turn expired");
      return result;
    });
    return rows && valid()?{ok:true,via,begin,rows}:denied;
  } catch { return denied; }
}
