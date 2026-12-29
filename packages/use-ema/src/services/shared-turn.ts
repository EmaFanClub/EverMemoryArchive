import type { Actors } from "./actor-host.js";
import { basename } from "node:path";
import {
 actorBinding, contactFor, sharedHint, sharedWorldTurn,
 type EmaGlobalConfig, type EmaInput, type WorldPost,
} from "@prism-shadow/EverMemoryArchive";
export { contactFor };

export function routePosts(posts: readonly WorldPost[] | undefined, world: string, channel: string) {
  return (posts ?? []).filter(p => p.world === world && p.channel === channel &&
    p.messageId?.trim() && p.text.trim());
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
 const none={hint:"",choices:[] as const,finish:(_posts:readonly WorldPost[])=>{}};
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
  return {hint:sharedHint(window,"world",inputs.length>0),choices:window.choices,finish(posts:readonly WorldPost[]){
    window.finish(routePosts(posts,world,channel).length > 0, Date.now());
  }};
 }catch{return none;}
}
