import test from "node:test";
import {reviewTrajectory} from "../../src/cognition/trajectory-review.ts";
import {ActorStore} from "../../src/actor-store.ts";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";
import {fixture} from "./fixture.mjs";
import {read} from "../io.mjs";
import {midnight} from "../actor/energy.mjs";
import { installation } from "../actor/identity.mjs";

const { state:STATE }=installation();

const {Journal,NAME,TTL,page,readJournal}=await import("../actor/memory.mjs");
const {archive,project,studio}=await import("../actor/review-store.mjs");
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
  onMind:{w2:{wish:secret,book:1}},nearbySkills:["sofa","lamp_off",secret],touches:["pat",secret],
  nearbyChanges:[{object:"lamp",count:1,via:["experience",secret]},{object:secret,count:1}]});

test("one durable turn, independent ambient cursor, bounded context and late idempotent evidence",t=>{
  const home=temp(t),l=actor(),j=new Journal(home,now);
  assert.deepEqual(page(home,now),{v:1,rows:[],more:false});
  j.safe(j.begin,l,now);
  const key=j.key;
  j.safe(j.offered,l,offer(l));
  const [running]=page(home,now).rows;
  assert.equal(running.step,"model");
  assert.deepEqual(running.sense.actions,["move","rest"]);
  assert.deepEqual(running.sense.near,[{book:2,zone:"shelf",take:true}]);
  assert.deepEqual(running.sense.changes,[{kind:"missing",zone:"night",book:2}]);
  assert.deepEqual(running.sense.ambient,[{object:"lamp",count:1,via:["experience"]}]);
  assert.deepEqual(running.sense.skills,["sofa","lamp_off","pat"]);
  const ambient=j.fork();
  ambient.begin(l,now,"ambient");
  ambient.finish(l,now+1,"expired");
  assert.equal(j.key,key);
  assert.deepEqual(page(home,now+1).rows.map(x=>x.status),["expired","running"]);

  j.context({included:["shared","continuous",secret],shared:[
    {ref:3,state:"accepted",period:"during",body:secret},{ref:true,state:"offered",period:"past"},
    {ref:2**48,state:"offered",period:"past"}]});
  j.selected({action:"rest",seconds:90,focus:"glance",publicLine:secret,skill:secret,note:secret});
  const medium={via:"computer",started:now};
  j.openDevice({...medium,body:secret});
  j.reviewed({events:[{action:"hug",source:"room",status:"cancelled",at:now-1,used:true,body:secret}],
    feeling:true,wish:true,wishes:[1,secret],private:secret});
  l.habitat.revision++;
  j.executed(l,{action:"rest",stage:"applied",at:now,revision:l.habitat.revision});
  j.finish(l,now+1,"ok");
  assert.equal(j.key,null);
  assert.ok(j.shown(key,now+1));
  assert.ok(!j.shown(key,now+2));
  assert.ok(!j.shown(key,now+2,secret));
  assert.ok(j.shown(key,now+2,"displayed"));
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
  assert.equal(row.displayed,now+2);
  assert.ok(!JSON.stringify(row).includes(secret));
  assert.ok(!readFileSync(j.file).includes(Buffer.from(secret)));
});

test("a World lease survives a restart before the answer and settles once on its original row",async()=>{
  const l=await fixture({now});
  try {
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
  } finally { await l.close(); }
});

