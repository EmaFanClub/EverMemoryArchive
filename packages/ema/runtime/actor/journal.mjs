// A transcript of typed effects, never an input to a decision. One attempt has
// one row, even when a lease, device or renderer confirms it much later.
import {planEvidence} from "../../src/action-plan.ts";
import {CONTINUOUS_WINDOW_MS} from "../../src/cognition/continuous-memory.ts";
import {chmodSync, closeSync, lstatSync, openSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {hd0Local,hd0JournalActions,hd0Durations,hd0RoomActions as ROOM,readExecution} from "../../src/worlds/hd0-actions.ts";
import {placeLabel,pulseObjects,turnFaults as FAULTS} from "../../src/worlds/hd0-view.ts";
import {record} from "../io.mjs";
import {habitat} from "../hd0/reading.mjs";

export const NAME="trajectory.sqlite", TTL=30*86400, PAGE=10;
export const PLACES=Object.keys(placeLabel);
export const ACTIVITY=["reading","resting","browsing"];
export const ACTIONS=hd0JournalActions;
export const LOCAL=hd0Local.map(d=>d.id);
export const CLOSE=["hug","pat","kiss"];
export {FAULTS,ROOM};
const zones=["shelf","table","night","tray","sofa"];
const causes=["delivery","concern","experience"];
const triggers=["timer","retry","visit","call","ambient","studio","invitation"];
const statuses=["running","deferred","blocked","ok","budget","interrupted","expired","failed"];

export const one=(x,values)=>typeof x==="string" && values.includes(x)?x:null;
export const number=(x,top=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x) && x>=0 && x<=top?x:null;
export const book=x=>number(x,10);
const pick=(values,source)=>Array.isArray(source)?values.filter(k=>source.includes(k)):[];
const list=(xs,limit)=>Array.isArray(xs)?xs.slice(0,limit):[];

export function location(l){
  const h=l.habitat;
  return {at:one(h.at,PLACES),hand:book(h.hand),revision:number(h.revision),
    activity:one(l.activity,ACTIVITY),page:l.activity==="reading"?number(l.r.cursor.number):null};
}

export function sense(q,library){
  // Snapshot the offer before trimming. Don't query the global layout or copy
  // the observed pages, dialogue, prior thought, skill arguments or wish text.
  const h=q.habitat, [page,row]=q.position??[];
  const catalog=library?.key??habitat.CATALOG_KEY;
  const data={
    ...(catalog?{catalog}:{}),
    contact:one(q.contact,["near","beside","voice","arrival","room"]),
    at:one(h.at,PLACES),hand:book(h.hand),
    near:list(h.near,11).map(v=>({book:book(v.id),zone:one(v.zone,zones),take:v.canTake===true})),
    changes:list(h.changes,28).map(v=>({book:book(v.id),zone:one(v.zone,zones),
      kind:one(v.kind,["missing","familiar","added","shifted","reordered"])})),
    actions:list(q.allowed,64).filter(a=>one(a,ACTIONS)),
    skills:[...LOCAL,...CLOSE].filter(k=>q.nearbySkills?.includes(k)||q.touches?.includes(k)),
    items:q.items?.length??0,lines:q.lines?.length??0,previous:!!q.previous,
    page:number(page),row:number(row)
  };
  if(q.nearbyChanges?.length){
    data.ambient=list(q.nearbyChanges,4).filter(x=>one(x.object,pulseObjects)&&number(x.count,15))
      .map(({object,count,via})=>({object,count,...(via?.length?{via:pick(causes,via)}:{})}));
  }
  return data;
}

export function recall(row){
  return {kind:Object.hasOwn(row,"wish")?"wish":one(row.paused,["desk","reading"]),
    book:book(row.book),at:one(row.place,PLACES),page:number(row.page),row:number(row.row),follow:null};
}

export function choice(plan){
  if(!record(plan))return null;
  const action=one(plan.action,ACTIONS);
  return {action,...(one(plan.skill,LOCAL)?{skill:plan.skill}:{}),
    ...(one(plan.touch,CLOSE)?{touch:plan.touch}:{}),...(plan.publicLine?{wantsSpeech:true}:{}),
    focus:one(plan.focus,["stay","listen","glance"]),to:one(plan.to,PLACES),
    book:["take","lower"].includes(action)?book(plan.index):null,
    item:action==="open"?number(plan.index,4):null,
    untilEnd:plan.untilEnd===true};
}

function regular(file){
  const s=lstatSync(file,{throwIfNoEntry:false});
  if(s&&(!s.isFile()||s.nlink!==1))throw Error("invalid trajectory");
  return !!s;
}

// No journal creation, recovery sweep or writer lease on the inspector path.
export function readJournal(home,timeout,fn){
  const file=join(home,NAME);
  if(!regular(file))throw Error("not ready");
  const db=new DatabaseSync(file,{readOnly:true,timeout});
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    return fn(db);
  } finally {db.close();}
}

