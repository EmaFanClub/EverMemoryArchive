import {planEvidence} from "../../../../packages/ema/src/action-plan.ts";
import { courseEvidence, reviewTrajectory } from "../../../../packages/ema/src/cognition/trajectory-review.ts";
import { residentIdentity, residentNode } from "./identity.mjs";
import {hd0Local,hd0Labels,hd0Catalog,hd0JournalActions as actions,hd0Durations} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {pulseObjects,readExecution} from "../../../../packages/ema/src/worlds/hd0-view.ts";
import {spawn} from 'node:child_process';
import {residentCommand} from './resident.mjs';
import {placeLabel} from '../scene/resident-state.mjs';

// The on-disk journal is already a projection. Rebuild it at the bridge as
// well: newly added fields in a future release must never flow into the UI.
function check(ok){if(!ok)throw Error('unexpected trajectory data');}
const nat=(x,max=Number.MAX_SAFE_INTEGER)=>{
  check(Number.isSafeInteger(x)&&x>=0&&x<=max);return x;
};
const nullable=read=>x=>x===null?null:read(x);
const code=s=>x=>{check(s.includes(x));return x;};
const list=(read,max)=>xs=>{check(Array.isArray(xs)&&xs.length<=max);return xs.map(x=>read(x));};
const bit=code([true,false]);
const book=n=>nat(n,10),hand=nullable(book);
const place=code(Object.keys(placeLabel));
const zone=code(['shelf','night','table','tray','sofa']);
const act=code(actions), actionIds=new Set(actions);
const num=nullable(nat),epoch=x=>nat(x,4102444800),time=nullable(epoch);
const fault=nullable(code(['setup','stream','format','auth','quota','rate','upstream','request','timeout',
  'connection','usage','action','transport']));
const where=x=>({at:place(x.at),hand:hand(x.hand),revision:nat(x.revision),page:num(x.page),
  activity:code(['reading','resting','browsing'])(x.activity)});
const near=x=>({book:book(x.book),zone:zone(x.zone),take:bit(x.take)});
const change=x=>({book:hand(x.book),zone:zone(x.zone),
  kind:code(['added','missing','shifted','reordered','familiar'])(x.kind)});
const sense=x=>({
  ...(x.catalog!=null?{catalog:nat(x.catalog,0xffffffff)}:{}),
  ...(x.contact!=null?{contact:code(['beside','near','voice','arrival','room'])(x.contact)}:{}),at:place(x.at),hand:hand(x.hand),near:list(near,11)(x.near),
  ...(x.ambient?.length?{ambient:list(v=>({object:code(pulseObjects)(v.object),count:nat(v.count,15),...(v.via?.length?{via:list(code(['delivery','concern','experience']),3)(v.via)}:{})}),4)(x.ambient)}:{}),
  changes:list(change,28)(x.changes),actions:list(act,64)(x.actions),
  ...(x.skills?.length?{skills:list(code([...hd0Local.map(d=>d.id),"pat","kiss","hug"]),25)(x.skills)}:{}),
  items:nat(x.items),lines:nat(x.lines),previous:bit(x.previous),page:num(x.page),row:num(x.row)});
const recall=x=>({kind:code(['wish','reading','desk'])(x.kind),book:hand(x.book),at:nullable(place)(x.at),
  page:num(x.page),row:num(x.row),
  follow:nullable(code(['changed','released','resumed','not_resumed','no_link']))(x.follow)});
const plan=x=>({
  ...(x.skill!=null?{skill:code(hd0Local.map(d=>d.id))(x.skill)}:{}),
  ...(x.touch!=null?{touch:code(['hug','pat','kiss'])(x.touch)}:{}),
  ...(x.wantsSpeech===true?{wantsSpeech:true}:{}),
  ...(x.focus!=null?{focus:code(['glance','listen','stay'])(x.focus)}:{}),action:nullable(act)(x.action),to:nullable(place)(x.to),book:hand(x.book),
  item:nullable(i=>nat(i,4))(x.item),seconds:nullable(s=>nat(s,43200))(x.seconds??null),untilEnd:bit(x.untilEnd)});
