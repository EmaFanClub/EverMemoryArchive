import {test} from "node:test";
import {residentNode} from "../server/identity.mjs";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {readMailbox,trajectoryReader} from "../server/trajectory.mjs";
import {explainLetter} from "../client/trajectory.mjs";

import {initial, liveStage, mergeHome, residentPose, homePose} from "../scene/entry.mjs";
import {household} from "../scene/household-state.mjs";
import {describe} from "../client/resident-feed.mjs";
test("a bedtime response uses the same clock on a late join and never moves the visitor",()=>{
  const s=initial(),t=1797696200;
  liveStage(s);
  const me=structuredClone(s.p);
  const home={v:1,night:false,rev:1,active:["sleep",t-100,t+150],glance:[t*1000,t*1000+26000,0],
    available:[],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]};
  const frame={status:"ready",activity:"resting",age:0,timing:{at:t+5},
    habitat:{v:1,at:"bed",hand:null,revision:2,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},home};
  assert.equal(mergeHome(s,{...frame,timing:{...frame.timing,seq:8}},residentPose),true);
  assert.match(describe(frame).detail,/继续原来的睡眠/);
  const other=initial();liveStage(other);
  const plain={...frame,home:{...home,glance:undefined},timing:{...frame.timing,seq:7}};
  assert.equal(mergeHome(other,plain,residentPose),true);
  assert.equal(homePose(other).night.slots[1].glance,undefined);
  assert.equal(mergeHome(other,{...frame,timing:{...frame.timing,seq:8}},residentPose),true);
  assert.equal(homePose(other).night.slots[1].glance.lift,1);
  mergeHome(other,plain,residentPose);
  assert.equal(homePose(other).night.slots[1].glance.lift,1);
  const view=time=>{s.now=s.house.receivedAt+time;return homePose(s).night.slots[1];};
  assert.equal(view(0).glance.lift,1);
  assert.equal(view(0).glance.up,5);
  assert.equal(view(21.1).glance,undefined);
  assert.equal(view(22).id,"sleep");
  assert.equal(household({...home,active:["meal",t-100,t+150]}).glance,undefined);
  assert.equal(household({...home,glance:[0,0,0]}).glance,undefined);
  assert.deepEqual(s.p,me);
});
const now=1766000000000;
const receipt={n:7,stage:"done",mode:"prompt",basis:"contact",attempts:1,size:2,queued:now,batched:now+260,
  session:now+271,submitted:now+300,returned:now+1300,posted:now+1310,closed:now+1320};
