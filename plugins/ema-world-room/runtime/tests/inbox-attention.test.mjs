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
  assert.equal(readMailbox({...sample,rows:[{...receipt,phone:null}]}).rows[0].phone,undefined);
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