export function roomReceipt(raw){
  const fact=planEvidence(raw,ROOM);
  if(!fact||!Object.hasOwn(raw,"ticket"))return fact;
  if(typeof raw.ticket==="string"&&/^[0-9a-f]{64}$/.test(raw.ticket))return {...fact,ticket:raw.ticket};
}

export function witnessKey({ticket,at,action,status}){
  return ticket??`legacy:${at}:${action}:${status}`;
}

// A read-only archive may predate either the broker or its ticket column.
const legacyKey="'legacy:'||at||':'||action||':'||status";
function receiptKey(db){
  const columns=db.prepare("PRAGMA table_info(plan_receipts)").all();
  if(columns.length)return columns.some(c=>c.name==="ticket")?"ticket":legacyKey;
}

function witness({at,action,status,phase,cause},ticket){
  const detail=phase==null?undefined:{phase,...(cause==null?{}:{cause})};
  const row={at,action,status,detail};
  if(ticket!==undefined&&ticket!==witnessKey(row))row.ticket=ticket;
  return roomReceipt(row);
}

export function* witnesses(db,after,now,limit=-1){
  if(!receiptKey(db))return;
  const rows=db.prepare(`SELECT * FROM plan_receipts
    WHERE at>? AND at<=? ORDER BY at DESC,rowid DESC LIMIT ?`);
  for(const row of rows.iterate(after,now,limit)){
    const fact=witness(row,row.ticket);
    if(!fact)continue;
    delete fact.ticket;
    yield fact;
  }
}

function write(j,fn){
  const db=j.connect();
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; BEGIN IMMEDIATE");
    const result=fn(db);
    db.exec("COMMIT");
    return result;
  } finally {
    // Closing rolls back an uncommitted transaction, including a failed COMMIT.
    db.close();
  }
}

function saveRows(db,j,step,execution){
  const rows=j.status==="running"?[step]:j.steps;
  const save=db.prepare("UPDATE rounds SET status=?,packet=? WHERE id=? AND status='running'");
  for(const row of rows){
    const data=execution && row===step?{...row.data,execution}:row.data;
    save.run(j.status,JSON.stringify(data),row.key);
  }
}

// Only pre-receipt rows use the old checkpoint conventions. A later trip to
// the computer cannot stand in for the original action's state change.
function legacyExecution(p,action,status){
  if(hd0Durations[action])return;
  if(p.step==="execute" && p.reason==="action")return {action,stage:"failed",at:p.end};
  if(p.step!=="done" || ["running","blocked","deferred"].includes(status))return;
  const b=p.before, a=Object.hasOwn(p,"atCommit")?p.atCommit:p.after;
  if(number(b?.revision)===null || a?.revision!==b.revision+1)return;
  if(["move","take","put","next","read"].includes(action)){
    if(!PLACES.includes(b.at) || !PLACES.includes(a.at) || a.at!==(p.plan.to||b.at) ||
       [b.hand,a.hand].some(x=>x!==null && book(x)===null))return;
    if(action==="take"){
      if(b.hand!==null || a.hand===null || a.hand!==p.plan.book)return;
    } else if(action==="put"){
      if(b.hand===null || a.hand!==null)return;
    } else if(b.hand!==a.hand)return;
    if(action==="move" && b.at===a.at)return;
    if(action==="read" || action==="next"){
      if(a.activity!=="reading" || number(a.page)===null)return;
      if(action==="next" && !(Object.hasOwn(p,"advancedSpread") ? p.advancedSpread===true :
         b.activity==="reading" && number(b.page)!==null && [1,2].includes(a.page-b.page)))return;
    }
  } else if(action!=="rest" || a.activity && a.activity!=="resting")return;
  return {action,stage:"applied",at:p.end,revision:a.revision};
}

