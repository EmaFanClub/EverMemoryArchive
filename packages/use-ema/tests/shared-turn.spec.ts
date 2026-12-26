import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {actorDigest,actorBinding,actorFrame,actorProjection,sharedRoute} from "@prism-shadow/EverMemoryArchive";
import {contactFor,encounter} from "../src/services/shared-turn.js";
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
   const view=()=>actorProjection(actorFrame(binding,Date.now()),"arrival");
   let i=0;
   const event=(sender?:string,preview=false)=>encounter(dir,"p",who,config,"qqbot",channel,Date.now(),sender?[{id:"id"+(++i),sender:{id:sender,name:"same"},timestamp:Date.now(),world:"qqbot",partId:channel,content:"虚构答复"}]:[],preview);
   const finish=(e:ReturnType<typeof event>,mark:{move:string;activity?:string;when?:string;ref?:number},ack?:string)=>{
      expect(e.hint).not.toContain("<Shared:");
      const args=mark.activity?[mark.activity,mark.when!]:[String(mark.ref)];
      expect(e.act?.("invite",mark.move,...args)).toEqual({stage:"queued"});
      const result:any={text:"done",worldPosts:ack?[{world:"qqbot",channel:ack,messageId:"receipt",text:"晚上一起读书吗？"}]:[]};
      e.finish(result);expect(result.text).toBe("done");
   };
   const invite={move:"offer",when:"tonight",activity:"read"};
   finish(event(),invite,"elsewhere");expect(view().shared).toBeUndefined();
   finish(event(),invite);expect(view().shared).toBeUndefined();
   finish(event(),invite,channel);expect(view().shared?.[0]?.state).toBe("offered");
   expect(event("passerby").hint).toBe("");expect(event("official",true).hint).toBe("");
   await new Promise(done=>setTimeout(done,5));
   finish(event("obs:visitor"),{move:"accept",ref:1});
   expect(view().shared?.[0]?.state).toBe("accepted");
   expect(view().context).not.toMatch(/虚构答复|晚上一起读书吗|groupLink|obs:visitor/);
   await new Promise(done=>setTimeout(done,5));
   finish(event("official"),{move:"pass",ref:1});
   expect(view().shared?.[0]?.state).toBe("declined");
 }finally{
   if(home===undefined)delete process.env.HOME;else process.env.HOME=home;
   if(profile===undefined)delete process.env.USERPROFILE;else process.env.USERPROFILE=profile;
   rmSync(root,{recursive:true,force:true});
 }
});
