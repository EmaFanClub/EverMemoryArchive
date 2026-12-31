/** Invitations have one owner and one pinned route. Only the originating
 * turn can update them; a recalled invitation never grants access. */
import {createHash, randomBytes} from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export type SharedRoute = {world:string; channel:string; account:string; people:readonly string[]};
export function sharedRoute(p: SharedRoute) {
  if (!p || !isConcept(p.world) ||
      !Array.isArray(p.people) || !p.people.length ||
      [p.channel,p.account,...p.people].some(id => typeof id !== "string" || !id.trim())) return "";
  return hash([p.world,p.channel,p.account,[...p.people].sort()]);
}

export type ContactInput = {id:string; at:number; sender:string; content:string};
export function contactInputs(route:SharedRoute|null, grant:{at:number; since:number}, inputs:readonly ContactInput[]) {
  return inputs.length <= 10 && inputs.every(m =>
    Number.isSafeInteger(m.at) && m.at >= grant.since && m.at <= grant.at + 1000 && grant.at - m.at <= 15*60000 &&
    typeof m.id === "string" && m.id && m.content?.trim() &&
    (route ? route.people.includes(m.sender) : m.sender === "player"));
}

type Access={route:string;since:number;offset:number;activities:string[]};
const timeLabel={soon:"一会儿",today:"今天",tonight:"今晚",tomorrow:"明天",tomorrowNight:"明晚",later:"改天"};
const answerLabel={accepted:"明确答应",declined:"明确拒绝",deferred:"改天再说",unclear:"回应未明",different:"并非本人"};
const times=Object.keys(timeLabel) as (keyof typeof timeLabel)[];
const answers=Object.keys(answerLabel) as (keyof typeof answerLabel)[];
const states=["offered","accepted","unclear","deferred","declined","withdrawn","different"] as const;
type When=typeof times[number];
type State=typeof states[number];
type Evidence={at:number;proof:string;state:State};
type Moment={privateChange?:true;id:number;from:string;activity:string;when:When;history:Evidence[]};
type Index={scope:string;seq:number;moments:Moment[]};
export type SharedRecall={ref:number;from:string;activity:string;when:When;
  period:"before"|"during"|"past";state:State;before?:State;ageMinutes:number};
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const isConcept=(s:unknown):s is string=>typeof s==="string"&&/^[a-zA-Z][a-zA-Z0-9._-]{0,39}$/.test(s);
const stamp=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
const digest=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const oneOf=<T extends string>(a:readonly T[],v:unknown):v is T=>typeof v==="string"&&a.some(k=>k===v);
const H=3600000,D=24*H;
function windowOf(m:Moment,offset:number){
 const at=m.history[0]!.at, delta=offset*60000, day=Math.floor((at+delta)/D)*D-delta;
 switch(m.when){
  case "soon":return [at,at+3*H] as const;
  case "today":return [at,day+D] as const;
  case "tonight":return [Math.max(at,day+18*H),day+D+2*H] as const;
  case "tomorrow":return [day+D,day+D*2] as const;
  case "tomorrowNight":return [day+D+18*H,day+D*2+2*H] as const;
  default:return [at,at+3*D] as const;
 }
}
function view(m:Moment,g:Access,now:number):SharedRecall{
 const last=m.history.at(-1)!,prev=m.history.at(-2);
 const [start,end]=windowOf(m,g.offset);
 return {ref:m.id,from:m.from,activity:m.activity,when:m.when,
   period:now<start?"before":now<end?"during":"past",state:last.state,
   ...(prev?{before:prev.state}:{}),ageMinutes:Math.max(0,Math.floor((now-last.at)/60000))};
}
function recall(db:Index,g:Access,now:number){
 const weight=(x:SharedRecall)=>x.period==="past"?0:x.state==="accepted"&&x.period==="during"?3:x.state==="accepted"?2:1;
 return db.moments.map(m=>({m,row:view(m,g,now)})).filter(x=>x.row.state!=="different")
   .sort(({row:x},{row:y})=>weight(y)-weight(x)||x.ageMinutes-y.ageMinutes||y.ref-x.ref).slice(0,3);
}
const terminal=(s:State)=>["withdrawn","declined","different"].includes(s);
export type ContactTurn={at:number;inputs:readonly ContactInput[];visible?:readonly SharedRecall[]};
type Publish=(next:Index,at:number)=>boolean;
type Change=(posted:boolean,at:number)=>boolean;