test("restart interrupts only unfinished rows; 23 records page once and expire on the strict 30-day cutoff",t=>{
  const home=temp(t),l=actor(),j=new Journal(home,now);
  for(let i=0;i<23;i++){
    j.begin(l,now+i);
    j.offered(l,offer(l));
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
  const view=(patch,t=now+8)=>project(1,now,{...p,...patch},t);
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
    j.begin(l,now,trigger);
    j.offered(l,{...offer(l),allowed:["move","take","read"]});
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
  const row=project(9,now,{...invitation,trigger:"timer",topic:secret,
    review:{feeling:true,prior:2,effect:"echo",events:[
      {action:"hug",used:true,at:now-10},{action:secret,used:false,at:now-2}]}});
  assert.equal(row.experiencedAt,now-10);
  assert.equal(row.ref,2);
  assert.equal(row.effect,"echo");
  assert.deepEqual(row.considered,["hug"]);
  assert.ok(!JSON.stringify(row).includes(secret));
});

test("authored studio OS only: exclude traces, cross-space messages, duplicate and ambiguous timestamps",t=>{
  const actor="offline",at=new Date((now-120)*1000).toISOString();
  const user={at,world:"studio",channel:"studio:chat",role:"user",speaker:"player",
    senderId:"player",os:secret,text:secret};
  const reply={at,world:"studio",channel:"studio:chat",role:"companion",speaker:actor,
    os:"还记得那段旋律",text:secret,thinkingChunks:[secret]};
  const read=(messages,personaId=actor)=>studio({scan(visit){messages.forEach(visit);return {personaId};}},now,actor);
  assert.deepEqual(read([reply]),[]);
  assert.deepEqual(read([user,reply],"other"),[]);
  for(const change of [{channel:"group"},{speaker:"other"},{role:"user"},{world:"remote"},{os:null},
      {os:"短"},{os:"字".repeat(241)},{at:at.slice(0,-1)},{at:"2025-02-30T00:00:00Z"},
      {at:new Date((now+1)*1000).toISOString()},{at:new Date((now-121)*1000).toISOString()}]){
    assert.deepEqual(read([user,{...reply,...change}]),[]);
  }
  assert.deepEqual(read([{...user,senderId:"unknown"},reply]),[]);
  assert.deepEqual(read([user,reply,user,reply]),[
    {turn:(now-120)*1000,at:now-120,kind:"os",body:reply.os}
  ]);
  const dir=join(temp(t),actor);
  mkdirSync(dir);
  const store=new ActorStore(dir);
  const messages=[];
  for(let i=0;i<802;i++){
    const when=new Date(Date.parse(at)+i).toISOString();
    messages.push({...user,id:"u"+i,at:when},{...reply,id:"c"+i,at:when});
  }
  messages.push({...user,id:"duplicate-u"},{...reply,id:"duplicate-c",os:secret});
  store.reset({personaId:actor,agentId:"test",title:"fixture",updatedAt:at,resetId:"test",messages});
  const rows=studio(store,now,actor);
  assert.equal(rows.length,800);
  assert.equal(rows[0].turn,Date.parse(at)+2);
  assert(!JSON.stringify(rows).includes(secret));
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

async function rehearsal(run){
  const x={now:1797573934};
  const clock=()=>x.now;
  x.l=await fixture({now:x.now,clock});
  const home=x.l.home;
  x.reboot=async()=>{
    await x.l.close();
    x.l=await fixture({home,now:x.now,clock});
  };
  x.act=async(action,extra={})=>{
    x.now+=61;
    const l=x.l;
    await l.perform({action,seconds:180,revision:l.habitat.revision,...extra},x.now);
    l.persist();
    l.emit(x.now);
  };
  x.attempt=async(action,extra={})=>{
    const l=x.l,offers=[];
    x.now=Math.max(x.now+61,l.next);
    l.respond=async view=>{
      offers.push(l.turn.q);
      const suffix=extra.to??extra.index;
      const receipt=await view.act(suffix==null?action:action+"."+suffix);
      const usage={cache_write:70,cache_read:21,output:4};
      return receipt.stage==="rejected" ? {error:"action",usage} : {usage};
    };
    await l.decide(x.now,()=>x.now+2);
    assert.equal(offers.length,1);
    const [row]=page(home,x.now+2).rows;
    assert.deepEqual(row.sense.actions,offers[0].allowed);
    assert.deepEqual(row.sense.near,offers[0].habitat.near.map(i=>({book:i.id,take:i.canTake,zone:i.zone})));
    return row;
  };
  try {await run(x);}
  finally {await x.l.close();}
}

test("return to a moved book: the journal sees only local discovery and never drives a choice",()=>rehearsal(async x=>{
  await x.act("move",{to:"shelf"});
  await x.act("take",{index:2});
  await x.act("read",{to:"bed"});
  for(let i=0;i<10;i++)await x.l.tick(++x.now,1,()=>x.now);
  await x.act("move",{to:"night"});
  await x.act("put");
  await x.act("move",{to:"desk"});
  const {revision,layout}=x.l.habitat;
  await x.l.move_book({revision,layout,book:2,source:"night",dest:"sofa"},x.now);
  assert.deepEqual(page(x.l.home,x.now).rows,[]);
  const a=await x.attempt("move",{to:"night"});
  assert.deepEqual(a.sense.changes,[]);
  assert.equal(a.after.at,"night");
  const b=await x.attempt("rest");
  assert.deepEqual(b.sense.changes,[{kind:"missing",book:2,zone:"night"}]);
  const c=await x.attempt("move",{to:"sofaWindow"});
  assert.deepEqual(c.sense.changes,[]);
  const d=await x.attempt("take",{index:2});
  assert.deepEqual(d.sense.changes,[{kind:"familiar",book:2,zone:"sofa"}]);
  assert.equal(d.after.hand,2);
  assert.equal(d.plan.book,2);
  assert.ok(d.recall.some(r=>r.kind==="reading"&&r.follow==="not_resumed"&&r.book===2));
  const e=await x.attempt("read");
  assert.deepEqual(e.recall,[]);
  assert.equal(e.after.activity,"reading");
  assert.equal(e.status,"ok");
  await x.reboot();
  const l=x.l;
  assert.deepEqual(page(l.home,x.now+4).rows,[e,d,c,b,a]);
  assert.ok(!Object.hasOwn(read(l.store),"journal"));
  assert.ok(!Object.hasOwn(read(l.out),"trajectory"));
  const mark=()=>[l.next,structuredClone(l.habitat),l.energy.meter(x.now),readFileSync(l.store)];
  const before=mark();
  const review=archive(l.home,x.now+60);
  assert.deepEqual(review.rows.map(e=>e.action),["move","rest","move","take","read"]);
  assert.equal(review.rows[0].situation.split(":").at(-1),"free");
  assert.ok(!JSON.stringify(review).includes("retrospect"));
  assert.deepEqual(mark(),before);
  assert.equal(l.energy.meter(x.now).calls,5);
}));

test("private recollections are not commands; rejected action, model timeout and budget stop remain distinct",()=>rehearsal(async x=>{
  await x.act("move",{to:"shelf"});
  await x.act("rest",{wish:{text:secret,book:1}});
  const l=x.l;
  l.memo={text:secret};
  const [ref]=Object.keys(l.question(x.now).onMind);
  assert.ok(ref);
  const released=await x.attempt("rest");
  assert.equal(released.recall[0].kind,"wish");
  assert.equal(released.recall[0].book,1);
  assert.ok(l.lingering[ref]);
  const rejected=await x.attempt("take",{index:10});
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
  const packet={step:"done",trigger:"timer",plan,end:start,
    execution:{action:"brew",stage:"started",start,until:end}};
  try {
    db.exec(`CREATE TABLE rounds(id INTEGER PRIMARY KEY AUTOINCREMENT,started INTEGER NOT NULL,
      status TEXT NOT NULL,packet TEXT NOT NULL); CREATE INDEX cutoff ON rounds(started)`);
    const add=db.prepare("INSERT INTO rounds(id,started,status,packet) VALUES(?,?,?,?)");
    add.run(47,start-4,"ok",JSON.stringify(packet));
    add.run(48,now-2,"running",JSON.stringify({step:"reserve",trigger:"timer"}));
    add.run(49,now-TTL,"ok",JSON.stringify({step:"done",trigger:"timer"}));
  } finally {db.close();}
  const before=readFileSync(file);
  assert.deepEqual(page(home,now).rows.map(r=>r.status),["running","ok"]);
  assert.deepEqual(readFileSync(file),before);
  const j=new Journal(home,now);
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
  assert.equal(readJournal(home,100,db=>db.prepare("SELECT count(*) AS n FROM rounds").get().n),3);
  j.adopt(51,{key:51,id:"brew",start,end});
  assert.ok(j.result({...job,key:51}));
  assert.deepEqual(page(home,now).rows,rows);
});
