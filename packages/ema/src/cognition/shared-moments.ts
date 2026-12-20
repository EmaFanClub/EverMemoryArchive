/**
 * Shared experience is a projection of a conversation, not an inbox, run list
 * or account merger. World adapters authenticate their participants & receipts.
 * The same speaker may be familiar without inheriting any other World's rights.
 * Times are milliseconds. No timer, dispatcher, model, transport or side effects
 * from recall. The optional write happens on the originating turn only.
 */
import {createHash, randomBytes} from "node:crypto";
import {closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, renameSync,
        unlinkSync, writeFileSync, fsyncSync, lstatSync} from "node:fs";
import {join} from "node:path";
import type {ActorBinding} from "./actor-turn.js";

export type SharedRoute={world:string;channel:string;account:string;people:readonly string[]};
type Input={id:string;at:number;sender:string;content:string};
type Access={v:1;actor:string;key:string;space:string;source:string;project:string;
  route:string;since:number;offset:number;activities:string[]};
const times=["soon","today","tonight","tomorrow","tomorrowNight","later"] as const;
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
export function sharedRoute(p:SharedRoute){
 if(!isConcept(p.world)||!p.channel||!p.account||!p.people.length||p.people.some(x=>!x))return "";
 return hash([p.world,p.channel,p.account,[...p.people].sort()]);
}
function load(file:string):unknown{
 let fd:number|undefined;
 try{
   fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   const s=fstatSync(fd);
   if(!s.isFile()||s.nlink!==1||s.size>32768||process.getuid&&(s.uid!==process.getuid()||(s.mode&63)))return null;
   return JSON.parse(readFileSync(fd,"utf8"));
 }catch(e){return (e as NodeJS.ErrnoException).code==="ENOENT"?undefined:null;}
 finally{if(fd!==undefined)closeSync(fd);}
}
function access(b:ActorBinding,now:number){
 try{
  if(!stamp(now)||realpathSync(b.privateDir)!==b.privateDir)return;
  const st=lstatSync(b.privateDir);
  if(!st.isDirectory()||process.getuid&&(st.uid!==process.getuid()||(st.mode&63)))return;
  const bound=(v:unknown)=>obj(v)&&v.v===1&&v.actor===b.persona&&v.key===b.key&&v.project===b.project&&v.space===b.space&&v.source===b.source;
  if(!bound(load(join(b.privateDir,"grant.json"))))return;
  const g=load(join(b.privateDir,"shared-access.json")) as Access;
  if(!bound(g)||!digest(g.route)||!stamp(g.since)||now<g.since||!Number.isInteger(g.offset)||Math.abs(g.offset)>840||
     !Array.isArray(g.activities)||!g.activities.length||g.activities.length>48||!g.activities.every(isConcept))return;
  const scope=hash([b.key,b.project,b.space,b.source,g.route,g.since,g.activities,g.offset]);
  const file=join(b.privateDir,"shared-moments.json");
  const raw=load(file) as Index|undefined;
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
export function sharedRecall(b:ActorBinding,now:number):SharedRecall[]{
 const a=access(b,now);
 if(!a)return [];
 const weight=(x:SharedRecall)=>x.period==="past"?0:x.state==="accepted"&&x.period==="during"?3:x.state==="accepted"?2:1;
 return a.db.moments.map(m=>view(m,a.g,now)).filter(x=>x.state!=="different")
   .sort((x,y)=>weight(y)-weight(x)||x.ageMinutes-y.ageMinutes||y.ref-x.ref).slice(0,3);
}
function save(file:string,db:Index){
 const f=file+"."+randomBytes(12).toString("hex");
 let fd:number|undefined;
 try{
  fd=openSync(f,"wx",0o600);
  writeFileSync(fd,JSON.stringify(db));fsyncSync(fd);closeSync(fd);fd=undefined;
  renameSync(f,file);
 }finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(f);}catch{}}
}
const transitions={accept:"accepted",pass:"declined",later:"deferred",unclear:"unclear",withdraw:"withdrawn",different:"different"} as const;
const terminal=(s:State)=>["withdrawn","declined","different"].includes(s);
type Turn={at:number;inputs:readonly Input[]};
/** No arbitrary activity strings, dates, messages, or person identifiers in the model's patch.
 * Subsequent turns must refer to the same *previously acknowledged* offer. */
