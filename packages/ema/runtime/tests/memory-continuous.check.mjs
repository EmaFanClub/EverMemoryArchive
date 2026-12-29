// Fixture journals only. The reader, sidecar and grant checks never open an
// installed home, call a model or contact another process.
import test from "node:test";
import assert from "node:assert/strict";
import {chmodSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,
  realpathSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {tmpdir} from "node:os";
import {join} from "node:path";
import "./resolve.mjs";
import { installation } from "../actor/identity.mjs";
import {digest,read,save} from "../io.mjs";

const { actor:ACTOR, persona:PERSONA, state:STATE }=installation();

const {continuity:c,reflection:r,Journal,readJournal}=await import("../actor/memory.mjs");
const {Room,fixtureBook}=await import("../hd0/reading.mjs");
const {archive}=await import("../actor/review-store.mjs");
const now=1_800_000_000,cutoff=now-c.EVENT_WINDOW;
const binding={v:1,actor:ACTOR,space:"studio:chat",source:digest("fixture")};
const round=(id,started,packet,status="ok")=>({id,started,status,packet:JSON.stringify(packet)});
function temp(t){
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),"ema-continuous-")));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
const host=home=>({home,pause:"",pendingLine:null,errors:0,next:now+100,
  habitat:{at:"desk",hand:null,revision:1},activity:"resting",dwelling:{current:null},
  view:{media:["phone","computer"],phone:"pocket",display:{home:{}}},
  history:[],memo:null,retrospect:{memories:[{at:now,feeling:"not-for-the-sidecar"}]}});

const instant=(action,at=now,outcome="completed")=>[{id:"hd0:1",world:"hd0",participant:"self",
  startedAt:at*1000,at:at*1000,action,outcome}];

test("legacy instantaneous actions need a matching state transition, not just a plan",()=>{
  const before={at:"desk",revision:10,activity:"reading",hand:1,page:5};
  const after={...before,revision:11,page:6};
  function observe(action="next",changes={},plan={}){
    const p={step:"done",end:now,before,after,plan:{action,...plan},...changes};
    return c.timeline([round(1,now-5,p)],{},now,binding).events;
  }
  assert.deepEqual(observe(),instant("turn_page"));
  assert.deepEqual(observe("move",{after:{...after,at:"bed"}},{to:"bed"}),instant("move"));
  assert.deepEqual(observe("take",{before:{...before,hand:null}},{book:1}),instant("take_book"));
  assert.deepEqual(observe("put",{after:{...after,hand:null}}),instant("put_book"));
  assert.deepEqual(observe("rest",{after:{...after,activity:"resting"}}),instant("begin_rest"));
  assert.deepEqual(observe("read",{before:{...before,activity:"resting"}}),instant("begin_reading"));
  for(const action of ["read","attention","rest","open","wash"])assert.deepEqual(observe(action),[]);
  assert.deepEqual(observe("take",{before:{...before,hand:null}},{book:2}),[]);
  assert.deepEqual(observe("next",{after:{...after,page:7}}),instant("turn_page"));
  for(const change of [{page:5},{page:8},{revision:12},{hand:true},{at:"bed"},{hand:2},{activity:"resting"}])
    assert.deepEqual(observe("next",{after:{...after,...change}}),[]);
  for(const change of [{step:"execute"},{end:now+1},{end:now-6},{turn:1},{execution:null},
      {execution:{stage:"started"}},{advancedSpread:false},{advancedSpread:1},{atCommit:null}])
    assert.deepEqual(observe("next",change),[]);
});

test("instant World receipts use their own time and outcome, not the end of the task",()=>{
  const before={activity:"resting",revision:1},at=now-12;
  function events(action,stage="applied",activity=before.activity){
    const packet={trigger:"timer",step:"done",end:now,before:{...before,activity},plan:{action},
      execution:{action,stage,at,...(stage==="applied"?{revision:2}:{})}};
    return c.timeline([round(1,at-1,packet,"failed")],{},now,binding).events;
  }
  assert.deepEqual(events("shelf","failed"),instant("shelf",at,"failed"));
  assert.deepEqual(events("next"),instant("turn_page",at));
  assert.deepEqual(events("read"),instant("begin_reading",at));
  assert.deepEqual(events("read","applied","reading"),[]);
  assert.deepEqual(events("rest","applied","reading"),instant("begin_rest",at));
  assert.deepEqual(events("rest"),[]);
});

