// Temporary homes only: the reader sees the same committed rows as the actor.
import test from "node:test";
import assert from "node:assert/strict";
import {chmodSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,
  realpathSync,rmSync,symlinkSync,unlinkSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {withRoom} from "./presence-fixture.mjs";
import {fixture,fixtureHome} from "./fixture.mjs";
import {openStudio} from "./studio-peer.mjs";
import {installation,privateGrant} from "../actor/identity.mjs";
import {digest,save} from "../io.mjs";

const { actor:ACTOR, persona:PERSONA, state:STATE }=installation();
const {actorBinding}=await import("../../src/cognition/actor-turn.ts");
const {continuity:c,bindMemory,Journal}=await import("../actor/memory.mjs");
const {Room,fixtureBook}=await import("../hd0/reading.mjs");
const {begin}=await import("../hd0/dwelling.mjs");
const {archive}=await import("../actor/review-store.mjs");
const now=1_800_000_000,cutoff=now-72*3600;
const binding=home=>({persona:ACTOR,space:"studio:chat",source:digest(home)});
const recent=(home,at=now)=>c.readEpisodes(home,binding(home),at*1000);
function temp(t){
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),"ema-continuous-")));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
const host=home=>({home,pause:"",pendingLine:null,errors:0,next:now+100,
  habitat:{at:"desk",hand:null,revision:1},activity:"resting",dwelling:{current:null},
  view:{media:["phone","computer"],phone:"pocket",display:{home:{}}},
  history:[],memo:null,retrospect:{memories:[{at:now,feeling:"private impression"}]}});

// Seed historical formats and corrupt packets that today's writer cannot emit.
function seed(journal,rows){
  const db=journal.connect();
  try {
    db.exec("BEGIN");
    const add=db.prepare("INSERT INTO rounds(started,status,packet) VALUES(?,?,?)");
    for(const {started,status="ok",packet} of rows)
      add.run(started,status,typeof packet==="string"?packet:JSON.stringify(packet));
    db.exec("COMMIT");
  } finally {db.close();}
}

test("legacy instantaneous actions need a matching transition; receipts outrank the task result",t=>{
  const home=temp(t),j=new Journal(home,now);
  const before={at:"desk",revision:10,activity:"reading",hand:1,page:5};
  const after={...before,revision:11,page:6};
  const legacy=(action,change={},plan={})=>({started:now-5,
    packet:{step:"done",end:now,before,after,plan:{action,...plan},...change}});
  const at=now-12;
  const instant=(action,stage="applied",activity="resting")=>({started:at-1,status:"failed",
    packet:{trigger:"timer",step:"done",end:now,before:{activity,revision:1},plan:{action},
      execution:{action,stage,at,...(stage==="applied"?{revision:2}:{})}}});
  seed(j,[
    legacy("next"),legacy("move",{after:{...after,at:"bed"}},{to:"bed"}),
    legacy("take",{before:{...before,hand:null}},{book:1}),legacy("put",{after:{...after,hand:null}}),
    legacy("rest",{after:{...after,activity:"resting"}}),legacy("read",{before:{...before,activity:"resting"}}),
    legacy("next",{after:{...after,page:7}}),
    ...["read","attention","rest","open","wash"].map(action=>legacy(action)),
    legacy("take",{before:{...before,hand:null}},{book:2}),
    ...[{page:5},{page:8},{revision:12},{hand:true},{at:"bed"},{hand:2},{activity:"resting"}]
      .map(change=>legacy("next",{after:{...after,...change}})),
    ...[{step:"execute"},{end:now+1},{end:now-6},{turn:1},{execution:null},
      {execution:{stage:"started"}},{advancedSpread:false},{advancedSpread:1},{atCommit:null}]
      .map(change=>legacy("next",change)),
    instant("shelf","failed"),instant("next"),instant("read"),instant("read","applied","reading"),
    instant("rest","applied","reading"),instant("rest")
  ]);
  const {events}=recent(home);
  assert.deepEqual(events.map(e=>[e.action,e.outcome,e.startedAt,e.at]),[
    ...["shelf","turn_page","begin_reading","begin_rest"].map(a=>[a,a==="shelf"?"failed":"completed",at*1000,at*1000]),
    ...["turn_page","move","take_book","put_book","begin_rest","begin_reading","turn_page"]
      .map(a=>[a,"completed",now*1000,now*1000])
  ]);
  assert.ok(events.every(e=>e.world==="hd0"&&e.participant==="self"));
});

