import {test} from "node:test";
import assert from "node:assert/strict";
import {canContact,postOnce,routeFor} from "../../../../packages/use-ema/src/services/qq-delivery.mjs";
import {signalPacket} from "../server/contact.mjs";
import {contactView} from "../client/contact.mjs";

function outbox(stamp,text){
 const posted=[];
 const send=(target,grant,{started=stamp,now=started,reply={}}={})=>
   postOnce(target,grant,text,started,now,async body=>{posted.push(body);return reply;});
 return {posted,send};
}

test("a contact preference changes neither the target nor the rolling attempt limit",async()=>{
 const stamp=Date.parse("2026-06-18T01:15:00+08:00")/1000;
 assert.equal(canContact(stamp,"unknown",0,true),true);
 assert.equal(canContact(stamp,"away",0,false),false);
 assert.equal(canContact(stamp,"occupied",0,true),false);
 assert.equal(canContact(stamp,"unknown",stamp-86399,true),false);
 assert.equal(canContact(stamp,"unknown",stamp-86400,true),true);
 const target={pin:"bound",channel:"private"},grant={pin:target.pin,anytime:true};
 const {send,posted}=outbox(stamp,"晚安。");
 for(const g of [{pin:"bound"},{...grant,anytime:"true"},{...grant,pin:"other"}])
   assert.deepEqual(await send(target,g),{status:"cancelled"});
 assert.deepEqual(await send(target,grant,{now:stamp+30}),{status:"cancelled"});
 const reply={ok:true,channelId:target.channel,result:{id:"receipt"}};
 assert.deepEqual(await send(target,grant,{reply}),{status:"sent",id:"receipt"});
 assert.deepEqual(posted,[{channelId:target.channel,content:"晚安。",proactive:true}]);
});
test("only one pinned group can receive a single request; an unknown acknowledgement is not success",async()=>{
 const actor="reader",channel="qqbot:group:abcdef";
 const config={world:{bindings:{qqbot:actor},qqbot:{default_persona:actor,app_id:123,observer_groups:[77],observer_group_map:{abcdef:77}}},
   activities:{personas:{reader:{world:"qqbot",channel_id:channel,allow_route_drift:false}}}};
 const live={configured:true,gatewayState:"ready",defaultPersona:actor,appId:"123",proactiveGroupPermissions:[]};
 const target=routeFor(actor,config,live);assert.equal(target.channel,channel);
 for(const override of [{defaultPersona:"other"},{gatewayState:"offline"},{appId:456},{proactiveGroupPermissions:[{channelId:channel,status:"denied"}]}]){
   assert.equal(routeFor(actor,config,{...live,...override}),undefined);
 }
 config.world.qqbot.observer_groups.push(88);
 assert.equal(routeFor(actor,config,live),undefined);
 const now=86400+3600,grant={pin:target.pin};
 const {send,posted}=outbox(now,"晚上好！");
 for(const v of [undefined,{...target,pin:"mismatch"}])assert.deepEqual(await send(v,grant),{status:"cancelled"});
 assert.deepEqual(await send(target,grant,{now:now+30}),{status:"cancelled"});
 assert.deepEqual(await send(target,grant,{started:now-1}),{status:"cancelled"});
 assert.equal(posted.length,0);
 assert.deepEqual(await send(target,grant),{status:"uncertain"});
 assert.equal(posted.length,1);
 const reply={ok:true,channelId:channel,result:{id:"new"}};
 assert.deepEqual(await send(target,grant,{now:now+1,reply}),{status:"sent",id:"new"});
 const message={channelId:channel,content:"晚上好！",proactive:true};
 assert.deepEqual(posted,[message,message]);
});
test("co-presence has no geometry, book, weather, speech or motion rights",()=>{
 const client="f".repeat(36),p={revision:1,op:"near",cue:"room",ambient:false};
 assert.deepEqual(signalPacket(client,{...p,visitor:{seat:"desk",activity:"read"},touch:"all",localV2:2,x:7,draft:"abc",allowSky:true,sky:"rain"}),{client,...p});
 assert.equal(signalPacket(client,{...p,ambient:1}),null);
 assert.deepEqual(signalPacket(client,{op:"gone",revision:1,depart:"yes"}),{client,op:"gone",revision:1});
});
for(const visit of [false,true])
test("foreground only: a dwell, a busy bit and an actual caption, never a synthetic glance"+(visit?" with greeting":""),async()=>{
 const restore=globalThis.document;
 try{
  globalThis.document={hidden:false,querySelector:()=>null,documentElement:{hasAttribute:key=>key!=="data-visit"||visit}};
  const s={now:1,p:{x:0,z:0},a:{x:5,z:0,yaw:0},house:{revision:2,pair:true}};
  let t=0;const received=[],remarks=[];
  const bridge=contactView(async (_,packet)=>{
    received.push(packet);
    if(packet.cue==="near")return {ok:true,witness:"a".repeat(32)};
    return packet.ambient?{ok:true,id:2,revision:2,cue:"room",focus:"stay",remaining:3000,remark:"在听吗？"}:{ok:true};
  },()=>({s,ai:{surroundings:()=>({seat:"away",activity:"read"})}}),()=>2,()=>{},()=>t,()=>null,null,line=>remarks.push(line),{busy:()=>false,visit});
  const tick=async at=>{t=at;bridge.tick();await new Promise(r=>setImmediate(r));};
  await tick(0);await tick(5999);assert.equal(received.length,0);
  assert(!s.house.present);
  await tick(6010);
  assert.equal(s.house.present,true);
  const greeting=visit?[{op:"visit",revision:2,cue:"arrival",confirm:true}]:[];
  assert.deepEqual(received,greeting);
  s.house.chatPending=true;await tick(6780);
  assert.deepEqual(received,[...greeting,{op:"near",revision:2,cue:"room",ambient:false,roomActivity:"read"}]);
  s.house.chatPending=false;await tick(7420);
  assert.equal(remarks.length,1);assert.equal(remarks[0].say,"在听吗？");assert.equal(s.house.attention,undefined);
  s.a={x:2.25,z:2,yaw:-Math.PI/2};s.p={x:1.9,z:2};
  await tick(8000);assert.equal(bridge.witness(s),undefined);
  await tick(9000);assert.equal(bridge.witness(s).cue,"near");
  s.p.x=0;await tick(9100);
  assert.deepEqual(received.at(-1),{op:"near",revision:2,cue:"room",roomActivity:"read",ambient:true});
  assert.equal(bridge.witness(s),undefined);
  assert.equal(remarks.length,1);
  document.hidden=true;await tick(9200);
  assert.equal(received.at(-1).op,"gone");assert.equal(received.at(-1).depart,undefined);
 }finally{globalThis.document=restore;}
});
