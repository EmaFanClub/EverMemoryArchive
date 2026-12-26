import type { Actors } from "./actor-host.js";
import { basename } from "node:path";
import { routePosts } from "./inbox-receipts.js";
import {
 actorBinding, sharedHint, sharedWorldTurn, readSharedMark,
 type SharedRoute, type EmaGlobalConfig, type EmaInput, type PersistentSessionResponse,
} from "@prism-shadow/EverMemoryArchive";

/** Identity projection only. No QQ client or message store: use the existing
 * World's authenticated inbound batch and its ACK-only outbound projection. */
export function contactFor(world:string,channel:string,persona:string,config?:EmaGlobalConfig):SharedRoute|undefined{
 const pin=config?.activities?.personas[persona];
 if(!pin||pin.world!==world||pin.channelId!==channel||pin.allowRouteDrift!==false||
    config?.world?.bindings?.[world]!==persona)return;
 if(world!=="qqbot")return;
 const q=config.world.qqbot;
 const g=q?.observerGroups,links=q?.observerGroupMap;
 if(!q?.appId||q.defaultPersona!==persona||!channel.startsWith("qqbot:group:")||
   !g||g.length!==1||!g[0]||!links||Object.keys(links).length!==1||
   String(links[channel]??links[channel.slice(12)])!==String(g[0]))return;
 const people=Object.entries(q.observerUserMap??{}).filter(([,id])=>String(id)!==String(q.observerBotUserId));
 if(people.length!==1)return;
 const [open,observer]=people[0]!;
 if(!open||!observer||open.startsWith("obs:")||open.startsWith("bot:"))return;
 return {world,channel,account:JSON.stringify([String(q.appId),String(g[0])]),people:[open,"obs:"+observer]};
}
// A provisioned actor never falls through to another installation's grant.
export function boundActor(dir:string,project:string,actors?:Actors) {
 const id=basename(dir);
 if (!actors || actors.status(id).state==="unmanaged") return actorBinding(dir,project,"studio:chat");
 const root=actors.space(id);
 return root ? actorBinding(dir,project,"studio:chat",root) : undefined;
}
export function encounter(dir:string,project:string,persona:string,config:EmaGlobalConfig|undefined,
 world:string,channel:string,at:number,batch:readonly EmaInput[]=[],preview=false,actors?:Actors){
 const none={hint:"",finish:(_res:PersistentSessionResponse)=>{}};
 if(preview)return none;
 try{
  const route=contactFor(world,channel,persona,config);
  if(!route||batch.some(item=>item.world!==world||item.partId!==channel||!item.id||
     (item.metadata?.targetPersona!==undefined&&item.metadata?.targetPersona!==persona)))return none;
  const binding=boundActor(dir,project,actors);
  if(!binding||binding.persona!==persona)return none;
  const inputs=batch.map(m=>({id:m.id,at:m.timestamp,sender:m.sender.id,content:m.content}));
  const window=sharedWorldTurn(binding,route,{at,inputs});
  if(!window)return none;
  return {hint:sharedHint(window,"world",inputs.length>0),finish:(res:PersistentSessionResponse)=>{
    const {text,mark}=readSharedMark(res.text||"",window);
    res.text=text;
    // Never use a draft or a result for another route. No new tool calls.
    const posted = routePosts(res.worldPosts, world, channel).some(p => p.text.trim());
    window.commit(mark,posted,Date.now());
  }};
 }catch{return none;}
}
