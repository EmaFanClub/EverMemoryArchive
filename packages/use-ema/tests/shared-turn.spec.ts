import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {actorDigest,actorBinding,actorFrame,actorProjection,contactGrant,sharedRoute} from "@prism-shadow/EverMemoryArchive";
import {contactFor,contactTurn,encounter} from "../src/services/shared-turn.js";
const channel="qqbot:group:groupLink",who="demo";
const config:any={activities:{personas:{[who]:{channelId:channel,world:"qqbot",allowRouteDrift:false}}},
 world:{bindings:{qqbot:who},qqbot:{defaultPersona:who,appId:"example",observerBotUserId:"system",
 observerGroups:["group"],observerGroupMap:{groupLink:"group"},observerUserMap:{official:"visitor"}}}};
it("same existing conversation: ACK-only invitation, observer reply, arrival, refusal, zero sends",async()=>{
 const root=mkdtempSync(join(tmpdir(),"ema-shared-route-")),dir=join(root,who);
 const home=process.env.HOME,profile=process.env.USERPROFILE;
 process.env.HOME=root;process.env.USERPROFILE=root;
 try{
   mkdirSync(dir);
   const route=contactFor("qqbot",channel,who,config)!;
   expect(route.people).toEqual(["official","obs:visitor"]);
   const key=actorDigest(dir),store=join(root,".local/share/ema/actor-spaces",key);
   mkdirSync(store,{recursive:true,mode:0o700});
   const grant={v:1,key,space:"studio:chat",actor:who,project:"p",source:"e".repeat(64)};
   const at=Date.now()-3000;
   for(const [name,data] of [["grant",grant],["shared-access",{...grant,route:sharedRoute(route),activities:["read"],since:at-1,offset:480}]] as const){
     writeFileSync(join(store,name+".json"),JSON.stringify(data),{mode:0o600});
   }
   const binding=actorBinding(dir,"p","studio:chat")!;
   expect(contactGrant(binding,{...grant,since:at,route:""},{...route,people:[]},at)).toBeUndefined();
   expect(contactGrant(binding,{...grant,since:at,route:sharedRoute(route)},route,NaN)).toBeUndefined();
   const view=()=>actorProjection(actorFrame(binding,Date.now()),"arrival");
   let i=0;
   const event=(sender?:string,preview=false)=>encounter.remote(contactTurn(dir,"p",who,config,"qqbot",channel,Date.now(),
     sender?[{id:"id"+(++i),sender:{id:sender,name:"same"},timestamp:Date.now(),world:"qqbot",partId:channel,content:"虚构答复"}]:[],preview));
   const receipt={world:"qqbot",channel,messageId:"receipt",text:"晚上一起读书吗？"};
   const invite=(posts:typeof receipt[])=>{
      const turn=event();
      expect(turn.hint).not.toMatch(/<Shared:|penguin|invite offer/);
      expect(turn).not.toHaveProperty("act");
      expect(turn.choices).toHaveLength(6);
      const tonight=turn.choices.find(c=>c.label==="记录已发邀请：今晚 read");
      expect(tonight?.run(()=>{})).toEqual({stage:"queued"});
      turn.finish(posts);
   };
   for(const wrong of [{channel:"elsewhere"},{world:"another"},{messageId:" "},{text:" "}]){
     invite([{...receipt,...wrong}]);expect(view().shared).toBeUndefined();
   }
   invite([]);expect(view().shared).toBeUndefined();
   invite([receipt]);expect(view().shared?.[0]?.state).toBe("offered");
   for(const turn of [event("passerby"),event("official",true)]){
     expect(turn.hint).toBe("");expect(turn.choices).toEqual([]);
   }
   const respond=(sender:string,reply:string)=>{
     const turn=event(sender);
     const answer=turn.choices.find(c=>c.label==="记录对方"+reply+"：今晚 read（#1）");
     expect(answer?.run(()=>{})).toEqual({stage:"queued"});
     turn.finish([]);
   };
   await new Promise(done=>setTimeout(done,5));
   respond("obs:visitor","明确答应");
   expect(view().shared?.[0]?.state).toBe("accepted");
   expect(view().context).not.toMatch(/虚构答复|晚上一起读书吗|groupLink|obs:visitor/);
   await new Promise(done=>setTimeout(done,5));
   respond("official","明确拒绝");
   expect(view().shared?.[0]?.state).toBe("declined");
 }finally{
   if(home===undefined)delete process.env.HOME;else process.env.HOME=home;
   if(profile===undefined)delete process.env.USERPROFILE;else process.env.USERPROFILE=profile;
   rmSync(root,{recursive:true,force:true});
 }
});