/** Interpret a single authorized snapshot. Only the owner can publish its successor. */
export function invitations(saved: unknown, scope: string,
  permit: {route:string;since:number;offset:unknown;activities:unknown}, now:number,
  publish:Publish) {
 const {offset,activities}=permit;
 if(typeof offset!=="number"||!Number.isInteger(offset)||Math.abs(offset)>840||
    !Array.isArray(activities)||!activities.length||activities.length>48||!activities.every(isConcept))return;
 const g={route:permit.route,since:permit.since,offset,activities};
 const raw=saved as Index|undefined|null;
 const db:Index={scope,seq:0,moments:[]};
 if(raw===null)return;
 if(raw!==undefined&&raw.scope===scope){
  if(!(raw.seq===0||stamp(raw.seq))||raw.seq>=2**48||!Array.isArray(raw.moments)||raw.moments.length>12)return;
  db.seq=raw.seq;
  for(const m of raw.moments){
   if(!stamp(m.id)||m.id>raw.seq||!isConcept(m.from)||!g.activities.includes(m.activity)||!oneOf(times,m.when)||
      !Array.isArray(m.history)||!m.history.length||m.history.length>6||m.history[0]?.state!=="offered")return;
   let at=g.since;
   const history:Evidence[]=[];
   for(const e of m.history){
    if(!stamp(e.at)||e.at<at||e.at>now+1000||!digest(e.proof)||!oneOf(states,e.state))return;
    at=e.at;history.push({at,proof:e.proof,state:e.state});
   }
   if(now-at<7*D)db.moments.push({...(m.privateChange===true?{privateChange:true as const}:{}),id:m.id,activity:m.activity,when:m.when,from:m.from,history});
  }
 }
 const recent=recall(db,g,now);
 return {rows:recent.map(x=>x.row),open:(route:SharedRoute|null,t:ContactTurn)=>open(db,g,recent,route,t,publish)};
}

/** A turn can record one change, never send an invitation or answer for the other person. */
function open(db:Index,g:Access,recent:ReturnType<typeof recall>,route:SharedRoute|null,t:ContactTurn,
  publish:Publish) {
 if(!route&&!t.inputs.length)return;
 const selected=recent.filter(({m,row})=>
   row.period!=="past"&&!terminal(row.state)&&(route?m.from===route.world&&!m.privateChange:
     t.visible?.some(v=>isDeepStrictEqual(v,row))));
 if(!route&&!selected.length)return;
 const inputKey=t.inputs.length?hash([!!route,g.route,t.inputs.map(i=>i.id)]):randomBytes(32).toString("hex");
 let pending:Change|undefined, closed=false;
 const rows=selected.map(x=>x.row);
 const canAnswer=(m:Moment)=>t.inputs.length>0&&t.inputs.every(i=>i.at>m.history.at(-1)!.at);
 function invitation(action:string|undefined,args:Record<string,unknown>,check:()=>void){
  if(closed||pending)return;
  check();
  const count=Object.keys(args).length;
  if(action===undefined&&!count){
   const refs=selected.filter(({m})=>canAnswer(m)).map(({m})=>m.id);
   const {different,...publicStates}=answerLabel;
   return {stage:"completed",invitations:rows,actions:{
    ...(route&&{offer:{activity:[...new Set(g.activities)],when:{...timeLabel}}}),
    ...(rows.length&&{withdraw:{ref:rows.map(row=>row.ref)}}),
    ...(refs.length&&{answer:{ref:refs,state:route?publicStates:{...answerLabel}}}),
   }};
  }
  const {activity,when,ref,state}=args;
  if(action==="offer"){
   if(!route||count!==2||!isConcept(activity)||!g.activities.includes(activity)||!oneOf(times,when))return;
   pending=(posted,at)=>{
    if(!posted)return false;
    db.moments.push({id:++db.seq,from:route.world,activity,when,history:[{at,proof:inputKey,state:"offered"}]});
    return true;
   };
  }else{
   const m=selected.find(x=>x.m.id===ref)?.m;
   if(!m)return;
   let next:State;
   if(action==="withdraw"&&count===1)next="withdrawn";
   else if(action==="answer"&&count===2&&canAnswer(m)&&oneOf(answers,state)&&
           state!==m.history.at(-1)!.state&&(!route||state!=="different"))next=state;
   else return;
   pending=(posted,at)=>{
    if(next==="withdrawn"&&!posted||at>=windowOf(m,g.offset)[1])return false;
    if(m.history.length===6)m.history.splice(1,1);
    if(!route)m.privateChange=true;
    m.history.push({at,proof:inputKey,state:next});
    return true;
   };
  }
  return {stage:"queued"};
 }
 function finish(posted:boolean,at:number){
  if(closed)return false;
  closed=true;
  if(!pending||!stamp(at)||at<t.at||at-t.at>5*60000)return false;
  if(db.moments.some(m=>m.history.some(e=>e.proof===inputKey))||!pending(posted===true,at))return false;
  db.moments=db.moments.sort((x,y)=>x.history.at(-1)!.at-y.history.at(-1)!.at).slice(-12);
  return publish(db,at);
 }
 const hint="\n"+(route?"只记录实际发出或撤回的邀请。":"")+
   (route&&rows.length?"此前的邀请（非新消息）："+JSON.stringify(rows)+"。":"")+
   (rows.length&&t.inputs.length?"只按对方本次回应更新。":"")+"邀请不是提醒。转述、假设、含糊应声或沉默都不算答应。";
 return {rows,hint,invitation,finish};
}