const sample={v:1,mode:"balanced",rows:[receipt],more:false,passive:"closed"};
test("passive perception has no queue, post, or read semantics; receipt survives a later open window",()=>{
 const r={n:9,basis:"contact",mode:"prompt",stage:"observed",size:null,attempts:0,queued:now};
 const row=readMailbox({...sample,passive:"open",rows:[{...r,author:"private",note:"secret"}]}).rows[0];
 assert.deepEqual(row,r);
 const receive=explainLetter(row);
 assert.match(receive.result,/旁路收到/);
 assert.doesNotMatch(receive.steps.join(""),/已读|已提交|已回复|已入队/);
 assert.equal(readMailbox({...sample,rows:[{...r,posted:now}]}),null);
 const result=explainLetter({...row,stage:"contextReturned",submitted:now+28000,returned:now+29500});
 assert.match(result.detail,/28.0 秒/);
 assert.match(result.steps[1],/先前的上下文/);
 assert.doesNotMatch(result.result,/回复|发送|已读/);
 assert.match(explainLetter({...r,stage:"contextFailed"}).result,/失败/);
 assert.equal(readMailbox({...sample,rows:[{...r,stage:"superseded"}]}),null);
});
test("inbox: projection drops content, account, routing keys and future metadata",()=>{
  const result=readMailbox({...sample,auth:"private",rows:[{...receipt,channel:"private",ref:"private",sender:"private",text:"private"}]});
  assert.deepEqual(result,sample);
  assert.equal(readMailbox({...sample,passive:"private"}),null);
  assert.equal(readMailbox({...sample,mode:"private"}),null);
  assert.equal(readMailbox({...sample,rows:[receipt,receipt]}),null);
  assert.equal(readMailbox(sample,7),null);
  assert.equal(readMailbox({...sample,rows:[{...receipt,basis:"private"}]}),null);
});
test("a bedside interruption is its own receipt, not a send or a retrofit",()=>{
  const row={...receipt,phone:now+750,posted:undefined};
  const data=readMailbox({...sample,rows:[row]});
  assert.match(explainLetter(data.rows[0]).steps.join(),/醒来拿起手机/);
  assert.match(explainLetter(data.rows[0]).result,/无发送回执/);
  assert.doesNotMatch(explainLetter(receipt).steps.join(),/手机/);
  assert.equal(readMailbox({...sample,rows:[{...row,phone:now-5}]}),null);
});
test("inbox: one ACK covers a batch, never receipt for every line, no inferred intent",()=>{
  const x=explainLetter(receipt);
  assert.match(x.result,/本批/);assert.equal(x.steps.length,7);
  assert.match(x.detail,/300 ms/);
  assert.match(explainLetter({...receipt,posted:undefined}).result,/无发送回执/);
  assert.match(explainLetter({...receipt,posted:undefined,stage:"submitted"}).result,/提交/);
  assert.doesNotMatch(JSON.stringify(x),/已读|理解|决定不回/);
});
test("inbox: fixed bridge; mode and cursor go only through stdin; invalid requests never launch",async()=>{
  const calls=[];
  const read=trajectoryReader("fixture",{launch:(exe,args,opts)=>{
    assert.equal(exe,"ssh");assert.equal(opts.shell,false);
    const p=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    let req="";
    p.stdin.on("data",chunk=>req+=chunk);
    p.stdin.on("end",()=>{
      calls.push({cmd:args.at(-1),req:JSON.parse(req)});
      p.stdout.end(JSON.stringify(sample));
      setImmediate(()=>p.emit("close",0));
    });return p;
  }});
  for(const k of ["prompt;cmd",-1,null,{},false,1.5])assert.equal(await read("inbox",k),null);
  assert.deepEqual(await read("inbox",20),sample);
  assert.deepEqual(await read("inbox","balanced"),sample);
  assert.equal(calls.length,2);assert.equal(calls[0].cmd,calls[1].cmd);
  assert.equal(calls[0].cmd,residentNode()+`inbox.mjs`);
  assert.deepEqual(calls.map(x=>x.req),[{before:20},{mode:"balanced"}]);
});

// Source checkout only: installed commands are standalone bundles. All files
// and SQLite records below are synthetic, never an account or live grant.
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync,
  readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runtime = new URL("../../../ema/runtime/",import.meta.url);
const resolver = new URL("../../../ema-world-room-hd0/tests/resolve.mjs",import.meta.url);
await import(resolver);
const {selection,receipts,report,replyStatus} = await import(new URL("actor/inbox.mjs",runtime));
const {sharedRoute} = await import(new URL("../src/cognition/shared-moments.ts",runtime));

function scratch(t) {
  const path=mkdtempSync(join(tmpdir(),"ema-inbox-test-"));
  t.after(()=>rmSync(path,{force:true,recursive:true}));
  return path;
}

test("native inspector: a bare source checkout has no actor grant and cannot change a mode",t=>{
  const home=scratch(t);
  const r=spawnSync(process.execPath,["--no-warnings","--import",resolver.href,
    fileURLToPath(new URL("actor/inbox.mjs",runtime))],{
    cwd:home,env:{...process.env,HOME:home,USERPROFILE:home},encoding:"utf8",
    input:'{"mode":"arrival"}',timeout:10000,windowsHide:true,shell:false});
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stderr,"");
  assert.deepEqual(JSON.parse(r.stdout),{unavailable:true});
  assert.deepEqual(readdirSync(home),[]);
});