// One read boundary for the Room, recent experience and long review. A
// missing acknowledgement in a new row is never reconstructed from a plan.
function verifiedExecution(row,start,status,now){
  const action=one(row.plan?.action,ACTIONS);
  let receipt;
  if(action && action!=="attention" && number(start) && start<=now){
    if(Object.hasOwn(row,"execution"))receipt=readExecution(row.execution,action,start,row.end);
    else if(!Object.hasOwn(row,"turn") && number(row.end)>=start && row.end<=now)
      receipt=legacyExecution(row,action,status);
  }
  if(receipt && (receipt.at??receipt.start)<=now)return receipt;
}

export function readRound({id,started:start,status,packet},now){
  const row={...JSON.parse(packet),id,start,status};
  if(row.turn===null)row.turn=id; // The first insert allocates its own id.
  const receipt=verifiedExecution(row,start,status,now);
  if(receipt)row.execution=receipt;
  else delete row.execution;
  return row;
}

// Only the original, grant-checked Life import may fill a reserved old id.
const instant=["move","rest","take_book","put_book","turn_page","begin_reading","begin_rest"];
function lifeReceipt(raw){
  if(!record(raw))return;
  const {id,world,startedAt,at,action,outcome,participant}=raw;
  if(world!=="life"||typeof id!=="string"||!/^life:[1-9]\d{0,13}$/.test(id)||participant!=="self"||
    !number(startedAt)||!number(at)||startedAt>at||startedAt%1000||at%1000)return;
  if(one(action,instant)){
    if(outcome!=="completed")return;
  }else if(typeof action!=="string"||!Object.hasOwn(hd0Durations,action)||
    !one(outcome,["completed","cancelled"])||at-startedAt>hd0Durations[action]*1000||
    (outcome==="completed"&&at===startedAt))return;
  return {id,world,startedAt,at,action,outcome,participant};
}

// A timed action can finish well after the decision. Index that actual time,
// not its planned end. Older read-only journals still have the start index.
const terminal=`CASE WHEN json_valid(packet) THEN CASE
  WHEN status='archived' THEN json_extract(packet,'$.at')/1000
  WHEN json_type(packet,'$.execution') IS NOT NULL THEN json_extract(packet,'$.execution.at')
  WHEN json_type(packet,'$.turn') IS NULL THEN json_extract(packet,'$.end') END END`;

export function* recent(db,now){
  const after=now-CONTINUOUS_WINDOW_MS/1000;
  const key=receiptKey(db);
  // One snapshot, newest outcomes first. Text Room keys precede numeric
  // round ids on ties. Stop both index scans as soon as the reader has enough.
  const rows=db.prepare(`SELECT id,started,status,${terminal} AS at,packet,
    NULL AS action,NULL AS phase,NULL AS cause
    FROM rounds WHERE at>$after AND at<=$now AND started>$since AND started<=$now
    ${key?`UNION ALL SELECT ${key},NULL,status,at,NULL,action,phase,cause
      FROM plan_receipts WHERE at>$after AND at<=$now`:""}
    ORDER BY at DESC,id DESC`);
  for(const row of rows.iterate({after,now,since:after-13*3600})){
    try {
      if(row.action!==null){
        const room=witness(row,row.id);
        if(room)yield {room};
        continue;
      }
      const packet=JSON.parse(row.packet);
      if(row.status==="archived"){
        const life=lifeReceipt(packet);
        if(life?.id==="life:"+row.id)yield {life};
      }else{
        const execution=verifiedExecution(packet,row.started,row.status,now);
        if(execution?.at!=null)yield {round:{id:row.id,execution,before:{activity:packet.before?.activity}}};
      }
    } catch { /* Ignore individual corrupt legacy packets. */ }
  }
}

// All late evidence applies only to the intended committed row. Never append
// another turn, rewrite an in-flight one, or let two callbacks lose an update.
function update(j,key,edit,cutoff=-1){
  if(!number(key))return false;
  return write(j,db=>{
    const row=db.prepare("SELECT status,packet FROM rounds WHERE id=? AND status NOT IN ('running','archived') AND started>?").get(key,cutoff);
    if(!row)return false;
    const packet=JSON.parse(row.packet);
    if(!edit(packet,row.status))return false;
    db.prepare("UPDATE rounds SET packet=? WHERE id=?").run(JSON.stringify(packet),key);
    return true;
  });
}