test("real two-page reader and later device travel preserve the witness at commit",t=>{
  const home=temp(t),l=host(home),j=new Journal(home,now);
  l.r=new Room({book:fixtureBook()});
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
  assert.deepEqual(recent(home,at+4).events.map(e=>e.action),["turn_page","turn_page","turn_page","begin_rest"]);
});

test("72h uses the terminal instant; corrupt leases and elapsed deadlines are not evidence",t=>{
  const home=temp(t),j=new Journal(home,now);
  const lease=(action,start,until,stage,at,change={})=>({started:start-10,
    packet:{step:"done",end:start,plan:{action},execution:{action,start,until,stage,at,...change}}});
  const wash=(end,change)=>lease("wash",end-31,end,"completed",end,change);
  seed(j,[
    lease("water_break",cutoff-18,cutoff,"completed",cutoff),
    lease("sleep",cutoff-43000,cutoff+200,"completed",cutoff+200),
    lease("music",now-200,now+40,"cancelled",now-191),
    lease("brew",now-10,now+38,"started"),
    {started:now-100,packet:'{"execution":'},
    ...[{action:"moveVase"},{at:now-80},{start:true},{at:now+1,until:now+1},
      {at:now-58,until:now-58},{stage:"failed"},{action:"constructor"}].map(change=>wash(now-59,change))
  ]);
  const first=recent(home);
  assert.equal(first.truncated,false);
  assert.deepEqual(first.events.map(e=>[e.id,e.action,e.startedAt,e.at,e.outcome]),[
    ["hd0:2","sleep",(cutoff-43000)*1000,(cutoff+200)*1000,"completed"],
    ["hd0:3","music",(now-200)*1000,(now-191)*1000,"cancelled"]
  ]);
  assert.deepEqual(recent(home,now+38).events,first.events);
  assert.ok(j.result({id:"brew",key:4,start:now-10,end:now+38,status:"completed",at:now+38}));
  assert.deepEqual(recent(home,now+37.999).events,first.events);
  assert.equal(recent(home,now+38).events.at(-1).id,"hd0:4");
  assert.deepEqual(recent(home,now+200).events.map(e=>e.action),["music","brew"]);

  seed(j,Array.from({length:4300},(_,i)=>wash(now-300-i)));
  const large=recent(home,now+300);
  assert.ok(large.truncated);
  assert.ok(large.events.length<=2048);
  assert.equal(new Set(large.events.map(e=>e.id)).size,large.events.length);
  assert.equal(large.events[0].at,(now-300-(large.events.length-3))*1000);
  assert.equal(large.events.at(-1).id,"hd0:4");
  assert.deepEqual(recent(home,now+73*3600).events,[]);
});