test("native inbox: exact selection, private atomic mode, no alternate file or fallback identity",t=>{
  const path=scratch(t), inbox=join(path,"inbox.sqlite");
  for (const req of [[],null,{},true,{mode:"other"},{mode:"prompt",before:0},{before:"1"},
    {before:-1},{before:1.5},{before:true},{before:Number.MAX_SAFE_INTEGER+1},{before:0,actor:"other"}])
    assert.throws(()=>selection(req));
  assert.deepEqual(selection({before:20}),{before:20});
  for (const mode of ["prompt","arrival","balanced"])
    assert.deepEqual(selection({mode}),{mode,before:0});
  if (!process.getuid) {
    assert.throws(()=>report(path,{mode:"balanced"},now),/unbound/);
    assert.deepEqual(readdirSync(path),[]);
    return;
  }
  chmodSync(path,0o700);
  assert.deepEqual(report(path,{before:0},now),{v:1,mode:"prompt",rows:[],more:false});
  assert.deepEqual(readdirSync(path),[]);
  assert.equal(report(path,{mode:"arrival"},now).mode,"arrival");
  assert.equal(report(path,{before:0},now).mode,"arrival");
  assert.equal(lstatSync(inbox).mode & 0o077,0);
  assert.deepEqual(readdirSync(path),["inbox.sqlite"]);
  const bytes=readFileSync(inbox);
  chmodSync(inbox,0o644);
  assert.throws(()=>report(path,{mode:"prompt"},now));
  chmodSync(inbox,0o600);
  linkSync(inbox,join(path,"linked.sqlite"));
  assert.throws(()=>report(path,{mode:"prompt"},now));
  assert.deepEqual(readFileSync(inbox),bytes);
});

test("the same private inbox reads a legacy mode until an explicit edit, without changing another space",async t=>{
  const {inboxReport,inboxModeFor}=await import(new URL("../src/inbox-store.ts",runtime));
  const a=scratch(t), b=scratch(t), legacy=join(a,"inbox-mode.json");
  writeFileSync(legacy,'{"mode":"balanced"}',{mode:0o600});
  assert.equal(inboxReport(a,{before:0},now).mode,"balanced");
  assert.equal(existsSync(join(a,"inbox.sqlite")),false);
  assert.equal(inboxReport(a,{before:0,mode:"arrival"},now).mode,"arrival");
  assert.equal(readFileSync(legacy,"utf8"),'{"mode":"balanced"}');
  assert.equal(inboxModeFor(a),"arrival");
  assert.equal(inboxModeFor(b),"prompt");
  assert.deepEqual(readdirSync(b),[]);
  const db=new DatabaseSync(join(a,"inbox.sqlite"));
  try {
    db.exec("BEGIN EXCLUSIVE");
    assert.equal(inboxModeFor(a),"prompt");
    db.exec("ROLLBACK");
    db.prepare("INSERT INTO inbox(ref,queued,mode,basis,stage) VALUES('broken',?,'arrival','reply','?')").run(now);
    assert.throws(()=>inboxReport(a,{before:0,mode:"prompt"},now),/invalid receipt/);
    assert.equal(inboxModeFor(a),"arrival");
    db.exec("DELETE FROM inbox_mode");
    assert.equal(inboxModeFor(a),"prompt"); // A corrupt setting must not revive the old file.
  } finally { db.close(); }
});