test("real two-page reader and later device travel preserve the witness at commit",t=>{
  const home=temp(t),l=host(home),j=new Journal(home,now);
  l.r=new Room(join(home,"books"),{book:fixtureBook()});
  l.habitat.at="sofaInner";
  let at=now;
  for(const state of ["reading","reading","resting"]){
    l.activity=state;
    j.begin(l,at);
    j.selected({action:"next"});
    assert.ok(l.r.turn(1));
    l.activity="reading";
    l.habitat.revision++;
    j.executed(l,{action:"next",stage:"applied",at,revision:l.habitat.revision});
    j.finish(l,at+1,"ok");
    at+=10;
  }
  j.begin(l,at);
  const key=j.key,device={via:"computer",started:at};
  j.selected({action:"rest"});
  j.openDevice(device);
  l.activity="resting";
  l.habitat.revision++;
  j.executed(l,{action:"rest",stage:"applied",at,revision:l.habitat.revision});
  j.finish(l,at+1,"ok");
  l.habitat.at="desk";
  l.habitat.revision++;
  j.access(key,{...device,taken:at+2});
  j.access(key,{...device,taken:at+2,opened:at+3});
  readJournal(home,0,db=>{
    const rows=db.prepare("SELECT id,started,status,packet FROM rounds WHERE status='ok' ORDER BY id").iterate();
    assert.deepEqual(c.timeline(rows,{},at+4,binding).events.map(e=>e.action),
      ["turn_page","turn_page","turn_page","begin_rest"]);
  });
});

// Both the projection and the on-disk publisher see these same four jobs.
const jobs=[
  {action:"water_break",start:cutoff-18,until:cutoff,stage:"completed",at:cutoff},
  {action:"sleep",start:cutoff-43000,until:cutoff+200,stage:"completed",at:cutoff+200},
  {action:"music",start:now-200,until:now+40,stage:"cancelled",at:now-191},
  {action:"brew",start:now-10,until:now+38,stage:"started"}
];
function lease(id,job,change={}){
  return round(id,job.start-10,{step:"done",end:job.start,plan:{action:job.action},execution:{...job,...change}});
}

test("72h is measured at terminal receipt; corrupt leases fail closed and the newest 2048 survive",()=>{
  const rows=jobs.map((job,i)=>lease(i+1,job));
  rows.push({id:5,started:now-100,status:"ok",packet:'{"execution":'});
  const wash=at=>({action:"wash",start:at-31,until:at,stage:"completed",at});
  for(const change of [{action:"moveVase"},{at:now-80},{start:true},{at:now+1,until:now+1},
      {at:now-58,until:now-58},{stage:"failed"},{action:"constructor"}]){
    rows.push(lease(rows.length+1,wash(now-59),change));
  }
  const data=c.timeline(rows,{memories:[{feeling:"private"}]},now,binding);
  assert.deepEqual(data,{...binding,asOf:now*1000,truncated:false,events:[
    {id:"hd0:2",world:"hd0",action:"sleep",participant:"self",startedAt:(cutoff-43000)*1000,
      at:(cutoff+200)*1000,outcome:"completed"},
    {id:"hd0:3",world:"hd0",action:"music",participant:"self",startedAt:(now-200)*1000,
      at:(now-191)*1000,outcome:"cancelled"}
  ]});
  // More than two batches: exercise the bounded streaming compaction.
  for(let i=0;i<4300;i++)rows.push(lease(rows.length+1,wash(now-300-i)));
  rows.push(lease(4,jobs[3],{stage:"completed",at:now+38}));
  const large=c.timeline(rows,{},now+300,binding,data);
  assert.ok(large.truncated);
  assert.equal(large.events.length,2048);
  assert.equal(new Set(large.events.map(e=>e.id)).size,2048);
  assert.equal(large.events[0].at,(now-300-2045)*1000);
  assert.equal(large.events.at(-1).id,"hd0:4");
  assert.ok(Buffer.byteLength(JSON.stringify(large))<c.EVENT_BYTES);
  assert.deepEqual(c.timeline(rows,{},now+73*3600,binding,large).events,[]);
});

