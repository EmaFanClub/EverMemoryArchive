// Read-only 30-day facts. Nothing here amends a turn, calls an actor, or
// changes the resident's permissions or schedule.
import {constants,closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import { ROOT, installation } from "./identity.mjs";
import {record} from "../io.mjs";
import {committedStep,leaseStage,projection} from "./continuity.mjs";
import {IDS} from "../hd0/dwelling.mjs";
import {ACTIONS,ACTIVITY,PLACES,ROOM,TTL,number,one,readJournal,committed} from "./journal.mjs";
import {planEvidence} from "../../src/action-plan.ts";
import {ActorStore} from "../../src/actor-store.ts";
import {courseEvidence,reviewTag} from "../../src/cognition/trajectory-review.ts";

const { actor:ACTOR, persona:PERSONA }=installation();

const activities=new Set(ACTIONS);
function evidence(packet,turn,at,now) {
  const c=packet?.course;
  if(!c)return;
  const observed=t=>number(t)>=at&&t<=now;
  const delivered=c.channel==="voice"&&observed(packet.displayed)
    ? "displayed" : c.channel==="outside"&&observed(c.reported) ? c.delivery : undefined;
  return courseEvidence({...c,delivery:delivered},turn,activities);
}

export function project(turn,at,packet,now=at){
  if(!["timer","retry"].includes(packet?.trigger))return null;
  const action=one(packet.plan?.action,ACTIONS);
  if(!action||action==="attention")return null;
  let result=packet.step==="execute"&&packet.reason==="action"?"failed":"unconfirmed";
  if(packet.step==="done"&&number(packet.end)>=at&&packet.end<=now){
    if(Object.hasOwn(packet,"execution"))result=leaseStage(packet,at,now)??result;
    else if(!IDS.includes(action)&&committedStep(packet))result="applied";
  }
  const row={turn,at,action,result};
  const course=evidence(packet,turn,at,now);
  if(course)row.course=course;
  const before=packet.before??{},view=packet.sense??{};
  if(one(before.activity,ACTIVITY)&&one(before.at,PLACES)&&
      Array.isArray(view.actions)&&view.actions.length&&!view.contact){
    row.situation=[before.at,before.activity,before.hand==null?"free":"book"].join(":");
    row.menu=view.actions.filter(a=>one(a,ACTIONS)).slice(0,64);
  }
  const review=packet.review??{};
  if(review.feeling===true){
    row.feeling=true;
    const used=Array.isArray(review.events)?review.events.filter(e=>e?.used===true&&number(e.at)):[];
    if(used.length){
      row.experiencedAt=used.reduce((t,e)=>Math.max(t,e.at),0);
      row.considered=used.map(e=>e.action).filter(a=>ACTIONS.includes(a)||ROOM.includes(a)).slice(0,4);
    }
  }
  const prior=number(review.prior),effect=one(review.effect,["echo","release","offered"]);
  if(prior&&effect&&prior<turn)Object.assign(row,{ref:prior,effect});
  return row;
}

export function archive(home,now){
  now=Math.trunc(now);
  const rows=[],encounters=[],receipts=[],anchors=new Map();
  readJournal(home,2000,db=>{
    db.exec("BEGIN");
    const records=db.prepare(`SELECT id,started,status,packet FROM rounds
      WHERE status IN ('ok','deferred','blocked','failed','interrupted','expired','budget') AND started>? AND started<=? ORDER BY id`).iterate(now-TTL,now);
    for(const {id,started,packet,status} of records){
      const p=JSON.parse(packet);
      if(status!=="ok"&&!committed(status,p)){
        if(status==="expired"||status==="budget")continue;
        const action=one(p.plan?.action,ACTIONS);
        if(action && number(p.trySource) && p.trySource<id && p.step==="execute" &&
            Array.isArray(p.sense?.actions) && p.sense.actions.includes(action))
          encounters.push({turn:id,at:started,course:{
            goal:"attempted",goalAction:action,goalSource:p.trySource}});
        continue;
      }
      const row=project(id,started,p,now);
      if(!row){
        // A visit can establish or release an intention. Keep it separate from
        // ordinary decisions, independent-interest samples and private material.
        const course=evidence(p,id,started,now);
        if(course)encounters.push({turn:id,at:started,course});
        continue;
      }
      rows.push(row);
      anchors.set(id,[p.after?.revision,p.end||started]);
    }
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='plan_receipts'").get()){
      const last=db.prepare(`SELECT at,action,status,phase,cause FROM plan_receipts
        WHERE at>? AND at<=? ORDER BY at DESC,rowid DESC LIMIT 61`);
      for(const {at,action,status,phase,cause} of last.iterate(now-TTL,now)){
        const detail=phase==null?undefined:{phase,...(cause==null?{}:{cause})};
        const fact=planEvidence({at,action,status,detail},ROOM);
        if(fact)receipts.push(fact);
      }
    }
    db.exec("COMMIT");
  });
  let observations=[],studio=[];
  try {[observations,studio]=inspect_private(home,now,rows,anchors);}
  catch { /* No grant or worker: the ordinary archive is still available. */ }
  return {v:1,at:now,days:30,rows,observations,studio,...(receipts.length?{receipts}:{}),...(encounters.length?{encounters}:{})};
}