test("native inbox: exclusive 30-day cutoff and row cursor, legacy phone column, no text or future fields",()=>{
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE inbox (ref TEXT PRIMARY KEY, queued INTEGER, mode TEXT, basis TEXT, "+
      "stage TEXT, size INTEGER, attempts INTEGER, batched INTEGER, session INTEGER, submitted INTEGER, "+
      "returned INTEGER, posted INTEGER, closed INTEGER, future TEXT)");
    const add=db.prepare("INSERT INTO inbox(ref,queued,mode,basis,stage,size,attempts,submitted,posted,future) "+
      "VALUES (?,?,'prompt','contact','done',1,1,?,?,'never-exported')");
    add.run("boundary",now-30*86400000,now,now);
    for(let i=0;i<22;i++) add.run("hidden-"+i,now-1000+i,now-200,now);
    const first=receipts(db,now), tail=receipts(db,now,first.rows.at(-1).n);
    assert.equal(first.more,true);
    assert.equal(first.rows.length,20);
    assert.equal(first.rows[0].n,23);
    assert.equal(tail.more,false);
    assert.deepEqual(tail.rows.map(x=>x.n),[3,2]);
    assert.ok(!("phone" in first.rows[0]));
    assert.doesNotMatch(JSON.stringify(first),/never-exported|hidden|future|ref/);
    db.exec("ALTER TABLE inbox ADD COLUMN phone INTEGER");
    db.prepare("UPDATE inbox SET phone=? WHERE rowid=23").run(now-100);
    const data=readMailbox({v:1,mode:"prompt",...receipts(db,now)});
    assert.equal(data.rows[0].phone,now-100);
    assert.equal(data.rows[1].phone,undefined);
    for(const change of ["mode='other'","basis='other'","stage='superseded'","phone='text'","attempts=-1","size=1.5"]) {
      db.exec("BEGIN; UPDATE inbox SET "+change+" WHERE rowid=23");
      assert.throws(()=>receipts(db,now),/invalid receipt/);
      db.exec("ROLLBACK");
    }
  } finally { db.close(); }
});

test("passive status: only a pinned one-peer route may distinguish open from closed",t=>{
  const root=scratch(t), directory=join(root,"personas","fixture"), dataDir=join(root,"worlds");
  mkdirSync(directory,{recursive:true});
  mkdirSync(dataDir);
  const actor="fixture",channel="qqbot:group:fixture",group="group",appId="app";
  const binding={persona:actor,directory,key:"a".repeat(64),source:"b".repeat(64),
    project:"default_project",space:"studio:chat"};
  const route=sharedRoute({world:"qqbot",channel,account:JSON.stringify([appId,group]),people:["peer","obs:user"]});
  const grant={v:1,actor,key:binding.key,source:binding.source,project:binding.project,
    space:binding.space,route,since:now-10};
  const qqbot={appId,defaultPersona:actor,observerGroups:[group],observerGroupMap:{[channel]:group},
    observerUserMap:{peer:"user",self:"bot"},observerBotUserId:"bot"};
  const pin={world:"qqbot",channelId:channel,allowRouteDrift:false};
  const cfg={world:{bindings:{qqbot:actor},dataDir,qqbot},activities:{personas:{[actor]:pin}}};
  const status=(at=now)=>replyStatus(binding,cfg,grant,at);
  assert.equal(status(),"unknown");
  const file=join(dataDir,"qqbot-world.sqlite"), db=new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE reply_windows(channel_id TEXT,expires_at INTEGER,next_seq INTEGER,max_seq INTEGER)");
    const insert=db.prepare("INSERT INTO reply_windows VALUES (?,?,?,?)");
    insert.run(channel,now+1,2,2);
    insert.run(channel,now+2000,3,2);
    insert.run("different",now+2000,1,3);
  } finally { db.close(); }
  const original=readFileSync(file);
  assert.equal(status(),"open");
  assert.equal(status(now+1),"closed");
  for (const patch of [{actor:"different"},{key:"other"},{route:"other"},{source:"other"},
                       {project:"other"},{space:"other"},{since:now+1}])
    assert.equal(replyStatus(binding,cfg,{...grant,...patch},now),"unknown");
  pin.allowRouteDrift=true;
  assert.equal(status(),"unknown");
  pin.allowRouteDrift=false;
  qqbot.observerUserMap.another="other";
  assert.equal(status(),"unknown");
  delete qqbot.observerUserMap.another;
  qqbot.observerGroups.push("other");
  assert.equal(status(),"unknown");
  qqbot.observerGroups.pop();
  cfg.world.dataDir=directory;
  assert.equal(status(),"unknown");
  assert.deepEqual(readFileSync(file),original);
});