test("only canonical pair receipts survive a consumed retrospective; forged or replayed rows cannot accrue",t=>{
  const cases=[["read_with","completed","join_reading"],["listen_with","completed","join_listening"],
    ["sit_with","completed","sit_together"],["meal_with","completed","meal_together"],
    ["game_with","completed","join_game"],["read_with","failed","join_reading"],
    ["game_with","cancelled","join_game"],["game_with","unconfirmed"],["read_with","rejected"],["hug","completed"]];
  const expected=(at,action,outcome)=>({id:"room:"+at*1000+":"+action+":"+outcome,world:"room",
    action,at:at*1000,startedAt:at*1000,outcome,participant:outcome==="completed"?"together":"self"});
  const accepted=[],home=temp(t),side=join(home,"episodes.json");
  const l={...host(home),journal:new Journal(home,now),retrospect:r.clean({},now),active:()=>true,
    binding:{...binding,persona:ACTOR,privateDir:home}};
  l.persist=()=>assert.ok(c.publish(l,now));
  for(const [i,[action,status,tag]] of cases.entries()){
    const at=now-10+i;
    assert.ok(r.outcome(l,{op:"outcome",action,status,at},now).ok);
    if(tag)accepted.push(expected(at,tag,status));
    assert.deepEqual(read(side).events,accepted);
  }
  const old=read(side),fake=expected(now-50,"join_game","completed");
  old.events.push(accepted[0],{...fake,text:"not a receipt"},{...fake,participant:"self"},
    {...fake,id:"room:forged"},{...fake,startedAt:fake.at-1},expected(now-80,"join_reading","rejected"),
    expected(now-40,"read_book","completed"),expected(now+1,"join_reading","completed"),
    expected(now-80,"join_game","unconfirmed"),{...fake,id:"life:9",world:"life"});
  assert.deepEqual(c.timeline([],{},now+25*3600,binding,old).events,accepted);
  assert.deepEqual(c.timeline([],{},now+72*3600,binding,old).events,[]);
  assert.equal(c.timeline([],{},now,binding,{...old,source:"other"}),null);
  assert.deepEqual(c.timeline([],{},now,binding,{...old,extra:true}).events,[]);

  // Separate attempts can end in the same second. Refusals are not experiences.
  const game=(status,ticket,at=now)=>r.outcome(l,{op:"outcome",action:"game_with",status,ticket,at},at);
  const paired=[...accepted];
  for(const status of ["rejected","cancelled"]){
    for(const ticket of [digest(status+"1"),digest(status+"2")].sort()){
      assert.deepEqual(game(status,ticket),{ok:true},status);
      if(status==="cancelled")paired.push({...expected(now,"join_game",status),id:"room:"+ticket});
    }
  }
  const refusal={at:now,action:"game_with",status:"rejected"};
  assert.deepEqual(archive(home,now).receipts.filter(e=>e.at===now&&e.status==="rejected"),[refusal,refusal]);
  assert.deepEqual(read(side).events,paired);
  assert.deepEqual(c.timeline([],{},now+1,binding,read(side)).events,accepted);
  l.retrospect=r.clean({},now+1);
  for(const status of ["rejected","cancelled"])assert.equal(game(status,digest(status+"1"),now+1).reason,"stale");
  unlinkSync(side);
  assert.ok(c.publish(l,now+1));
  assert.deepEqual(read(side).events,paired);
});

test("private bedside interruption, displayed text and shared starts have bounded independent lifetimes",()=>{
  const l=host("fixture");
  l.dwelling.current={id:"sleep",start:now-60,end:now+600};
  l.glance={begin:now*1000-1000,until:now*1000+9000,posted:0,end:now+600,token:randomUUID()};
  l.retrospect.events=[
    {source:"room",at:now-8,status:"completed",action:"read_with"},
    {source:"room",at:now-7,status:"completed",action:"invite"},
    {source:"room",at:now-6,status:"unconfirmed",action:"game_with"}
  ];
  const first=c.snapshot(l,now*1000,[],"first");
  assert.equal(first.current.activity,"phone");
  assert.equal(first.events.filter(e=>e.kind==="together").length,1);
  assert.match(first.events.find(e=>e.source==="bedside").text,/尚无发送回执/);
  l.glance.posted=now*1000;
  let next=c.snapshot(l,now*1000,first.events);
  assert.match(next.events.find(e=>e.source==="bedside").text,/。有发送回执/);
  l.glance=null;
  l.dwelling.current=null;
  for(let i=1;i<=5;i++)next=c.snapshot(l,(now+i)*1000,next.events,"caption "+i);
  assert.equal(next.events.filter(e=>e.source==="bedside").length,1);
  assert.deepEqual(next.events.filter(e=>e.kind==="displayed").map(e=>e.text),
    ["caption 2","caption 3","caption 4","caption 5"]);
  assert.deepEqual(c.snapshot(l,(now+86406)*1000,next.events).events,[]);
});

