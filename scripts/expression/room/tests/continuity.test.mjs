import {test} from "node:test";
import assert from "node:assert/strict";
import {canContact,postOnce,routeFor} from "../../../../packages/use-ema/src/services/qq-delivery.mjs";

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
