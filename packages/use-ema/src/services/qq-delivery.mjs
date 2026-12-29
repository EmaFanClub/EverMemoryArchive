// Neither actor nor browser supplies an address, handle, project or HTTP target.
// Only an operator-pinned route of the existing active plugin is eligible.
import {createHash,randomBytes} from "node:crypto";
import {postReceipt} from "../../../ema/src/cognition/world-posts.ts";
import {accessReady} from "../../../ema/src/world-media.ts";

// Same wire boundary at selection, reservation and post. This is not a
// vocabulary of acceptable conversation. Private source checks are separate.
export function outsideText(text){
 if(typeof text!=="string"||!text.trim())return false;
 const s=text.normalize("NFKC"),compact=s.replace(/[\p{P}\p{Z}]/gu,"");
 return !/[\p{C}\p{Zl}\p{Zp}@#<>{}\[\]/\\:=]/u.test(s)&&
   !/(?:https?|www|ftp|[\p{L}\d-]\.[a-z]{2,})/iu.test(s)&&
   !/\p{N}{3}/u.test(compact)&&
   !/(?:密码|验证码|密钥|账[号户]|帐号|身份证|手机号|群号|微信号?|QQ号|邮箱|订单号?)(?:是|为|[a-z\d])/iu.test(compact)&&
   !/(?:地址|坐标|经度|纬度|定位|私(?:聊|信)原文)(?:是|为|在|\d)|(?:街|路|巷|小区)\d+(?:号|栋|单元)/u.test(compact);
}
/** The channel owner can waive presence and quiet hours, not the other
 * checks. Never manufacture a departure or change the observed company. */
export const contactHour = (hour,anytime) => Number.isInteger(hour) && hour>=0 && hour<24 &&
  (anytime===true || hour>=9 && hour<22);

export function routePin(actor,appId,channel,group) {
 return createHash("sha256").update(JSON.stringify([actor,String(appId),channel,String(group)])).digest("hex");
}
function configured(actor,config){
 const qq=config?.world?.qqbot,t=config?.activities?.personas?.[actor];
 const ch=t?.channel_id,groups=qq?.observer_groups,map=qq?.observer_group_map;
 if(!actor||!qq?.app_id||config.world.bindings?.qqbot!==actor||qq.default_persona!==actor||
    !/^qqbot:group:[\w-]{5,160}$/.test(ch)||t?.world!=="qqbot"||t.allow_route_drift!==false||
    !Array.isArray(groups)||groups.length!==1||!groups[0]||!map||Object.keys(map).length!==1||
    String(map[ch]??map[ch.slice("qqbot:group:".length)])!==String(groups[0]))return;
 return {world:t.world,channel:ch,pin:routePin(actor,qq.app_id,ch,groups[0])};
}
// Read authority is for the *same* installed conversation as the device.
// A contact preference cannot select a destination or grant delivery.
export function audienceFor(actor,config,grant){
 const target=configured(actor,config);
 if(target&&grant?.actor===actor&&target.pin===grant.pin)
   return {world:target.world,channel:target.channel,outgoing:config.activities.personas[actor].initiative==="outgoing"};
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
 if(!target?.pin||!target.channel||grant?.pin!==target.pin||!Number.isSafeInteger(now)||!Number.isSafeInteger(stamp)||now-stamp<0||now-stamp>=30||
    !contactHour(hour,grant.anytime)||!outsideText(text))return {status:"cancelled"};
 let reply;
 try{reply=await post({channelId:target.channel,content:text,proactive:true});}
 catch{/* No reply: the World may still have delivered it. */}
 return postReceipt(reply,"qqbot",target.channel,{explicit:true});
}
// Both operations use public World routes. The actor cannot provide a path or recipient.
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
   const live=await request("/world/qqbot/status",{method:"GET"}),cfg=config();
   const target=routeFor(actor,cfg,live);
   if(ready()&&target?.pin===grant.pin)return target;
 }
 function audience(){
   try{if(ready())return audienceFor(actor,config(),grant);}catch{/* Invalidated configuration. */}
 }
 async function send(l,text,started,medium,live){
   const target=await inspect().catch(()=>null);
   if(!target || !live(l.clock()))return "cancelled";
   let finish;
   try{finish=await prepareDelivery?.({world:target.world,channel:target.channel});}catch{return "cancelled";}
   // Ask HD0 last: neither a gateway wait nor a chat snapshot may spend
   // yesterday's device proof. No await between this check and handoff.
   const {proof}=await medium("proof",l.clock());
   const at=l.clock(), now=Math.floor(at);
   if(!live(at,audience)||!accessReady(proof,"message",started,now))return "cancelled";
   const previous=l.lineAttempt;
   l.outbound.phase="submitting";
   l.lineAttempt=now;
   l.persist();
   const {status,id}=await postOnce(target,grant,text,started,now,body=>request("/world/qqbot/actions/message.post",{
     method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),
   }));
   if(status==="cancelled")l.lineAttempt=previous;
   if(status==="sent"){
     // A local archive failure cannot undo a platform acknowledgement.
     try{await finish?.(true,Math.trunc(l.clock()*1000),id,text);}catch{}
   }
   return status;
 }
 return {ready,audience,accepts:outsideText,offers:contactOptions,anytime:grant.anytime===true,
   start:(...args)=>start(send,...args),open:async()=>!!await inspect()};
}