test("only an owned, bound private space receives projections; busy journal never blocks the live view",
  {skip:typeof process.getuid!=="function"},t=>{
  const root=temp(t),actor=join(root,PERSONA),home=join(root,STATE);
  const key=digest(actor),dir=join(root,".local/share/ema/actor-spaces",key);
  const main=join(dir,"experience.json"),side=join(dir,"episodes.json"),grant=join(dir,"grant.json");
  const bound={...binding,source:digest(home)},good={...bound,key,project:"default_project"};
  for(const p of [actor,home,dir])mkdirSync(p,{mode:0o700,recursive:true});
  const l=host(home),j=new Journal(home,now);
  const publish=at=>c.publish(l,at,null,root);
  let waiting;
  for(const {action,start,until,stage,at} of jobs){
    j.begin(l,start-10);
    j.selected({action});
    const job={id:action,key:j.key,start,end:until};
    l.dwelling.current=job;
    j.executed(l,{action,stage:"started",start,until});
    j.finish(l,start,"ok");
    l.dwelling.current=null;
    if(stage==="started")waiting=job;
    else j.result({...job,status:stage,at});
  }
  const original=readFileSync(j.file);
  assert.ok(!publish(now));
  save(grant,{...good,source:"wrong"});
  assert.ok(!publish(now)&&!existsSync(side));
  save(grant,good);
  assert.deepEqual(c.projection(home,root),[main,bound]);
  for(const [path,mode] of [[home,0o700],[j.file,0o600]]){
    chmodSync(path,mode|0o044);
    assert.ok(publish(now)&&!existsSync(side));
    chmodSync(path,mode);
  }
  assert.ok(publish(now));
  assert.ok(readFileSync(main,"utf8").includes("not-for-the-sidecar"));
  assert.ok(!readFileSync(side,"utf8").includes("not-for-the-sidecar"));
  assert.deepEqual(read(side).events.map(e=>e.id),["hd0:2","hd0:3"]);
  assert.equal(lstatSync(side).mode&0o077,0);
  const saved=readFileSync(side);
  assert.ok(publish(now+1));
  assert.deepEqual(readFileSync(side),saved);
  assert.deepEqual(readFileSync(j.file),original);
  j.result({...waiting,status:"completed",at:waiting.end});
  const db=j.connect();
  try {
    db.exec("BEGIN EXCLUSIVE");
    assert.ok(publish(now+60));
    assert.deepEqual(readFileSync(side),saved);
    assert.equal(read(main).at,(now+60)*1000);
  } finally {db.close();}
  assert.ok(publish(now+61));
  assert.deepEqual(read(side).events.map(e=>e.id),["hd0:2","hd0:3","hd0:4"]);
  l.retrospect=r.clean({},now+61);
  l.persist=()=>publish(now+61);
  assert.ok(r.outcome(l,{op:"outcome",action:"read_with",status:"completed",at:now+60},now+61).ok);
  assert.equal(read(side).events.at(-1).action,"join_reading");
  l.retrospect=r.clean({},now+210);
  assert.ok(publish(now+210));
  assert.deepEqual(read(side).events.map(e=>e.action),["music","brew","join_reading"]);
  unlinkSync(side);
  symlinkSync(main,side);
  assert.ok(publish(now+260));
  assert.ok(lstatSync(side).isSymbolicLink());
  unlinkSync(side);
  assert.ok(publish(now+261));
  assert.deepEqual(read(side).events.map(e=>e.action),["music","brew"]);
  const gesture=join(dir,"response-gesture.json"),ms=now*1000;
  l.dwelling.current={id:"sleep",start:now-60,end:now+600};
  const g={begin:ms-1000,until:ms+9000,posted:0,end:now+600,token:randomUUID()};
  for(const bad of [{end:g.end-1},{begin:ms+1},{posted:ms+1},{token:"invalid"},{extra:true},{until:ms+5}]){
    save(gesture,{...g,...bad});
    assert.equal(c.response(l,ms,root),null);
  }
  save(gesture,g);
  const scene={};
  assert.ok(c.respond_in_bed(l,scene,now,root));
  assert.deepEqual(scene,{glance:[g.begin,g.until,0]});
  assert.ok(!c.respond_in_bed(l,scene,now,root));
  assert.ok(c.respond_in_bed(l,{},now+10,root));
  const history=archive(home,now);
  save(join(home,"resume.json"),{lingering:{w2:{kind:"wish",born:now,text:"fixture wish"}},
    memo:{at:now,text:"fixture note"},retrospect:{memories:[{turn:1,at:now,feeling:"fixture feeling"}]}});
  assert.deepEqual(archive(home,now),history);
  unlinkSync(grant);
  assert.deepEqual(archive(home,now),history);
  assert.ok(!publish(now+400));
  save(grant,good);
  writeFileSync(side,"{");
  assert.ok(publish(now+500));
  assert.equal(readFileSync(side,"utf8"),"{");
  unlinkSync(side);
  assert.ok(publish(now+73*3600));
  assert.deepEqual(read(side).events,[]);
});