const review=x=>({
  events:list(e=>({source:code(['hd0','life','home','room'])(e.source),action:code(Object.keys(hd0Labels))(e.action),
    status:code(['applied','page_end','last_line','completed','failed','cancelled','rejected','unconfirmed'])(e.status),
    at:epoch(e.at),turn:num(e.turn),used:bit(e.used)}),4)(x.events),
  feeling:bit(x.feeling),wish:bit(x.wish),prior:num(x.prior),
  effect:nullable(code(['offered','echo','release']))(x.effect),wishes:list(n=>nat(n),3)(x.wishes)
});
const sources=list(code(['weather','person','object','memory']),4);
const weave=x=>({change:code(['created','forgotten','kept','none','ignored'])(x.change),
  id:nullable(n=>nat(n))(x.id),kinds:sources(x.kinds),
  recalled:list(v=>({id:nat(v.id),depth:code([1,2])(v.depth),via:sources(v.via)}),2)(x.recalled)});
function course(c){
  const d={change:code(["none","offered","formed","replaced","attempt","dropped","wait","unavailable"])(c.change),
    company:code(["present","occupied","away","near","unknown"])(c.company),opening:bit(c.opening)};
  for(const k of ["source","ref","duration","delay"])if(c[k]!=null)d[k]=nat(c[k]);
  if(c.goal)d.goal=code(["formed","dropped","chosen","possible","blocked"])(c.goal);
  if(c.channel)d.channel=code(["outside","voice","motion"])(c.channel);
  const device=code(["phone","computer"]);
  if(c.media)d.media=list(device,2)(c.media);
  if(c.medium){
    const m=c.medium;
    check(d.channel==="outside"&&d.media?.includes(m.via));
    d.medium={via:device(m.via),started:epoch(m.started),travel:bit(m.travel),
      attention:code(["foreground","alongside"])(m.attention)};
    if(m.taken!=null&&epoch(m.taken)>m.started)d.medium.taken=m.taken;
    if(m.opened!=null&&epoch(m.opened)>d.medium.taken)d.medium.opened=m.opened;
  }
  if(c.reported!=null)d.reported=epoch(c.reported);
  if(c.delivery)d.delivery=code(["cancelled","sent","uncertain"])(c.delivery);
  return d;
}
// Receipt facts only. Never forward the device ticket, text or destination.
function outbound(x) {
  const row={via:code(["phone","computer"])(x.via),started:epoch(x.started)};
  if(x.taken!=null && epoch(x.taken)>row.started)row.taken=x.taken;
  if(x.opened!=null && epoch(x.opened)>row.taken)row.opened=x.opened;
  if(x.reported!=null)row.reported=epoch(x.reported);
  if(x.delivery)row.delivery=code(["cancelled","sent","uncertain"])(x.delivery);
  return row;
}
// The journal already resolved the outcome. Only expose the matching public receipt.
function execution({execution:e,plan,start:issued}) {
  const action=act(plan?.action);
  const receipt=readExecution(e,action,issued,hd0Durations[action]);
  check(receipt);
  return receipt;
}
const round=x=>({
  ...(x.outbound?{outbound:outbound(x.outbound)}:{}),
  ...(x.course?{course:course(x.course)}:{}),
  ...(x.included?.includes("shared")&&x.shared?{shared:list(v=>({ref:nat(v.ref),
     state:code(["offered","accepted","deferred","unclear","declined","withdrawn"])(v.state),
     period:code(["past","before","during"])(v.period)}),3)(x.shared)}:{}),
  ...(x.weave?{weave:weave(x.weave)}:{}),
  id:nat(x.id),start:epoch(x.start),end:time(x.end),due:epoch(x.due),next:time(x.next),
  status:code(['running','ok','deferred','blocked','budget','interrupted','expired','failed'])(x.status),
  step:code(['reserve','model','execute','done'])(x.step),trigger:x.trigger==='studio'&&x.origin==='invitation'?'invitation':code(['timer','retry','call','visit','studio','ambient','invitation'])(x.trigger),
  ...(x.turn!=null?{turn:nat(x.turn,x.id)}:{}),
  ...(x.execution!=null?{execution:execution(x)}:{}),
  ...(x.displayed!=null?{displayed:epoch(x.displayed)}:{}),
  ...(x.included!=null?{included:list(code(['dialogue','activity','reflection','displayed','scene','shared','together','continuous']),8)(x.included)}:{}),
  ...(x.review?{review:review(x.review)}:{}),
  ...(x.shown!=null?{shown:epoch(x.shown)}:{}),
  before:where(x.before),sense:nullable(sense)(x.sense),recall:list(recall,5)(x.recall),
  plan:nullable(plan)(x.plan),after:nullable(where)(x.after),reason:fault(x.reason)
});

