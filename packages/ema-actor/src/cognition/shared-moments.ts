/** Invitations have one owner and one pinned route. Only the originating
 * turn can update them; a recalled invitation never grants access. */
import {createHash, randomBytes} from "node:crypto";
import {closeSync, openSync, readFileSync, realpathSync, renameSync,
        unlinkSync, writeFileSync, fsyncSync, lstatSync} from "node:fs";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
import {withSnapshot} from "./history-window.js";
import type {ActorBinding} from "./actor-turn.js";

import {contactInputs, sharedAccess, type ContactInput, type ContactAccess, type SharedRoute} from "../contact.js";
export {sharedRoute, type SharedRoute} from "../contact.js";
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
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const oneOf=<T extends string>(a:readonly T[],v:unknown):v is T=>typeof v==="string"&&a.some(k=>k===v);
const H=3600000,D=24*H;
function load(file:string):unknown{
 return withSnapshot(file,true,(fd,size)=>size<=32768?JSON.parse(readFileSync(fd,"utf8")):null)??null;
}
function access(b:ActorBinding,now:number,route:SharedRoute|null=null,turn?:Turn){
 try{
  if(!stamp(now)||realpathSync(b.privateDir)!==b.privateDir)return;
  const st=lstatSync(b.privateDir);
  if(!st.isDirectory()||process.getuid&&(st.uid!==process.getuid()||(st.mode&63)))return;
  const bound=(v:unknown)=>obj(v)&&v.v===1&&v.actor===b.persona&&v.key===b.key&&v.project===b.project&&v.space===b.space&&v.source===b.source;
  if(!bound(load(join(b.privateDir,"grant.json"))))return;
  const permit=sharedAccess(b,route,now,turn?.contact);
  if(!permit || (turn && !contactInputs(route,permit,turn.inputs)))return;
  const {offset,activities}=permit;
  if(typeof offset!=="number"||!Number.isInteger(offset)||Math.abs(offset)>840||
     !Array.isArray(activities)||!activities.length||activities.length>48||!activities.every(isConcept))return;
  const g={route:permit.route,since:permit.since,offset,activities};
  const scope=hash([b.key,b.project,b.space,b.source,g.route,g.since,g.activities,g.offset]);
  const file=join(b.privateDir,"shared-moments.json");
  const raw=lstatSync(file,{throwIfNoEntry:false})?load(file) as Index|null:undefined;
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
  return {g,db,file,version:hash(raw??null)};
 }catch{return;}
}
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
export function sharedRecall(b:ActorBinding,now:number):SharedRecall[]{
 const a=access(b,now);
 return a?recall(a.db,a.g,now).map(x=>x.row):[];
}
const terminal=(s:State)=>["withdrawn","declined","different"].includes(s);
type Turn={at:number;inputs:readonly ContactInput[];visible?:readonly SharedRecall[];contact?:ContactAccess};
type Change=(posted:boolean,at:number)=>boolean;
/** A turn can record one change, never send an invitation or answer for the other person. */
function open(b:ActorBinding,route:SharedRoute|null,t:Turn) {
 if(!route&&!t.inputs.length)return;
 const a=access(b,t.at,route,t);
 if(!a)return;
 const {g,db,file,version}=a;
 const selected=recall(db,g,t.at).filter(({m,row})=>
   row.period!=="past"&&!terminal(row.state)&&(route?m.from===route.world&&!m.privateChange:
     !t.visible||t.visible.some(v=>isDeepStrictEqual(v,row))));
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
  // The exclusive file is the replacement. Publishing it also releases the lock.
  const lock=file+".lock";
  let fd:number|undefined, published=false;
  try{
   fd=openSync(lock,"wx",0o600);
   const current=access(b,at,route);
   if(!current||current.version!==version||current.db.scope!==db.scope||
      db.moments.some(m=>m.history.some(e=>e.proof===inputKey))||!pending(posted===true,at))return false;
   db.moments=db.moments.sort((x,y)=>x.history.at(-1)!.at-y.history.at(-1)!.at).slice(-12);
   writeFileSync(fd,JSON.stringify(db));
   fsyncSync(fd);
   renameSync(lock,file);
   published=true;
   return true;
  }catch{return false;}
  finally{
   if(fd!==undefined)closeSync(fd);
   if(fd!==undefined&&!published)try{unlinkSync(lock);}catch{}
  }
 }
 return {rows,invitation,finish};
}
export function sharedWorldTurn(b:ActorBinding,route:SharedRoute,t:Turn){return route ? open(b,route,t) : undefined;}
export function sharedPrivateTurn(b:ActorBinding,t:Turn){return open(b,null,t);}

type Window=NonNullable<ReturnType<typeof open>>;

export function sharedHint(window:Window|undefined,source:"private"|"world",canAnswer=true){
 if(!window)return "";
 const prior=window.rows.length>0;
 const world=source==="world";
 return "\n"+(world?"只记录实际发出或撤回的邀请。":"")+
   (world&&prior?"此前的邀请（非新消息）："+JSON.stringify(window.rows)+"。":"")+
   (prior&&canAnswer?"只按对方本次回应更新。":"")+"邀请不是提醒。转述、假设、含糊应声或沉默都不算答应。";
}