// The grant authorizes a channel, never a send. Local time, absence and the
// rolling limit affect only QQ, not whether the actor gets to think or act.
export function canContact(now,company,lastAttempt,anytime) {
  if (!Number.isSafeInteger(now) || now<1 || company==="occupied") return false;
  return contactHour((Math.floor(now/3600)+8)%24,anytime)
    && (anytime || company==="away") && (lastAttempt===0 ||
      Number.isSafeInteger(lastAttempt) && lastAttempt>0 && now-lastAttempt>=86400);
}

// Offers use the observation. Recheck the same source before each device handoff.
function available(l,at) {
  const now=Math.floor(at), ch=l.channel;
  const occupied=l.encounter.observe()?.busy || l.dwelling.current?.id==="sleep";
  const company=occupied ? "occupied" : l.awaySince ? "away" : "unknown";
  return !l.closed && ch &&
    canContact(now,company,l.lineAttempt,ch.anytime) &&
    (ch.anytime || l.awaySince>0 && now-l.awaySince>=300 && now-l.awaySince<86400);
}

function devices(l,now) {
  // audience checks both the current grant and its route.
  return !l.delivery && available(l,now) && l.channel.audience() ? l.view.media : [];
}

export function contactOptions(l,now) {
  return devices(l,now).map(via=>({via,label:via==="phone"?"用手机在 QQ 群里说话":"到书桌前用电脑在 QQ 群里说话"}));
}

// The sole alarm is owned by the actor. The token and text never enter
// resume.json, a World frame, a history entry or a retry queue.
async function start(send,l,via,text,revision,at) {
  const key=l.journal.key, started=Math.floor(at), channel=l.channel;
  if (!key || !outsideText(text) || !devices(l,at).includes(via)) return;
  const token=randomBytes(32).toString('hex');
  const medium=(phase,now)=>l.command({op:"medium",revision,req:{via,token,phase}},now);
  const opening=await medium("opening",at);
  if (!opening?.ok) return;
  const trace={via,started};
  l.journal.safe(l.journal.openDevice,trace);
  l.outbound={key,phase:"opening"};
  const ticket={interrupted:l.turn?.interrupted,at:Math.max(started+1,at+opening.delay/1000),async advance() {
    const now=l.clock();
    if (now<ticket.at) return;
    const live=(time,verify=channel.ready)=>!ticket.interrupted && l.channel===channel &&
      available(l,time) && verify() && Math.floor(time)>started && Math.floor(time)-started<30;
    let result="cancelled";
    if (trace.opened) {
      if (live(now)) result=await send(l,text,started,medium,live);
    } else {
      const opening=!!trace.taken;
      const ready=!opening || live(now) && await channel.open().catch(()=>false);
      const at=l.clock();
      if (ready && live(at) && (await medium(opening?"opened":"active",at))?.ok) {
        trace[opening?"opened":"taken"]=Math.floor(at);
        ticket.at=Math.floor(at)+1;
        l.journal.safe(l.journal.access,key,trace);
        return;
      }
    }
    const done=l.clock();
    l.delivery=null;
    l.outbound=null;
    l.journal.safe(l.journal.delivery,key,result,Math.floor(done));
    l.persist();
    await medium(result==="sent"?"posted":"cancelled",done);
  }};
  l.delivery=ticket;
  return true;
}
