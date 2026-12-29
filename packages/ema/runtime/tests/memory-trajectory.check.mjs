import test from "node:test";
import {reviewTrajectory} from "../../src/cognition/trajectory-review.ts";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";
import {withRoom} from "./presence-fixture.mjs";
import {watch} from "./fixture.mjs";
import {midnight} from "../actor/energy.mjs";
import { installation } from "../actor/identity.mjs";

const { state:STATE }=installation();

const {Journal,NAME,TTL,page,readJournal,readRound}=await import("../actor/memory.mjs");
const {archive,project}=await import("../actor/review-store.mjs");
const now=1_800_000_000;
const secret="这段话不能成为公开的材料";
function temp(t){
  const dir=mkdtempSync(join(tmpdir(),"ema-journal-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function actor(){
  return {next:now+100,errors:0,activity:"resting",habitat:{at:"desk",revision:1,hand:null},
    lingering:{w2:{kind:"wish",text:secret}},dwelling:{current:null}};
}
const offer=l=>({habitat:{...l.habitat,near:[{id:2,zone:"shelf",canTake:true,title:secret}],
    changes:[{kind:"missing",id:2,zone:"night",title:secret}]},
  allowed:["move","rest",secret],items:[secret],previous:{text:secret},lines:[secret],
  onMind:{w2:{wish:secret,book:1}},
  nearbyChanges:[{object:"lamp",count:1,via:["experience",secret]},{object:secret,count:1}]});

test("one durable turn, independent ambient cursor, bounded context and late idempotent evidence",t=>{
  const home=temp(t),l=actor(),j=new Journal(home,now);
  assert.deepEqual(page(home,now),{v:1,rows:[],more:false});
  j.safe(j.begin,l,now,null,{...offer(l),call:secret,visitor:{at:"near",activity:secret},actions:{pat:secret}});
  const key=j.key;
  const [running]=page(home,now).rows;
  assert.equal(running.turn,key);
  assert.equal(running.step,"model");
  assert.ok(!("actions" in running.sense));
  assert.deepEqual(running.sense.near,[{book:2,zone:"shelf",take:true}]);
  assert.deepEqual(running.sense.changes,[{kind:"missing",zone:"night",book:2}]);
  assert.deepEqual(running.sense.ambient,[{object:"lamp",count:1,via:["experience"]}]);
  assert.ok(!("skills" in running.sense));
  const ambient=j.fork();
  ambient.begin(l,now,"ambient");
  ambient.finish(l,now+1,"expired");
  assert.equal(j.key,key);
  assert.deepEqual(page(home,now+1).rows.map(x=>x.status),["expired","running"]);

  j.context({included:["shared","continuous",secret],shared:[
    {ref:3,state:"accepted",period:"during",body:secret},{ref:true,state:"offered",period:"past"},
    {ref:2**48,state:"offered",period:"past"}]});
  j.selected({action:"rest",seconds:90,speech:secret,skill:secret,note:secret});
  const medium={via:"computer",started:now};
  j.openDevice({...medium,body:secret});
  j.reviewed({events:[{action:"hug",source:"room",status:"cancelled",at:now-1,used:true,body:secret}],
    feeling:true,wish:true,wishes:[1,secret],private:secret});
  l.habitat.revision++;
  j.executed(l,{action:"rest",stage:"applied",at:now,revision:l.habitat.revision});
  j.offered("glance",true);
  j.finish(l,now+1,"ok");
  assert.equal(j.key,null);
  assert.ok(!j.presented(key,now+1,"pat",true));
  assert.ok(j.presented(key,now+1,"glance",true));
  assert.ok(!j.presented(key,now+2,"glance",false));
  assert.ok(!j.presented(key,now+2,secret,true));
  assert.ok(j.presented(key,now+2,"say",true));
  assert.ok(!j.presented(key,now+3,"say",true));
  l.habitat.at="bed";
  l.habitat.revision++;
  assert.ok(!j.access(key,{...medium,via:"phone",taken:now+3}));
  assert.ok(j.access(key,{...medium,taken:now+3}));
  assert.ok(!j.access(key,{...medium,taken:now+4}));
  assert.ok(j.access(key,{...medium,taken:now+3,opened:now+6}));
  assert.ok(j.delivery(key,"sent",now+7));
  assert.ok(!j.delivery(key,"cancelled",now+8));
  assert.ok(!j.access(key,{...medium,taken:now+3}));
  const row=page(home,now+8).rows.at(-1);
  assert.deepEqual(row.shared,[{ref:3,state:"accepted",period:"during"}]);
  assert.deepEqual(row.included,["shared","continuous"]);
  assert.equal(row.recall[0].follow,"no_link");
  assert.equal(row.recall[0].book,1);
  assert.deepEqual(row.outbound,{...medium,taken:now+3,opened:now+6,delivery:"sent",reported:now+7});
  assert.equal(archive(home,now+8).rows[0].result,"applied");
  assert.equal(row.after.at,"desk","a later device move cannot replace the action snapshot");
  assert.equal(row.execution.revision,row.after.revision);
  assert.equal(row.atCommit,undefined);
  assert.deepEqual([row.plan.gesture,row.plan.wantsSpeech,row.shown,row.displayed],["glance",true,now+1,now+2]);
  assert.ok(!JSON.stringify(row).includes(secret));
  assert.ok(!readFileSync(j.file).includes(Buffer.from(secret)));
});

test("a World lease survives a restart before the answer and settles once on its original row",()=>withRoom(async({l})=>{
  l.journal.begin(l,now);
  const key=l.journal.key;
  await l.perform({action:"lamp_dim"},now);
  const {end}=l.dwelling.current;
  const resumed=new Journal(l.home,now+1);
  const rows=()=>page(l.home,end).rows.map(r=>[r.id,r.status,r.execution.stage]);
  assert.deepEqual(rows(),[[key,"interrupted","started"]]);
  l.body.advance(end,end-now);
  const job=l.dwelling.last;
  assert.equal(resumed.result({...job,key:key+1}),false);
  assert.equal(resumed.result(job),true);
  assert.equal(resumed.result(job),false);
  assert.deepEqual(rows(),[[key,"interrupted","completed"]]);
  assert.deepEqual(archive(l.home,end).rows.map(r=>[r.turn,r.action,r.result]),[[key,"lamp_dim","completed"]]);
},{start:now}));

test("restart interrupts only unfinished rows; 23 records page once and expire on the strict 30-day cutoff",t=>{
  const home=temp(t),l=actor(),j=new Journal(home,now);
  for(let i=0;i<23;i++){
    j.begin(l,now+i,null,offer(l));
    if(i!==22)j.finish(l,now+i,"ok");
  }
  const resumed=new Journal(home,now+22);
  const rows=[];
  for(let cursor=0;;){
    const batch=page(home,now+22,cursor);
    rows.push(...batch.rows);
    if(!batch.more)break;
    assert.equal(batch.rows.length,10);
    cursor=rows.at(-1).id;
  }
  assert.deepEqual(rows.map(v=>v.id),Array.from({length:23},(_,i)=>23-i));
  assert.equal(rows[0].status,"interrupted");
  assert.equal(rows[0].plan,null);
  assert.ok(rows.slice(1).every(e=>e.status==="ok"));
  assert.equal(page(home,now+TTL+21).rows.length,1);
  assert.equal(page(home,now+TTL+22).rows.length,0);
  for(const bad of [-1,true,null,1.5,2**53,"1"])assert.throws(()=>page(home,now,bad),/cursor/);
  resumed.prune(now+TTL+22);
  assert.equal(readJournal(home,0,db=>db.prepare("SELECT count(*) AS n FROM rounds").get().n),0);
  const other=join(home,"alias");
  linkSync(j.file,other);
  assert.throws(()=>page(home,now),/invalid trajectory/);
  unlinkSync(other);
});

test("legacy checkpoints, matching leases and timely delivery are different witnesses",()=>{
  const p={step:"done",end:now+1,trigger:"timer",plan:{action:"rest"},
    before:{revision:2},after:{revision:3},course:{change:"attempt",ref:9,source:1,
      channel:"outside",delivery:"sent",reported:now+4}};
  const view=(patch,t=now+8)=>project(readRound({
    id:1,started:now,status:"ok",packet:JSON.stringify({...p,...patch})
  },t),t);
  assert.equal(view({}).result,"applied");
  assert.equal(view({},now+2).course.delivery,undefined);
  assert.equal(view({}).course.delivery,"sent");
  assert.equal(view({atCommit:p.before}).result,"unconfirmed");
  assert.equal(view({step:"execute"}).result,"unconfirmed");
  assert.equal(view({plan:{action:"open"}}).result,"unconfirmed");
  const plan={action:"brew"};
  const receipt={action:"brew",stage:"completed",start:now,until:now+5,at:now+5};
  const result=(diff,t)=>view({plan,execution:{...receipt,...diff}},t).result;
  assert.equal(result({}),"completed");
  assert.equal(result({stage:"cancelled",at:now+1}),"cancelled");
  for(const change of [{at:now+2},{action:"music"},{start:now-1},{start:now+2},{stage:"started"}])
    assert.equal(result(change),"unconfirmed");
  assert.equal(result({},now+2),"unconfirmed");
});

test("a failed World receipt survives the task outcome but never becomes a repeated accomplishment",t=>{
  const home=temp(t),j=new Journal(home,now),l=actor();
  const failures=["failed","deferred","budget","expired","interrupted"];
  for(const [i,status] of failures.entries()){
    const at=now-(failures.length-i)*86400;
    j.begin(l,at);
    j.selected({action:"shelf"});
    j.executed(l,{action:"shelf",stage:"failed",at:at+1});
    j.finish(l,at+2,status,"timeout");
  }
  j.begin(l,now);
  j.selected({action:"rest"});
  l.habitat.revision++;
  j.finish(l,now,"ok");
  const {rows}=archive(home,now);
  assert.deepEqual(rows.map(r=>r.result),[...failures.map(()=>"failed"),"unconfirmed"]);
  const scope={actor:"fixture",space:"studio:chat"};
  const review=reviewTrajectory([{...scope,world:"hd0",catalog:["shelf","rest"],facts:rows}],
    {...scope,now,days:7,timeZone:"UTC"});
  assert.deepEqual(review.routines,[]);
});

test("separate plan receipts are optional, bounded and never create a life turn",t=>{
  const home=temp(t),j=new Journal(home,now);
  const detail={phase:"prepare",cause:"permission"};
  const event={at:now,action:"hug",status:"cancelled",detail};
  assert(!j.witnessed({...event,detail:{...detail,extra:secret}}));
  assert(j.witnessed({...event,text:secret}));
  assert(!j.witnessed(event));
  assert.deepEqual(archive(home,now).receipts,[event]);
  assert.equal(archive(home,now).rows.length,0);
  assert.equal(archive(home,now-1).receipts,undefined);
  assert.ok(!readFileSync(j.file).includes(Buffer.from(secret)));
  j.clean(now+TTL);
  assert.equal(archive(home,now).receipts,undefined);
});

test("only independently scheduled turns contribute to read-only 30-day review",t=>{
  const home=temp(t),j=new Journal(home,now),l=actor();
  for(const [trigger,action] of [[null,"move"],["retry","take"],[null,"read"],["call","rest"],
      ["studio","rest"],["ambient","rest"],[null,"attention"],["invitation","rest"]]){
    j.begin(l,now,trigger,offer(l));
    j.selected({action,seconds:60});
    if(action!=="attention")j.executed(l,{action,stage:"applied",at:now,revision:++l.habitat.revision});
    j.finish(l,now+1,"ok");
  }
  const before=readFileSync(j.file);
  const result=archive(home,now+2);
  assert.deepEqual(result.rows.map(x=>x.action),["move","take","read"]);
  assert.equal(result.rows[0].situation,"desk:resting:free");
  assert.deepEqual(result.observations,[]);
  assert.deepEqual(result.studio,[]);
  assert.deepEqual(archive(home,now+TTL).rows,[]);
  const [invitation]=page(home,now+2).rows;
  assert.equal(invitation.trigger,"studio");
  assert.equal(invitation.origin,"invitation");
  assert.equal(archive(home,now-1).rows.length,0);
  assert.deepEqual(readFileSync(j.file),before);
  const row=project({...invitation,id:9,start:now,trigger:"timer",topic:secret,
    review:{feeling:true,prior:2,effect:"echo",events:[
      {action:"hug",used:true,at:now-10},{action:secret,used:false,at:now-2}]}},now);
  assert.equal(row.experiencedAt,now-10);
  assert.equal(row.ref,2);
  assert.equal(row.effect,"echo");
  assert.deepEqual(row.considered,["hug"]);
  assert.ok(!JSON.stringify(row).includes(secret));
});

test("trajectory CLI reads the pinned disposable home; input can only select a page or review",t=>{
  const root=temp(t),home=join(root,STATE),at=Math.trunc(Date.now()/1000);
  mkdirSync(home,{recursive:true,mode:0o700});
  const l=actor(),j=new Journal(home,at);
  j.begin(l,at);
  j.selected({action:"rest",publicLine:secret});
  j.executed(l,{action:"rest",stage:"applied",at,revision:++l.habitat.revision});
  j.finish(l,at,"ok");
  const original=readFileSync(j.file);
  const script=fileURLToPath(new URL("../actor/trajectory.mjs",import.meta.url));
  const resolve=new URL("./resolve.mjs",import.meta.url).href;
  const run=input=>JSON.parse(execFileSync(process.execPath,["--no-warnings","--import",resolve,script],{
    input,encoding:"utf8",windowsHide:true,timeout:10000,env:{HOME:root,USERPROFILE:root,
      PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TMP:root,TEMP:root}
  }));
  assert.deepEqual(run("0"),page(home,at));
  assert.equal(run('"review"').rows[0].action,"rest");
  for(const input of ['{"path":"other"}',"true","-1"," ".repeat(32)+"0"]){
    assert.deepEqual(run(input),{unavailable:true});
  }
  assert.deepEqual(readFileSync(j.file),original);
});

const start=1797573934;
const rehearsal=run=>withRoom(run,{start});
async function arrange(x,...steps){
  for(const step of steps){
    x.now+=61;
    await x.l.perform({seconds:180,...step},x.now);
    x.l.persist();
    x.l.emit(x.now);
  }
}

async function attempt(x,action,object){
  const n=x.calls.length;
  x.action=action;
  x.object=object;
  x.now=Math.max(x.now+61,x.l.next);
  await x.l.decide(x.now,()=>x.now+2);
  assert.equal(x.calls.length,n+1,action);
  const [row]=x.rows(x.now-start+2),q=x.calls[n];
  assert.ok(!("actions" in row.sense || "skills" in row.sense),action);
  assert.deepEqual(row.sense.near,q.habitat.near.map(i=>({book:i.id,take:i.canTake,zone:i.zone})),action);
  return row;
}

test("return to a moved book: the journal sees only local discovery and never drives a choice",()=>rehearsal(async x=>{
  await arrange(x,{action:"move",to:"shelf"},{action:"take",index:2},{action:"read",to:"bed"});
  for(let i=0;i<10;i++)await x.l.tick(++x.now,1,()=>x.now);
  await arrange(x,{action:"move",to:"night"},{action:"put"},{action:"move",to:"desk"});
  const {revision,layout}=x.l.habitat;
  const visitor=x.connect();
  const move={revision,layout,book:2,source:"night",dest:"sofa"};
  assert.deepEqual(await visitor.use({move}),{ok:true,layout:layout+1});
  assert.deepEqual(x.l.habitat.bins.sofa,[2]);
  assert.equal(x.calls.length,0);
  assert.deepEqual(page(x.l.home,x.now).rows,[]);
  const turns=[];
  for(const [action,object] of [["move","night"],["rest"],["move","sofaWindow"],["take","book.2"],["read"]])
    turns.push(await attempt(x,action,object));
  const [arrival,,,taken,reading]=turns;
  assert.deepEqual(turns.slice(0,4).map(row=>row.sense.changes),
    [[],[{kind:"missing",book:2,zone:"night"}],[],[{kind:"familiar",book:2,zone:"sofa"}]]);
  assert.equal(arrival.after.at,"night");
  assert.equal(taken.after.hand,2);
  assert.equal(taken.plan.book,2);
  assert.ok(taken.recall.some(r=>r.kind==="reading"&&r.follow==="not_resumed"&&r.book===2));
  assert.deepEqual(reading.recall,[]);
  assert.equal(reading.after.activity,"reading");
  assert.equal(reading.status,"ok");
  await x.reopen(x.now-start);
  const l=x.l,frame=watch(l);
  assert.deepEqual(page(l.home,x.now+4).rows,turns.toReversed());
  assert.ok(!Object.hasOwn(l.lease.read(),"journal"));
  assert.ok(!Object.hasOwn(frame(),"trajectory"));
  const mark=()=>[l.next,structuredClone(l.habitat),l.energy.meter(x.now),l.lease.read()];
  const before=mark();
  const review=archive(l.home,x.now+60);
  assert.deepEqual(review.rows.map(e=>e.action),["move","rest","move","take","read"]);
  assert.equal(review.rows[0].situation.split(":").at(-1),"free");
  assert.ok(!JSON.stringify(review).includes("retrospect"));
  assert.deepEqual(mark(),before);
  assert.equal(l.energy.meter(x.now).calls,5);
}));

test("private recollections are not commands; rejected action, model timeout and budget stop remain distinct",()=>rehearsal(async x=>{
  await arrange(x,{action:"move",to:"shelf"},{action:"rest",wish:{text:secret,book:1}});
  const l=x.l;
  l.memo={text:secret};
  const [ref]=Object.keys(l.question(x.now).onMind);
  assert.ok(ref);
  const released=await attempt(x,"rest");
  assert.equal(released.recall[0].kind,"wish");
  assert.equal(released.recall[0].book,1);
  assert.ok(l.lingering[ref]);
  const rejected=await attempt(x,"take","book.10");
  assert.deepEqual([rejected.status,rejected.step,rejected.reason,rejected.plan],
    ["deferred","model","action",null]);
  l.respond=()=>({error:secret,cause:"timeout"});
  x.now=l.next;
  await l.decide(x.now,()=>x.now+44);
  const [failed]=page(l.home,x.now+45).rows;
  assert.deepEqual([failed.trigger,failed.reason,failed.plan,failed.step],["retry","timeout",null,"model"]);
  assert.equal(failed.after.revision,released.after.revision);
  x.now=midnight(x.now)-20;
  await l.decide(x.now);
  assert.equal(page(l.home,x.now).rows[0].status,"budget");
  assert.equal(l.energy.meter(x.now).calls,3);
  assert.ok(!readFileSync(l.journal.file).includes(Buffer.from(secret)));
  assert.ok(!JSON.stringify(page(l.home,x.now)).includes(secret));
}));

test("a legacy SQLite journal remains readable without schema rewrite; only one valid job receipt may settle it",t=>{
  const home=temp(t),file=join(home,NAME),db=new DatabaseSync(file);
  const plan={action:"brew"},start=now-100,end=start+48;
  const previous={at:start,action:"hug",status:"cancelled",detail:{phase:"prepare",cause:"withdrawn"}};
  const packet={step:"done",trigger:"timer",plan,end:start,sense:{actions:["rest"],skills:["pat"]},
    execution:{action:"brew",stage:"started",start,until:end}};
  try {
    db.exec(`CREATE TABLE rounds(id INTEGER PRIMARY KEY AUTOINCREMENT,started INTEGER NOT NULL,
      status TEXT NOT NULL,packet TEXT NOT NULL); CREATE INDEX cutoff ON rounds(started);
      CREATE TABLE plan_receipts(at INTEGER,action TEXT,status TEXT,phase TEXT,cause TEXT,
        PRIMARY KEY(at,action,status))`);
    db.prepare("INSERT INTO plan_receipts VALUES(?,?,?,?,?)").run(start,"hug","cancelled","prepare","withdrawn");
    const add=db.prepare("INSERT INTO rounds(id,started,status,packet) VALUES(?,?,?,?)");
    add.run(47,start-4,"ok",JSON.stringify(packet));
    add.run(48,now-2,"running",JSON.stringify({step:"reserve",trigger:"timer"}));
    add.run(49,now-TTL,"ok",JSON.stringify({step:"done",trigger:"timer"}));
  } finally {db.close();}
  const before=readFileSync(file);
  assert.deepEqual(page(home,now).rows.map(r=>r.status),["running","ok"]);
  assert.deepEqual(archive(home,now).receipts,[previous]);
  assert.deepEqual(readFileSync(file),before);
  const j=new Journal(home,now);
  assert(!j.witnessed(previous));
  assert.deepEqual(archive(home,now).receipts,[previous]);
  const job={key:47,id:"brew",start,end,status:"completed",at:end};
  for(const change of [{id:"music"},{start:start+1},{at:end-1},{at:end+1},{status:"started"}]){
    assert.equal(j.result({...job,...change}),false);
  }
  assert.ok(j.result(job));
  assert.ok(!j.result({...job,status:"cancelled"}));
  const l=actor();
  j.begin(l,now);
  assert.equal(j.key,50);
  j.finish(l,now,"budget");
  const rows=page(home,now).rows;
  assert.deepEqual(rows.map(r=>r.status),["budget","interrupted","ok"]);
  assert.equal(rows.at(-1).execution.stage,"completed");
  assert.equal(rows.at(-1).execution.at,end);
  assert.deepEqual(rows.at(-1).sense,packet.sense);
  assert.equal(readJournal(home,100,db=>db.prepare("SELECT count(*) AS n FROM rounds").get().n),3);
  j.adopt(51,{key:51,id:"brew",start,end});
  assert.ok(j.result({...job,key:51}));
  assert.deepEqual(page(home,now).rows,rows);
});