test("only canonical pair receipts survive a consumed retrospective; forged or replayed rows cannot accrue",()=>withRoom(async r=>{
  const {l}=r;
  const cases=[["read_with","completed","join_reading"],["listen_with","completed","join_listening"],
    ["sit_with","completed","sit_together"],["meal_with","completed","meal_together"],
    ["game_with","completed","join_game"],["read_with","failed","join_reading"],
    ["game_with","cancelled","join_game"],["game_with","unconfirmed"],["read_with","rejected"],["hug","completed"]];
  const expected=(at,action,outcome)=>({id:"room:"+at*1000+":"+action+":"+outcome,world:"room",
    action,at:at*1000,startedAt:at*1000,outcome,participant:outcome==="completed"?"together":"self"});
  const {home}=l;
  const accepted=[],scope={actor:ACTOR,space:"studio:chat",source:digest(home)};
  // A pre-ticket receipt keeps its original identity in the same archive.
  const prior=r.now-1;
  assert.ok(l.journal.witnessed({at:prior,action:"read_with",status:"completed"}));
  accepted.push({...scope,...expected(prior,"join_reading","completed")});
  const studio=await openStudio(l);
  for(const [i,[action,status,tag]] of cases.entries()){
    const at=r.at(i),ticket=digest("pair:"+i);
    await studio.onEvent({type:"record",ticket,action,status});
    if(tag)accepted.push({...scope,...expected(at,tag,status),id:"room:"+ticket});
  }
  assert.deepEqual(recent(home,r.now).events,accepted);
  const end=r.at(cases.length);
  const game=(status,ticket)=>studio.onEvent({type:"record",action:"game_with",status,ticket});
  for(const status of ["rejected","cancelled"]){
    for(const ticket of [digest(status+"1"),digest(status+"2")].sort()){
      await game(status,ticket);
      if(status==="cancelled")accepted.push({...scope,...expected(end,"join_game",status),id:"room:"+ticket});
    }
  }
  await game("completed","forged");
  assert.deepEqual(studio.frames,[]); // An untrusted ticket cannot be echoed or recorded.
  const refusal={at:end,action:"game_with",status:"rejected"};
  assert.deepEqual(archive(home,end).receipts.filter(e=>e.at===end&&e.status==="rejected"),[refusal,refusal]);
  l.retrospect.events=[];
  r.now++;
  for(const status of ["rejected","cancelled"])await game(status,digest(status+"1"));
  assert.deepEqual(l.retrospect.events,[]);
  assert.deepEqual(recent(home,r.now).events,accepted);
  const restored=recent(home,end+25*3600);
  assert.deepEqual(restored.events,accepted);
  assert.doesNotMatch(restored.slice(4096).text,/[0-9a-f]{64}/);
  assert.deepEqual(recent(home,end+72*3600).events,[]);
},{start:now}));

test("a Room receipt must commit before notifying a replaceable notebook",async()=>{
  const home=fixtureHome(),ticket=digest("confirmed"),calls=[];
  const req={action:"read_with",status:"completed",ticket};
  // Old writers could save a reflection without the corresponding journal row.
  const old=await fixture({home,now});
  old.retrospect.events.push({...req,at:now,source:"room",id:1});
  await old.close();
  const l=await fixture({home,now,memory:()=>({
    record(event){calls.push(event);throw Error("unavailable");}
  })});
  try {
    const studio=await openStudio(l);
    const send=()=>studio.onEvent({type:"record",...req});
    const lock=l.journal.connect();
    try {
      lock.exec("BEGIN IMMEDIATE");
      await send();
      assert.deepEqual(calls,[]);
    } finally {lock.close();}
    assert.deepEqual(recent(home).events,[]);
    assert.deepEqual(studio.frames,[]);
    await send();
    await send();
    assert.deepEqual(calls,[{source:"room",action:req.action,status:req.status,at:now,ticket}]);
    assert.equal(recent(home).events.length,1);
    assert.deepEqual(studio.frames,[]);
  } finally {await l.close();}
});

test("a bedside gesture needs a live sleep and the same token; only its receipt survives restart",()=>withRoom(async r=>{
  const {l}=r,token=randomUUID();
  const {until}=begin(l.body,"sleep",now);
  const act=(phase,at,key=token)=>c.gesture(l,key,phase,at);
  assert.equal(act("begin",now-1),false);
  assert.equal(act("begin",until-6),false);
  assert.equal(act("begin",now,"invalid"),false);
  assert.ok(act("begin",now));
  const scene={};
  c.respond_in_bed(l,scene,now);
  assert.deepEqual(scene,{glance:[now*1000,(now+26)*1000,0]});
  const first=c.body(l,now);
  assert.equal(first.current.activity,"phone");
  assert.match(first.events.find(e=>e.source==="bedside").text,/尚无发送回执/);
  assert.equal(act("posted",now+2),false);
  assert.equal(act("posted",now+3,randomUUID()),false);
  assert.ok(act("posted",now+3));
  assert.ok(act("end",now+4));
  assert.equal(act("posted",now+4),false);
  await r.reopen(5);
  const next=c.body(r.l,now+5);
  assert.equal(next.current.activity,"sleep");
  assert.equal(next.current.glance,undefined);
  const events=next.events.filter(e=>e.source==="bedside");
  assert.equal(events.length,1);
  assert.match(events[0].text,/。有发送回执/);
  assert.deepEqual(c.body(r.l,now+86406).events,[]);
},{start:now,bound:true}));