export function readTrajectory(batch,before=0){
  try{
    check(batch.v===1);
    const rows=list(round,10)(batch.rows),more=bit(batch.more);
    let last=nat(before)||Infinity;
    for(const r of rows){check(r.id>0&&r.id<last&&r.turn!==0);last=r.id;}
    check(!more||rows.length===10);
    return {v:1,rows,more};
  }catch{return null;}
}

// The owner can only select an interval. Source, actor, world, catalog and
// private space come from the bound host; the browser supplies none of them.
export function readLongReview(batch,days,now=Math.floor(Date.now()/1000)){
  try{
    check(batch?.v===1&&[7,30].includes(days)&&batch.days===30);
    check(Math.abs(epoch(batch.at)-now)<180&&Array.isArray(batch.rows)&&batch.rows.length<=135000);
    const scope={actor:residentIdentity.id,space:"studio:chat"};
    const facts=batch.rows.map(f=>{
      const evidence=courseEvidence(f?.course,f?.turn,actionIds);
      check(f&&nat(f.turn)>0&&epoch(f.at)>0);
      const row={turn:f.turn,at:f.at,action:act(f.action),
        result:code(["applied","started","completed","failed","cancelled","unconfirmed"])(f.result)};
      if(evidence)row.course=evidence;
      if(f.feeling===true){
        row.feeling=true;
        if(Array.isArray(f.considered))row.considered=f.considered.filter(id=>typeof id==="string"&&Object.hasOwn(hd0Labels,id)).slice(0,4);
      }
      if(f.experiencedAt)row.experiencedAt=epoch(f.experiencedAt);
      if(typeof f.situation==="string"&&/^[A-Za-z0-9_:]{1,64}$/.test(f.situation))
        row.situation=f.situation;
      if(Array.isArray(f.menu))row.menu=list(act,64)(f.menu);
      if(f.ref!=null){
        row.ref=nat(f.ref);row.effect=code(["offered","echo","release"])(f.effect);

      }
      return row;
    });
    for(const f of list(v=>v,135000)(batch.encounters??[])){
      const evidence=courseEvidence(f?.course,f?.turn,actionIds);
      if(evidence)facts.push({turn:nat(f.turn),at:epoch(f.at),action:"attention",
        result:"unconfirmed",encounter:true,course:evidence});
    }
    const observations=list(o=>{
      const note={turn:nat(o.turn)};
      if(typeof o.topic==="string")note.topic=o.topic;
      if(o.desire&&typeof o.desire.label==="string"){
        note.desire={label:o.desire.label};
        if(typeof o.desire.skill==="string"&&/^[a-z][a-z0-9_]{0,39}$/.test(o.desire.skill))
          note.desire.skill=o.desire.skill;
      }
      return note;
    },8000)(batch.observations??[]);
    const studio=list(f=>({turn:nat(f.turn),at:epoch(f.at),action:"studio_os",result:"unconfirmed"}),800)(batch.studio??[]);
    const sources=[{...scope,world:"hd0",catalog:[...actions,...hd0Catalog.map(d=>d.id)],facts,observations}];
    if(studio.length)sources.push({...scope,world:"studio",catalog:[],facts:studio,
      observations:observations.map(({turn,topic})=>({turn,topic}))});
    const report=reviewTrajectory(sources,
      {...scope,now:batch.at,days:Math.min(days,batch.days),timeZone:"Asia/Shanghai"});
    report.links.sort((a,b)=>Number(b.yesterday)-Number(a.yesterday)||Number(b.kind==="contrast")-Number(a.kind==="contrast"));
    report.gaps.sort((a,b)=>Number(b.kind==="unlisted")-Number(a.kind==="unlisted"));
    const start=Math.floor((batch.at+28800)/86400)*86400-28800-(days-1)*86400;
    const recognized=Object.keys(hd0Labels);
    const receipts=list(e=>planEvidence(e,recognized),61)(batch.receipts??[])
      .filter(e=>e&&e.at>=start&&e.at<=batch.at);
    const summary={...report,retention:batch.days,receipts:receipts.slice(0,60),
      moreReceipts:receipts.length>60};
    // Bounded display samples; a cap is never shown as a total.
    for(const key of ["interests","gaps","links","routines","reflections","intentions"]){
      summary[key+"Total"]=report[key].length;
      summary[key]=report[key].slice(0,60);
    }
    for(const trail of summary.intentions){
      trail.total=trail.steps.length;
      if(trail.total>12)trail.steps=[trail.steps[0],...trail.steps.slice(-11)];
    }
    return summary;
  }catch{return null;}
}