function open(b:ActorBinding,route:SharedRoute|undefined,t:Turn) {
 const a=access(b,t.at);
 if(!a||t.inputs.length>10)return;
 const {g,db}=a;
 if(route&&sharedRoute(route)!==g.route)return;
 if(!route&&!t.inputs.length)return;
 if(t.inputs.some(x=>!stamp(x.at)||x.at<g.since||x.at>t.at+1000||t.at-x.at>15*60000||
    typeof x.id!=="string"||!x.id||!x.content?.trim()||!(route?route.people.includes(x.sender):x.sender==="player")))return;
 const rows=sharedRecall(b,t.at).filter(x=>x.period!=="past"&&!terminal(x.state)&&(!route||x.from===route.world&&!db.moments.find(m=>m.id===x.ref)?.privateChange));
 if(!route&&!rows.length)return;
 const nonce=randomBytes(6).toString("hex");
 const inputKey=t.inputs.length?hash([!!route,g.route,t.inputs.map(i=>i.id)]):hash(nonce);
 const ids=rows.map(k=>k.ref);
 let consumed=false;
 function commit(raw:unknown,posted:boolean,at:number){
  if(consumed||!obj(raw)||!stamp(at)||at<t.at||at-t.at>5*60000)return false;
  consumed=true;
  // Synchronous read/replace guarded across service and plugin processes.
  const lock=a!.file+".lock";
  let fd:number|undefined;
  try{
   fd=openSync(lock,"wx",0o600);
   const current=access(b,at);
   if(!current||current.version!==a!.version||current.db.scope!==db.scope||
      db.moments.some(m=>m.history.some(e=>e.proof===inputKey)))return false;
   if(raw.move==="offer"){
    if(!route||posted!==true||Object.keys(raw).length!==3||!isConcept(raw.activity)||!g.activities.includes(raw.activity)||!oneOf(times,raw.when))return false;
    db.moments.push({id:++db.seq,from:route.world,activity:raw.activity,when:raw.when,
      history:[{at,proof:inputKey,state:"offered"}]});
   }else{
    if(Object.keys(raw).length!==2||!stamp(raw.ref)||!ids.includes(raw.ref)||!oneOf(Object.keys(transitions),raw.move))return false;
    const m=db.moments.find(m=>m.id===raw.ref);
    if(!m||at>=windowOf(m,g.offset)[1])return false;
    const prior=m.history.at(-1)!;
    const next=transitions[raw.move as keyof typeof transitions];
    if(prior.state===next||terminal(prior.state)||raw.move==="different"&&route)return false;
    if(raw.move==="withdraw"){
     if(!posted)return false;
    }else if(!t.inputs.length||t.inputs.some(i=>i.at<=prior.at))return false;
    if(m.history.length===6)m.history.splice(1,1);
    if(!route)m.privateChange=true;
    m.history.push({at,proof:inputKey,state:next});
   }
   db.moments=db.moments.sort((x,y)=>x.history.at(-1)!.at-y.history.at(-1)!.at).slice(-12);
   save(a!.file,db);
   return true;
  }catch{return false;}
  finally{if(fd!==undefined){closeSync(fd);try{unlinkSync(lock);}catch{}}}
 }
 return {rows,activities:g.activities,nonce,commit};
}
export function sharedWorldTurn(b:ActorBinding,route:SharedRoute,t:Turn){return open(b,route,t);}
export function sharedPrivateTurn(b:ActorBinding,t:Turn){return open(b,undefined,t);}

type Window=NonNullable<ReturnType<typeof open>>;
/** No re-prompt, follow-up tool, schedule or second inference. Tags are private
 * model output; world message.post and Studio bubbles never receive them. */
export function sharedHint(window:Window|undefined,source:"private"|"world",canAnswer=true){
 if(!window)return "";
 const options:string[]=[];
 if(source==="world")options.push('仅当你本轮真的发出了邀请，可记 {"move":"offer","activity":"活动代号","when":"soon|today|tonight|tomorrow|tomorrowNight|later 选一"} 。活动代号：'+window.activities.join(",")+"。");
 if(window.rows.length){
   options.push("同伴间此前的邀请（非新消息）"+JSON.stringify(window.rows)+"。");
   if(canAnswer)options.push('只在本次对方明确回应其中一项时，可记 {"move":"accept","ref":对应编号}；拒绝用 pass，改天用 later，明确说还没决定用 unclear。若你确已对对方撤回，才用 withdraw。'+(source==="private"?"对方澄清不是自己用 different。":""));
 }
 if(!options.length)return "";
 return "\n只要自然交流。没有变化就略过。普通的一起做事不是设提醒，不要为此安排定时任务。"+
    options.join("")+"只认本轮实际发生的事，不拿图片、转述、假设、模糊应声或沉默当答应；不能确定相关就不写。"+
    "如记下，仅在给系统的最终结果末尾单独追加 <Shared:"+window.nonce+">{单个JSON对象}</Shared>，不得放进消息、工具命令或朗读。";
}
export function readSharedMark(raw:string,window:Window|undefined){
 let mark:unknown;
 const clean=!raw.includes("<Shared:")?raw:raw.replace(/<Shared:[^>\n]*>[\s\S]*?(?:<\/Shared>|$)/gi,"").trimEnd();
 if(window){
   const found=raw.match(/<Shared:([a-f0-9]{12})>\s*(\{[^\n<>]{1,180}\})\s*<\/Shared>\s*$/u);
   if(found&&found[1]===window.nonce&&raw.indexOf("<Shared:")===found.index){
     try{mark=JSON.parse(found[2]!);}catch{}
   }
 }
 return {text:clean,mark};
}
