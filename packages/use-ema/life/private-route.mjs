// Neither actor nor browser supplies an address, handle, project or HTTP target.
// Only an operator-pinned route of the existing active plugin is eligible.
import {createHash} from "node:crypto";
import {accessReady,contactHour,outsideText} from "../../ema/runtime/actor/life-frame.mjs";
function configured(actor,config){
 const qq=config?.world?.qqbot,t=config?.activities?.personas?.[actor];
 const ch=t?.channel_id,groups=qq?.observer_groups,map=qq?.observer_group_map;
 if(!actor||!qq?.app_id||config.world.bindings?.qqbot!==actor||qq.default_persona!==actor||
    !/^qqbot:group:[\w-]{5,160}$/.test(ch)||t?.world!=="qqbot"||t.allow_route_drift!==false||
    !Array.isArray(groups)||groups.length!==1||!groups[0]||!map||Object.keys(map).length!==1||
    String(map[ch]??map[ch.slice("qqbot:group:".length)])!==String(groups[0]))return;
 const key=JSON.stringify([actor,String(qq.app_id),ch,String(groups[0])]);
 return {channel:ch,pin:createHash("sha256").update(key).digest("hex")};
}
// Read authority is for the *same* installed conversation as the device.
// A contact preference cannot select a destination or grant delivery.
export function audienceFor(actor,config,grant){
 const target=configured(actor,config);
 if(target&&grant?.actor===actor&&target.pin===grant.pin)
   return {world:"qqbot",channel:target.channel,outgoing:config.activities.personas[actor].initiative==="outgoing"};
}
export function routeFor(actor,config,live){
 const target=configured(actor,config),qq=config?.world?.qqbot;
 if(!target||live?.configured!==true||live?.gatewayState!=="ready"||live.defaultPersona!==actor||
    String(live.appId)!==String(qq.app_id)||!Array.isArray(live.proactiveGroupPermissions)||
    live.proactiveGroupPermissions.some(x=>x.channelId===target.channel&&x.status!=="allowed"))return;
 return target;
}
export async function postOnce(target,grant,text,stamp,now,post){
 const hour=(Math.floor(now/3600)+8)%24;
 if(!target?.pin||grant?.pin!==target.pin||!Number.isSafeInteger(now)||!Number.isSafeInteger(stamp)||now-stamp<0||now-stamp>=30||
    !contactHour(hour,grant.anytime)||!outsideText(text))return false;
 const res=await post({channelId:target.channel,content:text,proactive:true});
 return res?.ok===true&&res.channelId===target.channel&&!!res.result?.id;
}
// This links an ACK from the same World, never an extra post or a history scan.
export function captureOffer(sharedWorldTurn,binding,actor,cfg,target,at,invitation){
 if(!invitation||!target||!binding||binding.persona!==actor)return;
 const q=cfg.world.qqbot;
 const people=Object.entries(q.observer_user_map??{}).filter(([,id])=>String(id)!==String(q.observer_bot_user_id));
 if(people.length!==1)return;
 const [open,observer]=people[0];
 const route={world:"qqbot",channel:target.channel,account:JSON.stringify([String(q.app_id),String(q.observer_groups[0])]),people:[open,"obs:"+observer]};
 const t=sharedWorldTurn(binding,route,{at,inputs:[]});
 return t&&((confirmed,now)=>t.commit({move:"offer",activity:invitation.activity,when:invitation.when},confirmed,now));
}
// Same grant, receipt and fresh route proof for an embedded caller or the CLI.
// No request can express a recipient. Grant absence never implies permission.
export function privateChannel(actor,readGrant,config,request,prepareDelivery){
 const read=()=>{try{return readGrant();}catch{return null;}};
 const grant=read();
 if(!actor||grant?.actor!==actor||!/^[a-f0-9]{64}$/.test(grant.pin))return null;
 function ready(){
   const g=read();
   return g?.actor===actor&&g.pin===grant.pin&&g.anytime===grant.anytime;
 }
 async function inspect(){
   if(!ready())return;
   const live=await request("GET","status"),cfg=config();
   const target=routeFor(actor,cfg,live);
   if(ready()&&target?.pin===grant.pin)return {target,cfg};
 }
 async function send(text,stamp,invitation,proof){
   let handedOff=false;
   try{
     const route=await inspect();
     if(!route)return "rejected";
     const {target,cfg}=route;
     const finish=await prepareDelivery?.(cfg,target,invitation);
     let receipt;
     const now=Math.floor(Date.now()/1000);
     if(!ready()||!accessReady(proof,"message",stamp,now))return "rejected";
     const ok=await postOnce(target,grant,text,stamp,now,async body=>{
       handedOff=true;
       const reply=await request("POST","actions/message.post",body);
       receipt=reply?.result?.id;
       if(reply?.blocked===true&&reply.ok===false)handedOff=false;
       return reply;
     });
     // Losing local persistence after a real ACK must never trigger a resend.
     if(ok){try{finish?.(true,Date.now(),receipt,text);}catch{}return true;}
   }catch{}
   return handedOff?false:"rejected";
 }
 return Object.assign(send,{ready,anytime:grant.anytime===true,open:async()=>!!await inspect(),
   audience:()=>ready()?audienceFor(actor,config(),grant):undefined});
}