// World can settle a short activity while the same model turn is still open.
// Both orders use the actual terminal receipt, never an elapsed deadline.
function settle(e,{id,start,end,status,at}){
  if(e?.stage!=="started" || e.start!==start || e.until!==end)return false;
  const terminal=readExecution({...e,stage:status,at},id,start);
  if(!terminal?.at)return false;
  Object.assign(e,terminal);
  return true;
}

function prune(db,now){
  db.prepare("DELETE FROM rounds WHERE started<=?").run(now-TTL);
  db.prepare("DELETE FROM plan_receipts WHERE at<=?").run(now-TTL);
}

export class Journal {
  constructor(home,now){
    this.file=join(home,NAME);
    this.safe(this.setup,Math.trunc(now));
  }

  // Ambient work shares the file, not the foreground cursor. In particular
  // this must not invoke setup() and mark a live turn interrupted.
  fork(){
    return Object.assign(Object.create(Journal.prototype),{file:this.file});
  }

  get key(){return this.status==="running" ? this.steps.at(-1)?.key ?? null : null;}
  get data(){return this.status==="running"?this.steps.at(-1)?.data:undefined;}

  safe(fn,...args){
    try {return fn.apply(this,args);}
    catch (e){
      // The optional journal must not block the resident or log private text.
      console.error("trajectory unavailable",e instanceof TypeError?"TypeError":"Error");
      return null;
    }
  }

  connect(){
    if(!regular(this.file))throw Error("not ready");
    return new DatabaseSync(this.file,{timeout:200});
  }

  setup(now){
    if(!regular(this.file))closeSync(openSync(this.file,"wx",0o600));
    chmodSync(this.file,0o600);
    write(this,db=>{
      const legacy=receiptKey(db)===legacyKey;
      if(legacy)db.exec("ALTER TABLE plan_receipts RENAME TO old_plan_receipts");
      db.exec(`CREATE TABLE IF NOT EXISTS rounds(id INTEGER PRIMARY KEY AUTOINCREMENT,
        started INTEGER NOT NULL,status TEXT NOT NULL,packet TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS cutoff ON rounds(started);
        CREATE INDEX IF NOT EXISTS terminal ON rounds(${terminal}) WHERE ${terminal} IS NOT NULL;
        CREATE TABLE IF NOT EXISTS plan_receipts(
          at INTEGER NOT NULL,action TEXT NOT NULL,status TEXT NOT NULL,
          phase TEXT,cause TEXT,ticket TEXT PRIMARY KEY NOT NULL);
        UPDATE rounds SET status='interrupted' WHERE status='running'`);
      if(legacy){
        // Match witnessKey for old packets and preserve the same-second tie-breaker.
        db.exec(`INSERT INTO plan_receipts(rowid,at,action,status,phase,cause,ticket)
          SELECT rowid,at,action,status,phase,cause,${legacyKey}
          FROM old_plan_receipts;
          DROP TABLE old_plan_receipts`);
      }
      db.exec("CREATE INDEX IF NOT EXISTS plan_time ON plan_receipts(at)");
      prune(db,now);
    });
    this.expire=now+60;
  }

  // Never reuse a receipt id when importing a pre-unification checkpoint.
  adopt(high,job,life=[]) {
    write(this,db=>{
      if(job){
        if(!Number.isSafeInteger(job.key) || job.key<=0)throw Error("missing lease key");
        const {id:action,start,end:until}=job;
        const packet={step:"done",end:start,plan:{action},execution:{action,start,until,stage:"started"}};
        db.prepare("INSERT OR IGNORE INTO rounds(id,started,status,packet) VALUES(?,?,'ok',?)")
          .run(job.key,start,JSON.stringify(packet));
      }
      if(life.length){
        const keep=db.prepare("INSERT OR IGNORE INTO rounds(id,started,status,packet) VALUES(?,?,'archived',?)");
        for(const raw of life){
          const event=lifeReceipt(raw);
          if(!event)continue;
          const id=Number(event.id.slice(5));
          if(id<=high)keep.run(id,event.startedAt/1000,JSON.stringify(event));
        }
      }
      db.exec("INSERT INTO sqlite_sequence(name,seq) SELECT 'rounds',0 WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='rounds')");
      db.prepare("UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name='rounds'").run(high);
    });
  }

  clean(now){
    write(this,db=>prune(db,now));
  }

