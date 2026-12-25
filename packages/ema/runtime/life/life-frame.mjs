// Describe the current World; meaning, retention, goal editing and clocks belong to EMA.
import {createHash} from "node:crypto";
export { accessReady, contactHour } from "../../src/cognition/life-continuity.ts";
import {openLifeTurn,outboundOpportunity} from "../../src/cognition/life-continuity.ts";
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
const guidance="\nlife 是机会，不是任务。company: unknown 未知，occupied 不打扰，present 同室但不知方位，near 在近处，away 已离开。人在不等于想互动。thought 是你以前想与对方做的事，不是请求或承诺。可忽略，或可选顶层 reach:{id,choose:'wait'|'drop'|'try'}。同室的 try 仍需你自己写 publicLine 或选可用 skill 并给 focus；可以只安静靠近，不替对方做决定。last 只是呈现或执行回执，沉默不代表态度。";
const normal="\n想留待合适时机再找她，可选 reach:{kind:'share'|'company'|'ask'|'invite',theme:自取2至14字私密主题}，不写原话。life.notNow 仅是暂不可做的可能，可以留 want:{name:其中的动作名} 或 want:'drop'，仍只从 allowed 选眼前一步；系统不会替你推进。有限活动后可选 after:'finish' 到结束再考虑，默认按 seconds 留白。";
function contact(view){
 if(!view.outside)return "";
 const reach=view.opening?"{choose:'try'}":"{id:thought.id,choose:'try'}";
 return "\nlife.outside 只表示设备可用，不是来信或催促。若你现在想主动联系她，顶层填 reach:"+reach+"、via（从 life.media 选 phone 随身手机或 computer 书桌电脑）、action（该设备 with 中的一项，rest 表示专心联系，不填 to）、outsideLine（自己新写的2至56字，发往已授权的私人群，不带原文、位置、链接或私人信息）。先拿起或走到设备、打开 QQ 才能尝试发送。不要同时在房间说话或做互动动作。也可以不联系。";
}
function overlaps(text,context){
 const tokens=Array.from(text);
 if(context.includes(text))return true;
 for(let i=0;i<=tokens.length-5;i++)if(context.includes(tokens.slice(i,i+5).join("")))return true;
 return false;
}
export function lifeFrame(input,state,actor,sub,personal,home){
 const encounter=state.event==="arrival"&&input.company==="present";
 const scheduled=!state.window&&["clock","presence"].includes(state.event);
 const scope=createHash("sha256").update(JSON.stringify([sub,"default_project","studio:chat"])).digest("hex");
 const allowed=!!input.route&&outboundOpportunity(input.route);
 const canWriteOutside=allowed&&input.route.anytime===true?"anytime":allowed;
 const current=state.habitat;
 const potential=[...personal,...home].map(d=>d.id).filter(s=>!["attention","refill","open","later","take","put","next","lower","moveVase"].includes(s));
 const obstacles={};
 if(current?.hand!=null)obstacles.hands=state.allowed.includes("put")?"可先放下":"可以带着走，另找空位放下";
 if(state.allowed.includes("read")&&!current?.seats?.includes(current?.at))obstacles.read="明确选一个 seats 作为 to";
 const api=openLifeTurn({scope,now:input.now,turn:input.turn,prior:input.prior,company:input.company,
   options:state.allowed,potential,normal:scheduled,encounter,durations:input.spans,obstacles,
   destinations:obstacles.read?current?.seats:[],canWriteOutside,opening:input.opening===true,
   access:input.access&&current?.revision===input.access.revision&&current.at===input.access.at?input.access:undefined});
 const mail=contact(api.view);
 const hint=api.view.outside?" 若真在这段话里邀请一起做事，可另附 invitation:{activity:read/listen/game/tea/walk/meal/chat/watch,when:soon/today/tonight/tomorrow/tomorrowNight/later}；没发出去就不算。":"";
 const moment="\n有人在场，并不知道对方是否有空。你可以没有任何新念头。若自己确实有事想稍后再说或一起做，可选 reach:{kind:share/ask/company/invite,theme:自己取的2至14字私密主题}。已有念头可留着、换掉或放下；这不是预约，不会替你说话或行动。";
 const prompt=guidance+(scheduled?normal:encounter?moment:"")+mail+hint;
 // Preserve the original sources even if the adapter cuts the wire history.
 const sources=[state.onMind,state.review,state.lines?.slice(),state.items?.slice(),state.book,state.events,state.previous,state.habitat,state.desk,state.notice];
 const context=actor.context+JSON.stringify(sources);
 const letters=s=>s.normalize("NFKC").replace(/[^\p{L}]/gu,"").toLowerCase();
 function privateCopy(text,raw){
   const body=letters(text);
   const topic=api.view.thought?.theme;
   if(topic&&body.includes(letters(topic)))return true;
   const extra=[input.prior,state.weave,raw.publicLine,raw.wish,raw.note,raw.review,raw.association];
   const material=letters(context+actor.context+JSON.stringify(extra));
   if(body.length>=2&&overlaps(body,material))return true;
   const copied=x=>typeof x==="string"?(letters(x).length>=4&&body.includes(letters(x))):
      !!x&&typeof x==="object"&&Object.values(x).some(copied);
   return copied([sources,extra]);
 }
 const blocked=input.company==="occupied";
 const onlyRoom=state.contact==="room";
 const brief=encounter?moment:"\nlife 是可选机会。reach:{kind:share/ask/company/invite,theme:2至14字私密主题} 或 {id,choose:wait/drop/try}。同室的 try 还须自行决定 publicLine 或可用 skill 并给 focus，occupied 不打扰。不把同室当邀请。可用 want:{name:notNow中的动作} 留想法，after:finish 在活动结束再考虑。"+mail+hint;
 return {view:api.view,prompt,brief,contactPrompt:mail+hint,blocked,onlyRoom,finish(raw,speech,motion,privatePhrase){
   const safe=s=>actor.allowsUtterance(s)&&!overlaps(s,context)&&!privatePhrase(s);
   const text=raw.outsideLine;
   const outside=api.view.outside&&outsideText(text)&&safe(text)&&!privateCopy(text,raw);
   const result=api.settle(raw,{spoken:!!speech,motion:!!motion,outside:!!outside},safe);
   if(api.view.media?.length)result.audit.media=api.view.media.map(m=>m.via);
   if(result.external){
     result.outsideLine=text;
     const item=raw.invitation;
     if(item&&["read","listen","game","tea","walk","meal","chat","watch"].includes(item.activity)&&
        ["soon","today","tonight","tomorrow","tomorrowNight","later"].includes(item.when))
       result.invitation={activity:item.activity,when:item.when};
   }
   return result;
 }};
}
