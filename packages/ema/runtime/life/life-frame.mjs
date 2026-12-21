// Describe the current World; meaning, retention, goal editing and clocks belong to EMA.
import {existsSync} from "node:fs";
import {createHash} from "node:crypto";
const pinned=new URL("./life-continuity.ts",import.meta.url);
const {openLifeTurn,outboundOpportunity}=await import((existsSync(pinned)?pinned:
  new URL("../../src/cognition/life-continuity.ts",import.meta.url)).href);
const guidance="\nlife 是机会，不是任务。company: unknown 未知，occupied 不打扰，present 同室但不知方位，near 在近处，away 已离开。人在不等于想互动。thought 是你以前想与对方做的事，不是请求或承诺。可忽略，或可选顶层 reach:{id,choose:'wait'|'drop'|'try'}。try 仍需你自己写 publicLine 或选可用 skill 并给 focus；可以只安静靠近，不替对方做决定。last 只是呈现或执行回执，沉默不代表态度。";
const normal="\n想留待合适时机再找她，可选 reach:{kind:'share'|'company'|'ask'|'invite',theme:自取2至14字私密主题}，不写原话。life.notNow 仅是暂不可做的可能，可以留 want:{name:其中的动作名} 或 want:'drop'，仍只从 allowed 选眼前一步；系统不会替你推进。有限活动后可选 after:'finish' 到结束再考虑，默认按 seconds 留白。";
const mail="\n仅在 life.outside 为真时，已有 thought 用 reach:{id,choose:'try'}；仅 life.opening 为真时，若你此时自己想主动联系她，也可直接选 reach:{choose:'try'}，不必先有昨天的念头。也可以什么都不发。决定联系时单独写 outsideLine（一句新写的普通问候或邀请，面向已授权的私人群，不含话题原文、聊天、位置或任何私人信息）。先自己选 life.media 里的一条路，顶层 via 填该路的 via（phone 随身手机、computer 去书桌用电脑；仅限列出的设备，也可不选），action 须在该路的 with 里；用 rest 专心联系，不用另填 to；可边做支持的事边看手机。先拿起或走到设备、打开 QQ 才能尝试发送；不想打扰就等或放弃。";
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
 const canWriteOutside=!!input.route&&outboundOpportunity(input.route);
 const current=state.habitat;
 const potential=[...personal,...home].map(d=>d.id).filter(s=>!["attention","refill","open","later","take","put","next","lower","moveVase"].includes(s));
 const obstacles={};
 if(current?.hand!=null)obstacles.hands=state.allowed.includes("put")?"可先放下":"可以带着走，另找空位放下";
 if(state.allowed.includes("read")&&!current?.seats?.includes(current?.at))obstacles.read="明确选一个 seats 作为 to";
 const api=openLifeTurn({scope,now:input.now,turn:input.turn,prior:input.prior,company:input.company,
   options:state.allowed,potential,normal:scheduled,encounter,durations:input.spans,obstacles,
   destinations:obstacles.read?current?.seats:[],canWriteOutside,opening:input.opening===true,
   access:input.access&&current?.revision===input.access.revision&&current.at===input.access.at?input.access:undefined});
 const invitation=api.view.outside&&api.view.thought?.kind==="invite";
 const hint=invitation?" 若真在这段话里邀请一起做事，可另附 invitation:{activity:read/listen/game/tea/walk/meal/chat/watch,when:soon/today/tonight/tomorrow/tomorrowNight/later}；没发出去就不算。":"";
 const moment="\n有人在场，并不知道对方是否有空。你可以没有任何新念头。若自己确实有事想稍后再说或一起做，可选 reach:{kind:share/ask/company/invite,theme:自己取的2至14字私密主题}。已有念头可留着、换掉或放下；这不是预约，不会替你说话或行动。";
 const prompt=guidance+(scheduled?normal:encounter?moment:"")+(api.view.outside?mail:"")+hint;
 const context=actor.context+JSON.stringify([state.onMind,state.review,state.lines,state.items,state.book,state.events,state.previous,state.habitat,state.desk,state.notice]);
 const letters=s=>s.normalize("NFKC").replace(/[^\p{L}]/gu,"").toLowerCase();
 function privateCopy(text,raw){
   const body=letters(text);
   if(body.length<2)return true;
   const topic=api.view.thought?.theme;
   if(topic&&body.includes(letters(topic)))return true;
   const extra=[input.prior,state.weave,raw.publicLine,raw.wish,raw.note,raw.review,raw.association];
   const material=letters(context+JSON.stringify(extra));
   if(overlaps(body,material))return true;
   const copied=x=>typeof x==="string"?(letters(x).length>=4&&body.includes(letters(x))):
      !!x&&typeof x==="object"&&Object.values(x).some(copied);
   return copied([state.lines,state.onMind,state.items,state.review,state.previous,state.habitat,extra]);
 }
 const blocked=input.company==="occupied";
 const onlyRoom=state.contact==="room";
 const brief=encounter?moment:"\nlife 是可选机会。reach:{kind:share/ask/company/invite,theme:2至14字私密主题} 或 {id,choose:wait/drop/try}。try 还须自行决定 publicLine 或可用 skill 并给 focus，occupied 不打扰。不把同室当邀请。可用 want:{name:notNow中的动作} 留想法，after:finish 在活动结束再考虑。"+(api.view.outside?mail:"")+hint;
 return {view:api.view,prompt,brief,blocked,onlyRoom,finish(raw,speech,motion,privatePhrase){
   const safe=s=>actor.allowsUtterance(s)&&!overlaps(s,context)&&!privatePhrase(s);
   const text=raw.outsideLine;
   const outside=api.view.outside&&typeof text==="string"&&/^[\p{L}，。！？、～~…,. !?]{2,56}$/u.test(text)&&
     !/(?:地址|位置|定位|在家|房间|窗外|附近|家里|天气|温度|地名|路上|门口|街道|账号|私聊|微信|密码|QQ|书页|群号|私信|聊天|心愿|愿望|经度|纬度|坐标|小区|手机|用户|订单|邮箱|https|www)/iu.test(text)
     &&safe(text)&&!privateCopy(text,raw);
   const result=api.settle(raw,{spoken:!!speech,motion:!!motion,outside:!!outside},safe);
   if(api.view.media?.length)result.audit.media=api.view.media.map(m=>m.via);
   if(result.external){
     result.outsideLine=text;
     const item=raw.invitation;
     if(invitation&&item&&["read","listen","game","tea","walk","meal","chat","watch"].includes(item.activity)&&
        ["soon","today","tonight","tomorrow","tomorrowNight","later"].includes(item.when))
       result.invitation={activity:item.activity,when:item.when};
   }
   return result;
 }};
}