  prune(now){
    if(now<this.expire)return;
    this.expire=Math.trunc(now)+60;
    this.safe(this.clean,Math.trunc(now));
  }

  // A broker receipt has no public correlation ID. Never match it to a
  // nearby turn, advance the decision cursor, or wait for a reflection.
  witnessed(input){
    const row=roomReceipt(input);
    if(!row)return false;
    const {at,action,status,detail}=row;
    return write(this,db=>db.prepare("INSERT INTO plan_receipts VALUES(?,?,?,?,?,?) ON CONFLICT(ticket) DO NOTHING")
      .run(at,action,status,detail?.phase??null,detail?.cause??null,witnessKey(row)).changes===1);
  }

  result(job){
    const open=this.steps?.find(row=>row.key===job.key);
    if(!open)return update(this,job.key,p=>settle(p.execution,job));
    // A busy database did not commit the receipt. Keep the cursor at the
    // previous stage until the same write succeeds, even across finish().
    const execution={...open.data.execution};
    if(!settle(execution,job))return false;
    this.save(open,execution);
    open.data.execution=execution;
    return true;
  }

  shown(key,now,field="shown"){
    return update(this,key,(p,status)=>{
      if(status!=="ok"||!["shown","displayed"].includes(field)||p[field])return false;
      // Contact already matched the caption's one-use client/revision proof.
      // A physical plan need not predict a later line of speech.
      if(field==="shown"&&!["glance","listen"].includes(p.plan?.focus))return false;
      p[field]=Math.trunc(now);
      return true;
    },Math.trunc(now)-TTL);
  }

  begin(l,now,source=null,view){
    const trigger=source??(l.errors?"retry":"timer");
    if(!one(trigger,triggers))throw Error("invalid trigger");
    this.insert(l,now,{trigger,due:source?now:l.next,view},[]);
  }

  // Reserve the step and record the observation in one write, before inference.
  insert(l,now,{trigger,due=now,plan=null,view},steps=this.steps){
    // A failed insert must not lend the preceding action's key to the next command.
    const row={key:null};
    steps.push(row);
    const seen=Object.entries(view?.onMind??{}).slice(0,5);
    row.editions=seen.map(([key])=>l.lingering?.[key]?.edition);
    row.data={turn:steps[0].key,step:view?"model":plan?"execute":"reserve",trigger,due:Math.trunc(due),
      before:location(l),sense:view?sense(view,l.library):null,recall:seen.map(([,r])=>recall(r)),
      plan,after:null,reason:null,end:null,next:null};
    row.key=write(this,db=>{
      // Only a failed finish leaves closed steps. Keep them available for
      // the original World receipt until a new turn actually takes ownership.
      if(this.status!=="running" && this.steps?.length)saveRows(db,this);
      return db.prepare("INSERT INTO rounds(started,status,packet) VALUES(?,'running',?)")
        .run(Math.trunc(now),JSON.stringify(row.data)).lastInsertRowid;
    });
    row.data.turn??=row.key;
    this.steps=steps;
    this.status="running";
  }

  save(step=this.steps.at(-1),execution){
    write(this,db=>saveRows(db,this,step,execution));
    if(this.status!=="running")this.steps=[];
  }

  context(answer){
    const observation=this.data && this.steps[0].data;
    if(!observation||!Array.isArray(answer?.included))return;
    observation.included=pick(["dialogue","activity","reflection","displayed","scene",
      "shared","together","continuous"],answer.included);
    if(!observation.included.includes("shared"))return;
    const shared=[];
    for(const r of list(answer.shared,3)){
      if(!record(r))continue;
      const state=one(r.state,["offered","accepted","deferred","unclear","declined","withdrawn"]);
      const period=one(r.period,["past","before","during"]);
      if(state&&period&&number(r.ref,2**48-1))shared.push({ref:r.ref,state,period});
    }
    if(shared.length)observation.shared=shared;
  }

  openDevice({via,started}) {
    if (this.data) this.data.outbound={via,started};
  }

  access(key,trace){
    return update(this,key,p=>{
      const m=p.outbound;
      if(!m||Object.hasOwn(m,"delivery")||m.started!==trace.started||m.via!==trace.via)return false;
      let previous=m.started;
      for(const k of ["taken","opened"]){
        const stamp=number(trace[k]);
        if(!stamp||stamp<=previous||stamp>=m.started+30)break;
        if(Object.hasOwn(m,k)&&m[k]!==stamp)return false;
        m[k]=previous=stamp;
      }
      return true;
    });
  }