function instant(value){
  // UTC or an explicit offset is mandatory. Never interpret an unzoned date
  // using the inspector host's time zone, or normalize an invalid calendar day.
  if(typeof value!=="string")return null;
  const match=/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:[.,](\d+))?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if(!match)return null;
  const [,date,time,fraction="",zone]=match,local=date+"T"+time;
  const t=Date.parse(local+"Z");
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,19)!==local)return null;
  const ms=Date.parse(local+zone);
  if(!Number.isFinite(ms))return null;
  // Retain sub-millisecond order when comparing the two authored messages.
  return ms+Number(fraction.padEnd(6,"0").slice(0,6))/1000;
}

export function studio(store,now,actor){
  // Only an explicitly authored studio OS immediately following the player.
  // Never use a message body, model trace, inferred thought, or other channel.
  const rows=new Map();
  let arrival=null,retired=-Infinity;
  const header=store.scan(m=>{
    const start=arrival;
    arrival=null;
    if(!record(m)||m.world!=="studio"||m.channel!=="studio:chat")return;
    if(m.role==="user"&&m.speaker==="player"&&m.senderId==="player"){
      arrival=instant(m.at);
      return;
    }
    if(start===null||m.role!=="companion"||m.speaker!==actor||typeof m.os!=="string"||m.os.length>480)return;
    const length=Array.from(m.os).length;
    if(length<2||length>240)return;
    const end=instant(m.at);
    if(end===null||start>end)return;
    const at=Math.trunc(end/1000),turn=Math.trunc(end);
    if(at<=now-TTL||at>now||turn<=retired||rows.has(turn))return;
    rows.set(turn,{turn,at,kind:"os",body:m.os});
    if(rows.size>800){
      const old=rows.keys().next().value;
      retired=Math.max(retired,old);
      rows.delete(old);
    }
  });
  return header?.personaId===actor?[...rows.values()]:[];
}

function load(path,maxBytes){
  // These legacy files may have different modes than a private projection.
  // Check the open descriptor itself and bound the read, even across changes.
  try {
    if(!process.getuid||realpathSync.native(path)!==path||!lstatSync(path).isFile())return {};
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const st=fstatSync(fd);
      if(!st.isFile()||st.uid!==process.getuid()||st.nlink!==1||st.size<1||st.size>maxBytes)return {};
      const buf=Buffer.alloc(st.size+1);
      let offset=0;
      while(offset<buf.length){
        const n=readSync(fd,buf,offset,buf.length-offset);
        if(!n)break;
        offset+=n;
      }
      if(offset!==st.size)return {};
      const data=JSON.parse(buf.toString("utf8",0,offset));
      return record(data)?data:{};
    } finally {closeSync(fd);}
  } catch {return {};}
}

export function materials(home,root,now,rows,anchors){
  if(!projection(home,root))return [];
  const state=load(join(home,"resume.json"),4*1024*1024);
  let data=[];
  if(process.getuid){
    try {data=studio(new ActorStore(join(root,PERSONA)),now,ACTOR);}
    catch { /* An unreadable chat cannot contribute even a partial projection. */ }
  }
  for(const fact of rows){
    const turn=fact.turn,meta=anchors.get(turn);
    if(!meta)continue;
    const [rev,end]=meta;
    const item=number(rev)?state.lingering?.["w"+rev.toString(16)]:null;
    if(item?.kind==="wish"&&number(item.born)&&fact.at<=item.born&&item.born<=end)
      data.push({turn,at:item.born,kind:"wish",body:item.text});
    const note=state.memo;
    if(fact.action==="read"&&number(note?.at)&&fact.at<=note.at&&note.at<=end)
      data.push({turn,at:note.at,kind:"note",body:note.text});
  }
  for(const m of state.retrospect?.memories??[]){
    if(anchors.has(m?.turn)&&number(m.at)&&m.at>now-3*86400&&m.at<=now)
      data.push({turn:m.turn,at:m.at,kind:"feeling",body:m.feeling});
  }
  return data.filter(e=>typeof e.body==="string").map(e=>({actor:ACTOR,space:"studio:chat",...e}));
}

export function inspect_private(home,now,rows,anchors){
  const worker=join(import.meta.dirname,"ema-observer.mjs");
  if(!lstatSync(worker,{throwIfNoEntry:false})?.isFile())return [[],[]];
  const material=materials(home,ROOT,now,rows,anchors);
  if(!material.length||!projection(home,ROOT))return [[],[]];
  // Keep private text on a local pipe, never in arguments, logs or the CLI
  // result. Worker failure or timeout has no fallback to any other source.
  const result=spawnSync(process.execPath,[worker],{
    input:JSON.stringify({actor:ACTOR,now,material}),encoding:"utf8",timeout:5000,
    stdio:["pipe","pipe","ignore"],maxBuffer:1024*1024,windowsHide:true
  });
  if(result.error||result.status!==0)return [[],[]];
  const findings=JSON.parse(result.stdout);
  if(!Array.isArray(findings)||findings.length>8000)return [[],[]];
  const known=new Set(material.map(e=>e.turn)),matched=new Set(),safe=[];
  for(const f of findings){
    if(!known.has(f?.turn)||matched.has(f.turn))continue;
    const topic=reviewTag(f.topic),label=reviewTag(f.desire?.label);
    if(!topic&&!label)continue;
    const item={turn:f.turn};
    if(topic)item.topic=topic;
    if(label){
      const skill=f.desire.skill;
      item.desire={label};
      if(typeof skill==="string"&&/^[a-z][a-z0-9_]{0,39}$/.test(skill))item.desire.skill=skill;
    }
    matched.add(f.turn);
    safe.push(item);
  }
  const rowsOS=material.filter(e=>e.kind==="os"&&matched.has(e.turn))
    .map(({turn,at})=>({turn,at,action:"studio_os",result:"unconfirmed"}));
  return [safe,rowsOS];
}
