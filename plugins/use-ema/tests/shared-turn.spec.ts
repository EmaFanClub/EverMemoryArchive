import { contact } from "../../ema-world-qqbot/src/contact.js";
const local=(world:string)=>world==="qqbot"?{contact}:undefined;
const actors={local,status:()=>({state:"unmanaged" as const}),port:()=>undefined,managed:()=>undefined};
import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import { hash } from "node:crypto";
import { actorBinding } from "@prism-shadow/EverMemoryArchive/actors/actor-binding";
import { sharedRoute } from "@prism-shadow/ema-world/contact.js";
import { actorFrame, actorProjection } from "@prism-shadow/ema-memory";
import {contactFor,contactTurn,encounter,sharedAccess,sharedRecall} from "@prism-shadow/EverMemoryArchive/actors/shared-turn";
const channel="qqbot:group:groupLink",who="demo";
const config:any={activities:{personas:{[who]:{channelId:channel,world:"qqbot",allowRouteDrift:false}}},
 world:{dataDir:".",bindings:{qqbot:who},sections:{qqbot:{default_persona:who,app_id:"example",observer_bot_user_id:"202",
 observer_groups:["group"],observer_group_map:{groupLink:"group"},observer_user_map:{official:"101"}}}}};
it("same existing conversation: ACK-only invitation, observer reply, arrival, refusal, zero sends",async()=>{
 const root=mkdtempSync(join(tmpdir(),"ema-shared-route-")),dir=join(root,who);
 const home=process.env.HOME,profile=process.env.USERPROFILE;
 process.env.HOME=root;process.env.USERPROFILE=root;
 try{
   mkdirSync(dir);
   const route=contactFor("qqbot",channel,who,config,actors)!;
   expect(route.people).toEqual(["official","obs:101"]);
   const key=hash("sha256", dir),store=join(root,".local/share/ema/actor-spaces",key);
   mkdirSync(store,{recursive:true,mode:0o700});
   const grant={v:1,key,space:"studio:chat",actor:who,project:"p",source:"e".repeat(64)};
   const at=Date.now()-3000;
   for(const [name,data] of [["grant",grant],["shared-access",{...grant,route:sharedRoute(route),activities:["read"],since:at-1,offset:480}]] as const){
     writeFileSync(join(store,name+".json"),JSON.stringify(data),{mode:0o600});
   }
   const binding=actorBinding(dir,"p","studio:chat")!;
   expect(sharedAccess(binding,{...route,people:[]},at)).toBeUndefined();
   expect(sharedAccess(binding,route,NaN)).toBeUndefined();
   const view=()=>{
     const now=Date.now();
     return actorProjection(actorFrame(binding,now,undefined,undefined,undefined,{shared:sharedRecall(binding,now)}),"arrival");
   };
   let i=0;
   const event=(sender?:string,preview=false)=>encounter.remote(contactTurn(dir,"p",who,config,"qqbot",channel,Date.now(),
     sender?[{id:"id"+(++i),sender:{id:sender,name:"same"},timestamp:Date.now(),world:"qqbot",partId:channel,content:"虚构答复"}]:[],preview,actors));
   const invite=(spoken:boolean)=>{
      const turn=event();
      expect(turn.hint).not.toMatch(/<Shared:|penguin|invite offer/);
      expect(turn).not.toHaveProperty("act");
      expect(turn).not.toHaveProperty("choices");
      expect(turn.worlds.invitation?.("offer",{activity:"read",when:"tonight"},()=>{})).toEqual({stage:"queued"});
      turn.finish(spoken);
   };
   invite(false);expect(view().shared).toBeUndefined();
   invite(true);expect(view().shared?.[0]?.state).toBe("offered");
   for(const turn of [event("passerby"),event("official",true)]){
     expect(turn.hint).toBe("");expect(turn.worlds.invitation).toBeUndefined();
   }
   const respond=(sender:string,reply:string)=>{
     const turn=event(sender);
     expect(turn.worlds.invitation?.("answer",{ref:1,state:reply},()=>{})).toEqual({stage:"queued"});
     turn.finish(false);
   };
   await new Promise(done=>setTimeout(done,5));
   respond("obs:101","accepted");
   expect(view().shared?.[0]?.state).toBe("accepted");
   expect(view().context).not.toMatch(/虚构答复|晚上一起读书吗|groupLink|obs:101/);
   await new Promise(done=>setTimeout(done,5));
   respond("official","declined");
   expect(view().shared?.[0]?.state).toBe("declined");
 }finally{
   if(home===undefined)delete process.env.HOME;else process.env.HOME=home;
   if(profile===undefined)delete process.env.USERPROFILE;else process.env.USERPROFILE=profile;
   rmSync(root,{recursive:true,force:true});
 }
});
