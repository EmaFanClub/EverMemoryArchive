// A transcript of typed effects, never an input to a decision. One attempt has
// one row, even when a lease, device or renderer confirms it much later.
import {planEvidence} from "../../src/action-plan.ts";
import {chmodSync, closeSync, lstatSync, openSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {hd0Local} from "../../src/worlds/hd0-actions.ts";
import {IDS} from "../hd0/dwelling.mjs";
import {record} from "../io.mjs";
import {habitat} from "../hd0/reading.mjs";

export const NAME="trajectory.sqlite", TTL=30*86400, PAGE=10;
export const PLACES=["desk","table","night","shelf","bed","sofaInner","sofaWindow"];
export const ACTIVITY=["reading","resting","browsing"];
export const ACTIONS=["move","take","put","reader","read","next","lower","moveVase","rest",
  "shelf","bili","open","later","attention",...IDS];
export const LOCAL=hd0Local.map(d=>d.id);
export const CLOSE=["hug","pat","kiss"];
export const ROOM=[...CLOSE,...LOCAL,"look","nod","tilt","smile","wave","sit_with","read_with",
  "listen_with","tea","leave","invite","pillow","tv","web_with","game_with","meal_with","sleep_with"];
export const FAULTS=["setup","stream","format","auth","quota","rate","upstream","request",
  "timeout","connection","usage","action","transport"];
const zones=["shelf","table","night","tray","sofa"];
const objects=["tea","lamp","curtain","dishes","rack","cooler",
  "plant.living","plant.shelf","plant.balcony","plant.desk"];
const causes=["delivery","concern","experience"];
const triggers=["timer","retry","visit","call","ambient","studio","invitation"];
const statuses=["running","ok","deferred","blocked","budget","interrupted","expired","failed"];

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

export function sense(q){
  // Snapshot the offer before trimming. Don't query the global layout or copy
  // the observed pages, dialogue, prior thought, skill arguments or wish text.
  const h=q.habitat, [page,row]=q.position??[];
  const data={
    ...(habitat.CATALOG_KEY?{catalog:habitat.CATALOG_KEY}:{}),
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
    data.ambient=list(q.nearbyChanges,4).filter(x=>one(x.object,objects)&&number(x.count,15))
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
    item:action==="open"?number(plan.index,4):null,seconds:number(plan.seconds,43200),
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

// All late evidence applies only to the intended committed row. Never append
// another turn, rewrite an in-flight one, or let two callbacks lose an update.
function update(j,key,edit,cutoff=-1){
  if(!number(key))return false;
  return write(j,db=>{
    const row=db.prepare("SELECT packet FROM rounds WHERE id=? AND status='ok' AND started>?").get(key,cutoff);
    if(!row)return false;
    const packet=JSON.parse(row.packet);
    if(!edit(packet))return false;
    db.prepare("UPDATE rounds SET packet=? WHERE id=?").run(JSON.stringify(packet),key);
    return true;
  });
}

function prune(db,now){
  db.prepare("DELETE FROM rounds WHERE started<=?").run(now-TTL);
  db.prepare("DELETE FROM plan_receipts WHERE at<=?").run(now-TTL);
}

export class Journal {
  constructor(home,now){
    this.file=join(home,NAME);
    this.key=null;
    this.expire=0;
    this.safe(this.setup,Math.trunc(now));
  }

  // Ambient work shares the file, not the foreground cursor. In particular
  // this must not invoke setup() and mark a live turn interrupted.
  fork(){
    return Object.assign(Object.create(Journal.prototype),{file:this.file,key:null,expire:this.expire});
  }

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
      db.exec(`CREATE TABLE IF NOT EXISTS rounds(id INTEGER PRIMARY KEY AUTOINCREMENT,
        started INTEGER NOT NULL,status TEXT NOT NULL,packet TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS cutoff ON rounds(started);
        CREATE TABLE IF NOT EXISTS plan_receipts(
          at INTEGER NOT NULL,action TEXT NOT NULL,status TEXT NOT NULL,
          phase TEXT,cause TEXT, PRIMARY KEY(at,action,status));
        UPDATE rounds SET status='interrupted' WHERE status='running'`);
      prune(db,now);
    });
    this.expire=now+60;
  }

  // Never reuse a receipt id when importing a pre-unification checkpoint.
  adopt(high,job) {
    write(this,db=>{
      if(job){
        if(!Number.isSafeInteger(job.key) || job.key<=0)throw Error("missing lease key");
        const {id:action,start,end:until}=job;
        const packet={step:"done",end:start,plan:{action},execution:{action,start,until,stage:"started"}};
        db.prepare("INSERT OR IGNORE INTO rounds(id,started,status,packet) VALUES(?,?,'ok',?)")
          .run(job.key,start,JSON.stringify(packet));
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
  // nearby life turn, advance the decision cursor, or wait for a reflection.
  witnessed(input){
    const row=planEvidence(input,ROOM);
    if(!row)return false;
    const {at,action,status,detail}=row;
    return write(this,db=>db.prepare("INSERT OR IGNORE INTO plan_receipts VALUES(?,?,?,?,?)")
      .run(at,action,status,detail?.phase??null,detail?.cause??null).changes===1);
  }

  result(job){
    return update(this,job.key,p=>{
      const e=p.execution;
      if(e?.stage!=="started"||e.start!==job.start||e.action!==job.id||
          !["completed","cancelled"].includes(job.status)||!number(job.at)||
          job.at<e.start||job.at>e.until||(job.status==="completed"&&job.at!==e.until))return false;
      e.stage=job.status;
      e.at=job.at;
      return true;
    });
  }

  shown(key,now,field="shown"){
    return update(this,key,p=>{
      if(!["shown","displayed"].includes(field)||p[field])return false;
      if(field==="shown"?!["glance","listen"].includes(p.plan?.focus):!p.plan?.wantsSpeech)return false;
      p[field]=Math.trunc(now);
      return true;
    },Math.trunc(now)-TTL);
  }

  begin(l,now,source=null){
    this.key=null;
    this.refs=[];
    this._book=l.r?.book?.edition;
    this._spread=l.r?.spread;
    const trigger=source??(l.errors?"retry":"timer");
    if(!one(trigger,triggers))throw Error("invalid trigger");
    this.data={step:"reserve",trigger,due:Math.trunc(source?now:l.next),before:location(l),
      sense:null,recall:[],plan:null,after:null,reason:null,end:null,next:null};
    this.key=write(this,db=>db.prepare("INSERT INTO rounds(started,status,packet) VALUES(?,'running',?)")
      .run(Math.trunc(now),JSON.stringify(this.data)).lastInsertRowid);
  }

  checkpoint(step,status="running"){
    if(!one(status,statuses)||!one(step,["reserve","model","execute","done"]))throw Error("invalid phase");
    this.data.step=step;
    if(this.key==null)return;
    write(this,db=>db.prepare("UPDATE rounds SET status=?,packet=? WHERE id=? AND status='running'")
      .run(status,JSON.stringify(this.data),this.key));
  }

  context(answer){
    if(!this.data||!Array.isArray(answer?.included))return;
    this.data.included=pick(["dialogue","activity","reflection","displayed","scene",
      "shared","together","continuous"],answer.included);
    if(!this.data.included.includes("shared"))return;
    const shared=[];
    for(const r of list(answer.shared,3)){
      if(!record(r))continue;
      const state=one(r.state,["offered","accepted","deferred","unclear","declined","withdrawn"]);
      const period=one(r.period,["past","before","during"]);
      if(state&&period&&number(r.ref,2**48-1))shared.push({ref:r.ref,state,period});
    }
    if(shared.length)this.data.shared=shared;
  }

  offered(l,q){
    this.data.sense=sense(q);
    for(const [key,row] of Object.entries(q.onMind??{}).slice(0,5)){
      this.data.recall.push(recall(row));
      // Edition identifiers are only needed in RAM, to recognize resumption.
      this.refs.push([key,l.lingering?.[key]?.edition]);
    }
    this.checkpoint("model");
  }

  course(a,company,extra){
    if(!this.data||!record(a))return;
    const change=one(a.change,["none","wait","offered","formed","replaced","attempt","dropped","unavailable"]);
    if(!change||!one(company,["unknown","away","occupied","near","present"]))return;
    const d={change,company,opening:extra===true};
    for(const k of ["source","ref","replaces","duration","delay"])if(number(a[k]))d[k]=a[k];
    if(one(a.goal,["formed","dropped","chosen","possible","blocked"]))d.goal=a.goal;
    if(d.goal&&one(a.goalAction,ACTIONS)&&number(a.goalSource)){
      d.goalAction=a.goalAction;d.goalSource=a.goalSource;
      if(number(a.goalReplaces))d.goalReplaces=a.goalReplaces;
    }
    if(one(a.channel,["outside","voice","motion"]))d.channel=a.channel;
    if(Array.isArray(a.media))d.media=pick(["phone","computer"],a.media);
    const m=a.medium;
    if(d.channel==="outside"&&record(m)&&d.media?.includes(m.via)&&number(m.started)&&
        one(m.attention,["foreground","alongside"])){
      d.medium={via:m.via,started:m.started,travel:m.travel===true,attention:m.attention};
    }
    this.data.course=d;
  }

  access(key,trace,l){
    return update(this,key,p=>{
      const d=p.course,m=d?.medium;
      if(!m||Object.hasOwn(d,"delivery")||m.started!==trace.started||m.via!==trace.via)return false;
      let previous=m.started;
      for(const k of ["taken","opened"]){
        const stamp=number(trace[k]);
        if(!stamp||stamp<=previous||stamp>=m.started+30)break;
        if(Object.hasOwn(m,k)&&m[k]!==stamp)return false;
        m[k]=previous=stamp;
      }
      if(m.taken){
        // Later device travel is not part of the original decision.
        if(!Object.hasOwn(p,"atCommit"))p.atCommit=p.after;
        p.after=location(l);
      }
      return true;
    });
  }

  delivery(key,status,at){
    return update(this,key,p=>{
      const d=p.course;
      if(d?.channel!=="outside"||Object.hasOwn(d,"delivery")||
          !one(status,["cancelled","uncertain","sent"]))return false;
      d.delivery=status;
      if(number(at))d.reported=at;
      return true;
    });
  }

  associated(a){
    if(!this.data||!record(a))return;
    const change=one(a.change,["created","forgotten","kept","none","ignored"]);
    if(!change)return;
    const kinds=["weather","person","object","memory"];
    const recalled=list(a.recalled,2)
      .filter(x=>record(x)&&number(x.id)&&[1,2].includes(x.depth))
      .map(({id,depth,via})=>({id,depth,via:pick(kinds,via)}));
    if(recalled.length||change!=="none"){
      this.data.weave={change,id:number(a.id),kinds:pick(kinds,a.kinds),recalled};
    }
  }

  reviewed(meta){
    // This is owner metadata, never plan.review. Keep a finite schema even if
    // a future owner adds private fields to the acknowledgement.
    const events=list(meta.events,4).map(e=>({
      source:one(e.source,["life","room","home"]),action:one(e.action,[...ACTIONS,...ROOM]),
      status:one(e.status,["applied","page_end","last_line","completed","cancelled","failed","rejected","unconfirmed"]),
      at:number(e.at),turn:number(e.turn),used:e.used===true
    }));
    this.data.review={events,feeling:meta.feeling===true,wish:meta.wish===true,prior:number(meta.prior),
      effect:one(meta.effect,["offered","echo","release"]),wishes:list(meta.wishes,3).filter(v=>number(v))};
  }

  selected(plan,audit){
    this.data.plan=choice(plan);
    // Checkpoint the reference, not a new intention. If execution fails or the
    // host stops here it did not consume the goal, and no effect is confirmed.
    if(audit?.goal==="chosen"&&number(audit.goalSource)&&audit.goalSource<this.key&&
       audit.goalAction===this.data.plan?.action&&this.data.sense?.actions?.includes(audit.goalAction))
      this.data.trySource=audit.goalSource;
    this.checkpoint("execute");
  }

  finish(l,now,status,edit=null){
    if(this.key==null)return;
    const d=this.data;
    Object.assign(d,{end:Math.trunc(now),after:location(l),next:l.prevent?null:Math.trunc(l.next),
      reason:["blocked","deferred","failed"].includes(status)?one(l.fault,FAULTS):null});
    if(status==="ok"){
      // Either page of the spread can be current. Never persist its content.
      if(d.plan?.action==="next"&&this._book!=null){
        d.advancedSpread=Number.isSafeInteger(this._spread)&&this._book===l.r.book.edition&&
          l.r.spread===this._spread+2;
      }
      const job=l.dwelling?.current;
      if(job&&job.key===this.key){
        d.execution={action:one(job.id,IDS),start:number(job.start),until:number(job.end),stage:"started"};
      }
      if(!["visit","call","ambient"].includes(d.trigger)){
        for(const [i,[key,edition]] of this.refs.entries()){
          const row=d.recall[i];
          if(edit&&key===edit[0])row.follow=edit[1]!=null?"changed":"released";
          else if(row.kind==="reading"&&l.activity==="reading"&&edition===l.r.book.edition)row.follow="resumed";
          else if(row.kind==="desk"&&l.activity==="browsing")row.follow="resumed";
          else row.follow=row.kind==="wish"?"no_link":"not_resumed";
        }
      }
    }
    this.checkpoint(status==="ok"?"done":d.step,status);
    this.key=null;
    this.refs=[];
    this._book=null;
  }
}

export function page(home,now,before=0){
  if(number(before)===null)throw Error("cursor");
  const data=readJournal(home,500,db=>db.prepare(`SELECT id,started,status,packet FROM rounds
    WHERE started>? AND id<? ORDER BY id DESC LIMIT ?`).all(
      Math.trunc(now)-TTL,before||Number.MAX_SAFE_INTEGER,PAGE+1));
  const rows=data.slice(0,PAGE).map(({packet,id,started,status})=>{
    const row={...JSON.parse(packet),id,start:started,status};
    // Preserve the v1 trigger vocabulary for older exhaustive decoders.
    if(row.trigger==="invitation")Object.assign(row,{trigger:"studio",origin:"invitation"});
    return row;
  });
  return {v:1,rows,more:data.length>PAGE};
}
