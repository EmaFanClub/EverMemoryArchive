// Local visitor controller. The SDK owns claims/progress, this adapter supplies
// contact evidence from the simulation. Rendering is a read-only, optional view.
import {itemLedger,acquireItem,releaseItem,stepItem,itemReceipt} from "../../../../packages/ema/src/worlds/object-lifecycle.ts";
import {sinkDuration} from "./sink-steps.mjs";
import {stairTime} from "./stool.mjs";
import {placesAction} from "./places.mjs";
import {walks} from "./goals.mjs";
import {turn} from "./coordinates.mjs";
import {flat,locationOf,stack} from "./book-layout.mjs";
import {feedback,confirmedVisit} from "./visit-actions.mjs";
import {teaTransfer,setDownCup} from "./tea-location.mjs";
import {atTray,diningSide,dishMark} from "./dish-layout.mjs";
import {sofaIntent} from "./sofa.mjs";
const ports=new WeakMap();
const marks={night:"BookNight",sofa:"SofaBook",table:"TeaBooks",tray:"BookTray"};
function bookMark(place,i){
  if(place==="shelf")return flat(i)?"BookPile":["BookRow","BookRowLeft","BookRowRight"][i];
  return Object.hasOwn(marks,place)?marks[place]:undefined;
}
const takeSeat = new Set(["meal","drink"]);
const steps={meal:2.78,drink:3.28,clear:0,brew:4.3,cook:9+4*stairTime,refill:3.2};
const messages={pad:"拿抱枕",phone:"看手机",coffee:"喝咖啡",meal:"吃饭",drink:"喝茶",clear:"收拾餐具",brew:"泡茶",cook:"做饭",refill:"续茶",move:"放书"};
const names={approach:"走近",grasp:"拿起",carry:"带过去",use:"正在",place:"放下",commit:"确认中",settle:"完成"};
export function tripLabel(s){
 const v=s.itemTrip;
 return v?names[v.claim.phase]+" · "+messages[v.claim.verb]:"";
}
export function endItem(s,reason=""){
 const v=s.itemTrip;if(!v)return;
 const role=s.places?.roles[0];
 if(role&&v.claim.phase!=="settle"&&role.want===v.mark){
   if(role.phase==="walk"||role.phase==="clear")role.reroute=true;
   role.want=role.phase==="in"?role.site:role.seat;
 }
 releaseItem(s.itemLedger,v.claim.id);
 delete s.itemTrip;ports.delete(s);
 if(reason)feedback(s,reason);
}
function refuse(s,text){feedback(s,text);return false;}
function busy(s,personal=false){
 const h=s.house,a=s.activities?.actors?.[0];
 if(!h||h.local||s.rehearsal||h.revision<0||(!personal&&s.now-h.receivedAt>32))return "等房间同步后再试";
 if(s.night?.slots?.[0])return "先结束当前活动再拿东西";
 if(s.reading||s.wantBook||a?.book||s.library?.job)return "先放下手里的书";
 if(h.affection||h.joint||h.pair||s.hug||s.pat||s.sofa?.pillow||s.activities?.flow||s.daily||
    s.laundry?.job||s.objects?.job||s.objects?.owner===0||s.meal||s.stoolReturn||s.tea&&s.tea.phase!=="served")return "先腾出双手";
 return "";
}
function route(s,v,mark){
 v.mark=mark;v.arrived=null;
 if(mark==="sofa"&&s.places.roles[0].seat==="sofa"&&s.places.roles[0].phase==="idle")return;
 placesAction(s,mark==="sofa"?"mySofa"+(v.diningSide??""):"my"+mark);
}
function open(s,desc,v,send){
 const reason=busy(s,!!v.hand);
 if(reason||s.itemTrip||!s.places||!v.mark)return refuse(s,reason||"先完成手上的动作");
 const claim=acquireItem(s.itemLedger??=itemLedger(),{actor:"visitor",hands:["left","right"],...desc},s.now);
 if(!claim)return refuse(s,"手里还拿着东西");
 const trip=s.itemTrip={...v,claim,started:s.now,revision:s.house.revision};
 if(trip.diningSide!=null)s.house.diningSide=trip.diningSide;
 ports.set(s,send);route(s,trip,v.mark);return true;
}
// These are the visitor's props. Their owner is this session, not the
// resident's remote inventory. No compose, send or domestic-state RPC here.
const handStops={phone:"Nightstand",table:"CoffeeTable",desk:"CoffeeDesk"};
export function handAction(s,key){
 const pad=/^sofa:(lap|back):0:([01])$/.exec(key);
 if(!pad&&!Object.hasOwn(handStops,key))return false;
 // Shared food and shelves require a new household receipt. Personal props
 // already in the room can finish even between identical owner snapshots.
 const old=s.itemTrip;
 if(old?.hand===key && key==="phone"){
   delete old.afterPlace;
   if(old.claim.phase==="use")return stepItem(old.claim,"place",s.now,true);
   if(old.claim.phase!=="place")endItem(s,"已停下");
   return true;
 }
 if(pad&&s.sofa?.pads[+pad[2]]?.who===1)return refuse(s,"这只抱枕正在使用");
 // One replaceable hand-off, never a pending household write. During
 // approach we can simply reroute; once grasped, park the old prop first.
 if(old?.hand && old.hand!==key && !busy(s,true)){
   const phase=old.claim.phase;
   if(phase==="approach")endItem(s);
   else if(["grasp","use","place"].includes(phase)){
     old.afterPlace=key;
     if(phase==="use")stepItem(old.claim,"place",s.now,true);
     return true;
   }
 }
 const mark=pad?"sofa":handStops[key],verb=pad?"pad":key==="phone"?"phone":"coffee";
 const item=pad?"cushion:"+pad[2]:verb==="phone"?"phone:visitor":"coffee:"+key;
 return open(s,{item,origin:mark,verb,version:s.visitorUses?.[item]??0,
   ...(verb==="phone"?{personal:true,owner:"visitor"}:{})},
   {mark,hand:key,pad:pad?+pad[2]:null},()=>{});
}
function finishHand(s,v){
 const c=v.claim;
 if(c.verb==="pad"){
   sofaIntent(s,v.hand,()=>{});
   const p=s.sofa?.pads[v.pad];
   if(p?.who!==0||p.at!==v.hand.split(":")[1])return endItem(s,s.sofa?.note||"抱枕正在使用");
 }
 if(!stepItem(c,"commit",s.now,true)||
    !itemReceipt(s.itemLedger,{id:c.id,unit:c.pending,version:c.version+1},s.now))
   return endItem(s,"已停下");
 (s.visitorUses??={})[c.item]=c.version;
 endItem(s);
 if(v.afterPlace)handAction(s,v.afterPlace);
}
export function moveItem(s,id,source,dest,send){
 const l=s.library,h=s.house;
 if(!l||!Number.isInteger(id)||!l.spines?.[id]||l.loans?.includes(id)||h.held===id||
    locationOf(l,id)!==source||source===dest||!bookMark(dest,id)||stack(l,id).at(-1)!==id)
   return refuse(s,"先确认这本书的位置和上面的物品");
 return open(s,{item:"volume:"+id,origin:source,destination:dest,version:h.layout,verb:"move"},
   {book:id,mark:bookMark(source,id),target:bookMark(dest,id)},send);
}
export function startUse(s,packet,send){
 const {skill:k,serial,revision}=packet,h=s.house,w=h?.dwelling;
 if(!Object.hasOwn(steps,k)||!w||!h.objectsGranted||w.rev!==serial||h.revision!==revision||
    !w.visitor?.includes(k))return refuse(s,"物件状态已变化");
 const side=k==="meal"||k==="clear"?diningSide(s):undefined;
 const marks={meal:"sofa",drink:"sofa",brew:"TeaBench",cook:"MealBench",refill:"TeaBench"};
 const slots=k==="clear"?[0,1].filter(i=>w.plates?.[i]===2||w.plates?.every(v=>v===1)):[];
 if(slots[1]===packet.slot)slots.reverse();
 if(k==="clear"&&!slots.length)return refuse(s,"现在没有可收的碗");
 const transfer=teaTransfer(h,k);
 const useBites=k==="meal"&&Number.isInteger(w.bites);
 const key={meal:"dish:0",drink:"tea:0",refill:"tea:1",brew:"kettle",cook:"stove",clear:"dishes"}[k];
 return open(s,{item:key,origin:transfer?.from??(k==="meal"||k==="drink"?"tray":"room"),verb:k,version:serial,
      owner:k==="meal"||k==="drink"?"visitor":undefined,personal:takeSeat.has(k),resources:k==="brew"?["tea:0"]:slots.map(i=>"dish:"+i),
      units:useBites?4:1,completed:useBites?w.bites:0},
    {mark:transfer?.from??(k==="clear"?dishMark(side,slots[0]):marks[k]),diningSide:side,transfer,slots,picked:[],useBites,first:useBites?w.bites:0},send);
}
function at(s,v){
 const r=s.places.roles[0];
 if(r.phase!=="idle"||s.places.active===0)return false;
 if(v.claim.verb==="meal")return atTray(s.p,r,v.diningSide);
 if(v.mark==="sofa")return r.seat==="sofa"&&r.down>.93;
 const [x,z]=walks[v.mark].p[0];
 return !r.seat&&Math.hypot(x-s.p.x,z-s.p.z)<.065;
}
function valid(s,v){
 const c=v.claim,h=s.house,w=h.dwelling;
 if(v.hand)return (s.visitorUses?.[c.item]??0)===c.version;
 if(v.revision!==h.revision)return false;
 if(v.book!=null)return h.layout===c.version&&h.held!==v.book&&
   !s.library.loans?.includes(v.book)&&locationOf(s.library,v.book)===c.origin;
 return h.objectsGranted&&w?.rev===c.version&&w.visitor?.includes(c.verb)&&
   (!v.useBites||w.bites===c.completed);
}
function commit(s,v){
 const c=v.claim,send=ports.get(s);
 if(!send||!at(s,v)||!valid(s,v)||!stepItem(c,"commit",s.now,true))return endItem(s,"物品变了，已停下");
 const ref={id:c.id,unit:c.pending,version:c.version+1};
 const request=v.book!=null?{id:v.book,source:c.origin,dest:c.destination}:
    {skill:c.verb,serial:c.version,revision:v.revision,...(v.useBites?{bite:c.pending}:{})};
 let finished=false;
 const done=reply=>{
   if(finished||s.itemTrip!==v)return;
   finished=true;
   if(!reply?.ok||(v.book!=null?reply.layout:reply.serial)!==ref.version||
       !itemReceipt(s.itemLedger,ref,s.now))return endItem(s,reply?.reason==="stale"?"物件已变化，已停下":"没有确认成功，等房间同步");
   v.awaitFeed=true;v.sentAt=s.now;
   if(c.phase==="settle"&&v.book==null)confirmedVisit(s,c.verb);
 };
 try{send(request,done)?.catch?.(()=>done(null))}catch{done(null)}
}
function face(s,v,dt){
 if(v.mark==="sofa")return;
 const goal=v.mark==="Nightstand"?Math.PI:v.mark==="CoffeeDesk"?0:v.mark==="CoffeeTable"?Math.PI/2:
   v.mark==="SofaBook"||v.mark.startsWith("Dish")&&v.mark!=="DishSink"?Math.PI/2:
   /^(BookNight|TeaBench|DishSink|MealBench)$/.test(v.mark)?Math.PI:-Math.PI/2;
 s.p.yaw=turn(s.p.yaw,goal,1-Math.exp(-9*dt));
}
export function tickItems(s,inp,dt){
 const v=s.itemTrip;if(!v)return;
 const c=v.claim,k=c.verb,t=s.now-c.since;
 if(inp.x||inp.z||!ports.has(s)||s.now-v.started>110||s.p.lift||busy(s,!!v.hand))
   return endItem(s,c.phase==="commit"?"已停下，等待物件确认":"已停下");
 if(c.phase==="commit"){
   if(t>17)endItem(s,"等待同步，不重复执行");
   return;
 }
 if(v.awaitFeed){
   const seen=v.book!=null?s.house.layout:s.house.dwelling?.rev;
   if(seen<c.version){
     c.since=s.now;
     if(s.now-v.sentAt>15)endItem(s,"回执已到，等待房间同步");
     return;
   }
   v.awaitFeed=false;c.since=s.now;return;
 }
 if(c.phase==="settle"){
   if(t>(k==="meal"?1.6:k==="drink"?1.06:.32))endItem(s);
   return;
 }
 if(!valid(s,v))return endItem(s,"物件状态变了，已停下");
 const contact=at(s,v);
 if(c.phase==="approach"||c.phase==="carry"){
   if(!contact){
     if(t>32||s.places.blocked>s.now)endItem(s,"这里暂时走不过去");
     return;
   }
   v.arrived??=s.now;face(s,v,dt);
   if(s.now-v.arrived<.42)return;
   if(v.transfer){
     if(c.phase==="approach")stepItem(c,"grasp",s.now,true);
     else {
       stepItem(c,"use",s.now,true);
       setDownCup(s,0,k==="drink"?"rest":"bench");
     }
     return;
   }
   if(k==="pad"){stepItem(c,"use",s.now,true);return finishHand(s,v)}
   if(v.hand){stepItem(c,"grasp",s.now,true);return}
   if(c.phase==="carry")stepItem(c,k==="clear"&&v.mark!=="DishSink"?"grasp":"place",s.now,true);
   else stepItem(c,k==="move"||k==="clear"||takeSeat.has(k)?"grasp":"use",s.now,true);
   return;
 }
 if(!contact)return endItem(s,"离开操作位置，已停下");
 face(s,v,dt);
 if(v.hand){
   if(c.phase==="grasp"&&t>=1.16){
     stepItem(c,"use",s.now,true);
     if(v.afterPlace)stepItem(c,"place",s.now,true);
     else if(k==="phone")feedback(s,"再点手机可以放回床头");
   }else if(c.phase==="use"&&t>=(k==="phone"?45:2.24))stepItem(c,"place",s.now,true);
   else if(c.phase==="place"&&t>=1.16)finishHand(s,v);
   return;
 }
 if(v.transfer&&c.phase==="grasp"){
   if(t>=1.64){stepItem(c,"carry",s.now,true);route(s,v,v.transfer.to)}
   return;
 }
 if(c.phase==="grasp"&&t>=(takeSeat.has(k)?.85:1.42)){
   if(k==="clear"){
     v.picked.push(v.slots[v.picked.length]);
     if(v.picked.length<v.slots.length){
       stepItem(c,"carry",s.now,true);
       route(s,v,dishMark(v.diningSide,v.slots[v.picked.length]));return;
     }
   }
   if(takeSeat.has(k))stepItem(c,"use",s.now,true);
   else {stepItem(c,"carry",s.now,true);route(s,v,v.target??"DishSink")}
 }else if(c.phase==="place"){
   if(t>(k==="clear"?sinkDuration(v.slots.length):1.36))commit(s,v);
 }else if(c.phase==="use"&&t>=steps[k]+(v.transfer&&k==="brew"?1.64:0))commit(s,v);
}