test("a granted reader sees committed rows only; a busy archive never blocks the live view",t=>{
  const root=temp(t),actor=join(root,PERSONA),home=join(root,STATE),ms=now*1000;
  const spaces=join(root,".local/share/ema/actor-spaces"),key=digest(actor),dir=join(spaces,key);
  for(const p of [actor,home,dir])mkdirSync(p,{mode:0o700,recursive:true});
  const grant=join(dir,"grant.json");
  const good={v:1,actor:ACTOR,space:"studio:chat",source:digest(home),project:"default_project",key};
  const authorize=()=>actorBinding(actor,good.project,good.space,spaces);
  assert.equal(authorize(),undefined);
  save(grant,good);
  const access=authorize();
  assert.ok(access);
  assert.equal(c.readEpisodes(home,access,ms),undefined);
  assert.ok(!existsSync(join(home,"trajectory.sqlite")));

  const l={...host(home),binding:access};
  l.memory=bindMemory(l);
  const j=new Journal(home,now);
  assert.ok(j.witnessed({action:"read_with",status:"completed",at:now}));
  save(grant,{...good,source:digest("other")});
  assert.equal(c.readEpisodes(home,authorize(),ms),undefined);
  assert.equal(privateGrant(home,root),null);
  save(grant,good);
  const query=()=>c.readEpisodes(home,access,ms);
  const original=readFileSync(j.file),first=query();
  assert.deepEqual(first.scope,{actor:ACTOR,space:good.space,source:good.source});
  assert.deepEqual(first.events.map(e=>e.action),["join_reading"]);
  assert.deepEqual(readFileSync(j.file),original);
  const db=j.connect();
  try {
    db.exec("BEGIN IMMEDIATE; DELETE FROM plan_receipts");
    assert.deepEqual(query().events,first.events);
    db.exec("ROLLBACK; BEGIN EXCLUSIVE");
    assert.equal(query(),undefined);
    const live=c.body(l,now);
    assert.equal(live.at,ms);
    assert.deepEqual(live.events.map(e=>e.text),["private impression"]);
  } finally {db.close();}
  const restored=query();
  assert.deepEqual(restored.events,first.events);
  assert.ok(!restored.slice(4096).text.includes("private impression"));
  if(typeof process.getuid==="function"){
    assert.deepEqual(privateGrant(home,root),[dir,{v:1,...first.scope}]);
    for(const [path,mode] of [[home,0o700],[j.file,0o600]]){
      chmodSync(path,mode|0o044);
      assert.equal(query(),undefined);
      chmodSync(path,mode);
    }
    const alias=join(root,"alias");
    symlinkSync(home,alias);
    assert.equal(recent(alias),undefined);
    assert.ok(lstatSync(alias).isSymbolicLink());
  }

  const history=archive(home,now);
  save(join(home,"resume.json"),{lingering:{w2:{kind:"wish",born:now,text:"fixture wish"}},
    memo:{at:now,text:"fixture note"},retrospect:{memories:[{turn:1,at:now,feeling:"fixture feeling"}]}});
  assert.deepEqual(archive(home,now),history);
  unlinkSync(grant);
  assert.deepEqual(archive(home,now),history);
  assert.equal(authorize(),undefined);
  assert.equal(privateGrant(home,root),null);
});