  delivery(key,status,at){
    return update(this,key,(p,round)=>{
      // The device can outlive a Room caption. Keep the old course fallback
      // restricted to successful legacy records.
      const d=p.outbound??(round==="ok"&&p.course);
      if(!d||Object.hasOwn(d,"delivery")||
          !one(status,["cancelled","uncertain","sent"]))return false;
      d.delivery=status;
      if(number(at))d.reported=at;
      return true;
    });
  }

  reviewed(meta){
    if(!this.data)return;
    // This is owner metadata, never the private thought. Keep a finite schema even if
    // a future owner adds private fields to the acknowledgement.
    const events=list(meta.events,4).map(e=>({
      source:one(e.source,["hd0","room","home"]),action:one(e.action,[...ACTIONS,...ROOM]),
      status:one(e.status,["applied","page_end","last_line","completed","cancelled","failed","rejected","unconfirmed"]),
      at:number(e.at),turn:number(e.turn),used:e.used===true
    }));
    this.data.review={events,feeling:meta.feeling===true,wish:meta.wish===true,prior:number(meta.prior),
      effect:one(meta.effect,["offered","echo","release"]),wishes:list(meta.wishes,3).filter(v=>number(v))};
  }

  selected(plan,l,now){
    if(this.key==null)return;
    // A prior receipt needs its own row, not a second observation.
    if(this.data.execution)return this.insert(l,now,{trigger:this.data.trigger,plan:choice(plan)});
    this.data.plan=choice(plan);
    this.data.step="execute";
    // Room-only gestures and speech have no World command to wait for.
    if(this.data.plan?.action)this.save();
  }

  // Save the World acknowledgement while its task is still open. A restart
  // can interrupt the answer, never turn an acknowledged effect into a plan.
  executed(l,execution){
    if(this.key==null)return;
    const d=this.data,{action}=execution;
    d.execution=execution;
    d.after=location(l);
    d.plan??=choice({action,to:action==="move"?d.after.at:null});
    if(execution.stage!=="failed"){
      for(const [i,edition] of this.steps.at(-1).editions.entries()){
        const row=d.recall[i];
        if(row.kind==="reading"&&l.activity==="reading"&&edition===l.r.book.edition)row.follow="resumed";
        else if(row.kind==="desk"&&l.activity==="browsing")row.follow="resumed";
        else row.follow=row.kind==="wish"?"no_link":"not_resumed";
      }
    }
    // Studio has no model reply to wait for. Commit the receipt and close
    // the request in the same transaction.
    if(d.trigger==="studio")return this.finish(l,execution.at??execution.start,"ok");
    d.step="model";
    this.save();
  }

  // A repeated Studio selection returns the first receipt. Release only the
  // unused key reserved for this attempt, never its original receipt.
  discard(){
    if(this.key==null)return;
    write(this,db=>db.prepare("DELETE FROM rounds WHERE id=? AND status='running'").run(this.key));
    this.steps=[];
  }

  finish(l,now,status,fault){
    if(this.status!=="running")return;
    if(this.key==null)this.steps.pop();
    if(!this.data)return;
    if(!one(status,statuses))throw Error("invalid status");
    this.data.after??=location(l);
    const outcome={end:Math.trunc(now),next:Math.trunc(l.next),reason:one(fault,FAULTS)};
    for(const {data} of this.steps){
      if(status==="ok")data.step="done";
      Object.assign(data,outcome);
    }
    this.status=status;
    this.save();
  }
}

export function page(home,now,before=0){
  if(number(before)===null)throw Error("cursor");
  const data=readJournal(home,500,db=>db.prepare(`SELECT id,started,status,packet FROM rounds
    WHERE started>? AND id<? AND json_extract(packet,'$.trigger') IS NOT NULL ORDER BY id DESC LIMIT ?`).all(
      Math.trunc(now)-TTL,before||Number.MAX_SAFE_INTEGER,PAGE+1));
  const rows=data.slice(0,PAGE).map(record=>{
    const row=readRound(record,now);
    // Preserve the v1 trigger vocabulary for older exhaustive decoders.
    if(row.trigger==="invitation")Object.assign(row,{trigger:"studio",origin:"invitation"});
    return row;
  });
  return {v:1,rows,more:data.length>PAGE};
}
