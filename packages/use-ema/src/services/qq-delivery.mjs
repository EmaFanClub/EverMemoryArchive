// Neither actor nor browser supplies an address, handle, project or HTTP target.
// Only an operator-pinned route of the existing active plugin is eligible.
import {createHash,randomBytes} from "node:crypto";
import {accessReady} from "../../../ema/src/world-media.ts";

// Same wire boundary at selection, reservation and post. This is not a
// vocabulary of acceptable conversation. Private source checks are separate.
export function outsideText(text){
 if(typeof text!=="string"||!/^.{2,56}$/u.test(text.trim())||[...text].length>56||!/\p{L}/u.test(text))return false;
 const s=text.normalize("NFKC");
 return !/[\p{C}\p{Zl}\p{Zp}@#<>{}\[\]/\\:=]/u.test(s)&&
   !/(?:https?|www|ftp|[\p{L}\d-]\.[a-z]{2,})/iu.test(s)&&
   !/\p{N}{3}/u.test(s.replace(/[\p{P}\p{Z}]/gu,""))&&
   !/(?:地址|位置|定位|在家|房间|附近|家里|地名|门口|街道|经度|纬度|坐标|小区|账[号户]|帐号|私聊|私信|微信|密码|验证码|密钥|QQ|群号|手机号|订单|邮箱|身份证)/iu.test(s.replace(/[^\p{L}]/gu,""));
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
 return {channel:ch,pin:routePin(actor,qq.app_id,ch,groups[0])};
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
 async function send(text,stamp,proof,live){
   let handedOff=false;
   try{
     const route=await inspect();
     if(!route)return "rejected";
     const {target,cfg}=route;
     const finish=await prepareDelivery?.(target);
     let receipt;
     const now=Math.floor(Date.now()/1000);
     if(!live()||!ready()||!accessReady(proof,"message",stamp,now))return "rejected";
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
 return Object.assign(send,{ready,start,offers:contactOptions,anytime:grant.anytime===true,open:async()=>!!await inspect(),
   audience:()=>ready()?audienceFor(actor,config(),grant):undefined});
}

// The grant authorizes a channel, never a send. Local time, absence and the
// rolling limit affect only QQ, not whether the actor gets to think or act.
export function canContact(now,company,lastAttempt,anytime) {
  if (!Number.isSafeInteger(now) || now<1 || company==="occupied") return false;
  return contactHour((Math.floor(now/3600)+8)%24,anytime)
    && (anytime || company==="away") && (lastAttempt===0 ||
      Number.isSafeInteger(lastAttempt) && lastAttempt>0 && now-lastAttempt>=86400);
}

function available(l,at,company) {
  const now=Math.floor(at), ch=l.channel;
  return !l.closed && !l.prevent && !l.errors && ch?.ready() &&
    canContact(now,company,l.lineAttempt,ch.anytime) &&
    (ch.anytime || l.departed>0 && now-l.departed>=300 && now-l.departed<86400);
}

export function contactOptions(l,now,company) {
  if (l.delivery || !available(l,now,company) || !l.channel.audience()) return [];
  return l.view.media.map(via=>({id:"qq."+via,via,label:via==="phone"?"用手机打开 QQ 联系她":"去书桌用电脑打开 QQ 联系她"}));
}

// The sole alarm is owned by the actor. The token and text never enter
// resume.json, a World frame, a history entry or a retry queue.
async function start(l,via,text,revision,at,company) {
  const key=l.journal.key, started=Math.floor(at), channel=l.channel;
  if (!key || !outsideText(text) || !contactOptions(l,at,company).some(o=>o.via===via)) return;
  const token=randomBytes(32).toString('hex');
  const medium=(phase,now)=>l.command({op:"medium",revision,req:{via,token,phase}},now);
  const opening=await medium("opening",at);
  if (!opening?.ok) return;
  const trace={via,started};
  l.journal.safe(l.journal.openDevice,trace);
  l.outbound={key,phase:"opening"};
  const ticket={interrupted:l.turn?.interrupted,at:Math.max(started+1,at+opening.delay/1000),async advance(now,presence) {
    const stamp=Math.floor(now);
    const current=()=>!ticket.interrupted && !l.closed && l.channel===channel;
    const live=()=>current() && available(l,now,presence) &&
      stamp>started && stamp-started<30;
    if (now<ticket.at) return;
    let result="cancelled";
    if (live() && !trace.taken) {
      if ((await medium("active",now))?.ok) {
        trace.taken=stamp;
        ticket.at=stamp+1;
        l.journal.safe(l.journal.access,key,trace,l);
        return;
      }
    } else if (live() && !trace.opened) {
      if (await channel.open().catch(()=>false) && live() && (await medium("opened",now))?.ok) {
        trace.opened=stamp;
        ticket.at=stamp+1;
        l.journal.safe(l.journal.access,key,trace,l);
        return;
      }
    } else if (live()) {
      const {proof}=await medium("proof",now);
      if (live() && accessReady(proof,"message",started,stamp)) {
        const previous=l.lineAttempt;
        l.outbound.phase="submitting";
        l.lineAttempt=stamp;
        l.persist();
        result="uncertain";
        const ack=await channel(text,started,proof,current).catch(()=>false);
        if (ack===true) result="sent";
        if (ack==="rejected") { l.lineAttempt=previous; result="cancelled"; }
      }
    }
    l.delivery=null;
    l.outbound=null;
    l.journal.safe(l.journal.delivery,key,result,stamp);
    l.persist();
    await medium(result==="sent"?"posted":"cancelled",now);
  }};
  l.delivery=ticket;
  return true;
}
