import { join } from "node:path";
import type { EmaGlobalConfig, EmaInput } from "@prism-shadow/EverMemoryArchive";
import type { Actors } from "./actor-host.js";
import { routePin } from "./qq-delivery.mjs";
import { boundActor, contactFor } from "./shared-turn.js";
import { residentBody, sharedAccess } from "./inbox-receipts.js";

type Row = {side:"self"|"peer"; at:number; text:string};
type Screen = {ok:false} | {ok:true; via:"phone"|"computer"; begin:number; rows:Row[]};

// The client can point to a device, not to a QQ account, group or member.
// Only the host can resolve the same private route as the current resident.
function resolve(cfg:EmaGlobalConfig, id:string, via:string, begin:number, actors?:Actors) {
  if(!actors||!/^[a-zA-Z0-9_-]+$/.test(id))return;
  const channel=cfg.activities?.personas?.[id]?.channelId;
  if(!channel)return;
  const route=contactFor("qqbot",channel,id,cfg);
  if(!route)return;
  const b=boundActor(join(cfg.personasDir,id),"default_project",actors);
  if(!b||b.persona!==id)return;
  const g=sharedAccess(b,route,begin);
  if(!g)return;
  const {snap,now,port}=residentBody(b,actors), d=snap.device;
  if(d?.world!=="qqbot"||d.via!==via||d.begin!==begin||!["active","posted"].includes(d.phase)||
    !Number.isSafeInteger(d.until)||d.until>begin+120000||now<begin||now>=d.until)return;
  const {appId,observerGroups}=cfg.world.qqbot!;
  return {port,...g,channel,people:route.people,bot:"bot:"+appId,
    pin:routePin(id,String(appId),channel,String(observerGroups![0]))};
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
        m.metadata?.recalled||m.metadata?.draft||m.metadata?.partyAudience==="member"||
        m.metadata?.audience==="other")continue;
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