const mailModes=["prompt","balanced","arrival"];
const mailStates=["queued","batched","session","submitted","returned","posted","done","failed","unrouted","changed","observed","included","contextReturned","contextFailed"];
export function readMailbox(batch,before=0){
  try{
    check(batch.v===1);
    const mode=code(mailModes)(batch.mode);
    let top=nat(before)||Number.MAX_SAFE_INTEGER;
    const rows=list(x=>{
      const n=nat(x.n);
      check(n>0&&n<top);top=n;
      const row={n,mode:code(mailModes)(x.mode),basis:code(["direct","reply","owner","contact","ordinary"])(x.basis),
        stage:code(mailStates)(x.stage),size:nullable(y=>nat(y,10000))(x.size),attempts:nat(x.attempts)};
      for(const k of ["queued","batched","session","submitted","returned","posted","closed"]){
        if(x[k]!=null)row[k]=nat(x[k],4102444800000);
      }
      check(row.queued>0);
      if(x.phone!=null){
        check(row.submitted&&x.phone>=row.submitted&&row.attempts>0&&(!row.posted||row.posted>=x.phone));
        row.phone=nat(x.phone,4102444800000);
      }
      if(["observed","included","contextReturned","contextFailed"].includes(row.stage)){
        check(row.basis==="contact"&&row.attempts===0&&row.size===null);
        check(!row.session&&!row.batched&&!row.posted);
        check(!row.returned || row.stage==="contextReturned");
      }
      return row;
    },20)(batch.rows);
    const more=bit(batch.more);
    check(!more||rows.length===20);
    const passive=code(["unknown","closed","open"])(batch.passive??"unknown");
    return {v:1,mode,rows,more,passive};
  }catch{return null;}
}

export function trajectoryReader(host,{launch=spawn}={}){
  const base=residentCommand(host).slice(0,-1);
  const cwd=residentNode();
  const history=[...base,cwd+"trajectory.mjs"], inbox=[...base,cwd+"inbox.mjs"];
  // One page at a time; no viewer lease, resident RPC, polling or retry loop.
  let pending=null;
  function fetchPage(before,days){
    const long=before==="review",mail=before==="inbox";
    return new Promise(resolve=>{
      const child=launch('ssh',mail?inbox:history,{shell:false,windowsHide:true,timeout:15000,stdio:['pipe','pipe','ignore']});
      let raw='';
      const fail=()=>{resolve(null);if(!child.killed)child.kill();};
      child.once('error',fail);
      child.stdin.once('error',fail);
      child.stdout.once('error',fail);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data',chunk=>{
        if(raw.length+chunk.length>(long?28*1024*1024:92160))return fail();
        raw+=chunk;
      });
      child.once('close',exit=>{
        try{resolve(exit===0?(mail?readMailbox(JSON.parse(raw),typeof days==="number"?days:0):long?readLongReview(JSON.parse(raw),days):readTrajectory(JSON.parse(raw),before)):null);}
        catch{resolve(null);}
      });
      child.stdin.end(JSON.stringify(mail?(typeof days==="string"?{mode:days}:{before:days}):before));
    });
  }
  return (before,days)=>{
    if(before==="inbox"?!(mailModes.includes(days)||Number.isSafeInteger(days)&&days>=0):before==="review"?![7,30].includes(days):!Number.isSafeInteger(before)||before<0)return Promise.resolve(null);
    if(pending)return pending.before===before&&pending.days===days?pending.result:Promise.resolve(null);
    const result=fetchPage(before,days).catch(()=>null).finally(()=>{pending=null;});
    pending={before,days,result};
    return result;
  };
}
