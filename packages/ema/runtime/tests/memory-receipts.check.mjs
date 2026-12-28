import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { T, usage, withRoom } from "./presence-fixture.mjs";
import { digest, read } from "../io.mjs";
const { archive, project } = await import("../actor/review-store.mjs");
const { finish } = await import("../hd0/dwelling.mjs");
const { readTrajectory } = await import("../../../../scripts/expression/room/server/trajectory.mjs");
const { explain } = await import("../../../../scripts/expression/room/client/trajectory.mjs");

const roomRows=r=>readTrajectory(r.batch(r.now-T)).rows.reverse();
const history=r=>archive(r.l.home,r.now).rows.map(x=>[x.action,x.result]);

// Use the managed host path in an isolated fixture, including the real
// throttled writer. No installed private space is opened.
function bind(l){
  const privateDir=join(l.home,"private");
  mkdirSync(privateDir,{mode:0o700});
  l.binding={persona:"fixture",space:"studio:chat",source:digest(l.home),privateDir};
  l.active=()=>true;
  return file=>read(join(privateDir,file)).events;
}

test("a failed answer after an action keeps its receipt, not an old transport backoff",()=>withRoom(async r=>{
  const {l}=r, events=bind(l);
  l.respond=()=>({error:"transport"});
  await l.decide(T);
  assert.deepEqual([l.next,l.errors,l.fault],[T+300,1,"transport"]);
  l.respond=async ({act})=>{ await act("lamp_dim"); return {usage,error:"timeout"}; };
  await r.tick(300);
  const [row]=r.rows();
  assert.deepEqual([row.trigger,row.status,row.reason,row.execution?.stage],
    ["retry","failed","timeout","started"]);
  const {errors,fault,next}=read(l.store);
  assert.deepEqual([errors,fault,next],[0,null,T+360]);
  assert.deepEqual(events("episodes.json"),[]);
  await r.tick(305);
  const [done]=r.rows();
  assert.deepEqual([done.id,done.status,done.execution.stage],[row.id,"failed","completed"]);
  assert.equal(l.energy.meter(r.now).calls,2);
  assert.deepEqual(archive(l.home,r.now).rows.map(e=>e.result),["completed"]);
  assert.deepEqual(events("episodes.json").map(e=>e.id),["hd0:"+row.id]);
  assert.equal(l.journal.result(l.dwelling.last),false);
}));

test("a committed move does not override a later budget stop or replay at the idle deadline",()=>withRoom(async r=>{
  const {l}=r, events=bind(l);
  l.respond=async ({act})=>{
    await act("move.desk");
    throw Object.assign(Error("budget_limit"),{renew:T+3600});
  };
  await l.decide(T);
  const [row]=r.rows();
  assert.deepEqual([row.status,row.execution?.stage,l.habitat.at,l.fault,l.next],["budget","applied","desk","budget_limit",T+3602]);
  assert.deepEqual(events("episodes.json").map(e=>e.action),["move"]);
  await r.tick(601);
  assert.equal(l.energy.meter(r.now).calls,1);
}));

test("revocation after starting an action still interrupts the owner",()=>withRoom(async r=>{
  const {l}=r;
  bind(l);
  l.respond=async ({act})=>{ await act("lamp_dim"); l.active=()=>false; return {usage}; };
  await assert.rejects(l.decide(T),/invalid_binding/);
  const [row]=r.rows();
  assert.deepEqual([row.status,row.execution?.stage,l.errors],["interrupted","started",0]);
  assert.equal(read(l.store).pending,true);
}));

test("a failed shelf fetch does not discard a valid local answer or retry the whole turn",()=>withRoom(async r=>{
  const {l}=r, speech="书架没打开，先聊聊吧。";
  await r.near(0);
  l.r.fetch=()=>{throw Error("offline")};
  let receipt;
  l.respond=async ({act})=>{ receipt=await act("shelf"); return {speech,usage}; };
  await l.decide(T);
  assert.deepEqual(receipt,{id:"shelf",stage:"failed"});
  const {remark,id}=await r.near(1);
  assert.equal(remark,speech);
  assert.ok((await r.send(2,"spoken",{id})).ok);
  const [row]=roomRows(r);
  assert.deepEqual([row.status,row.reason,row.execution?.stage,row.displayed],["ok",null,"failed",T+2]);
  assert.match(explain(row).attention.join(" "),/文字已完整显示/);
  assert.deepEqual(history(r),[["shelf","failed"]]);
  assert.deepEqual([l.errors,l.next,l.actions(T+2).includes("shelf")],[0,T+600,false]);
}));

test("a caption belongs to its step, not the first action in the same turn",()=>withRoom(async r=>{
  const {l}=r, receipts=[], speech="先休息一下。";
  await r.near(0);
  l.r.fetch=()=>{throw Error("offline")};
  l.respond=async ({act})=>{
    receipts.push(await act("shelf"),await act("rest"));
    return {usage,speech,included:["dialogue"]};
  };
  await l.decide(T);
  assert.deepEqual(receipts,[{id:"shelf",stage:"failed"},{id:"rest",stage:"completed"}]);
  const {remark,id}=await r.near(1), [first,last]=roomRows(r);
  assert.deepEqual([first.included,last.included,last.sense],[["dialogue"],undefined,null]);
  assert.deepEqual([remark,id,last.turn],[speech,last.id,first.id]);
  assert.ok(!(await r.send(2,"spoken",{id:first.id})).ok);
  assert.ok((await r.send(2,"spoken",{id})).ok);
  assert.deepEqual(roomRows(r).map(x=>[x.plan.action,x.status,x.execution.stage,x.displayed]),
    [["shelf","ok","failed",undefined],["rest","ok","applied",T+2]]);
  assert.deepEqual(history(r),[["shelf","failed"],["rest","applied"]]);
  assert.equal(l.energy.meter(T).calls,1);
}));

for (const ids of [["move.desk","shelf"],["shelf","move.desk"]]) {
  test(ids.join(" then ")+" keeps both receipts under one timed-out answer",()=>withRoom(async r=>{
    const {l}=r, live=[];
    l.r.fetch=()=>{throw Error("offline")};
    l.respond=async ({act})=>{
      for(const id of ids){
        await act(id);
        live.push(r.batch(0));
      }
      return {usage,error:"timeout"};
    };
    await l.decide(T);
    const expected=ids.map(id=>id==="shelf"?["shelf","failed"]:["move","applied"]);
    assert.deepEqual([l.energy.meter(T).calls,l.errors,l.next],[1,0,T+600]);
    for(const [i,page] of live.entries()){
      const pending=readTrajectory(page).rows.reverse();
      assert.deepEqual(pending.map(x=>[x.turn,x.status,x.execution?.action,x.execution?.stage]),
        expected.slice(0,i+1).map(e=>[pending[0].id,"running",...e]));
    }
    const rows=roomRows(r);
    assert.deepEqual(rows.map(x=>[x.turn,x.status,x.reason,x.execution.action,x.execution.stage]),
      expected.map(e=>[rows[0].id,"failed","timeout",...e]));
    assert.deepEqual(history(r),expected);
    for(const row of rows){
      const result=explain(row).result.join(" ");
      assert.match(result,row.execution.stage==="failed"?/动作未完成/:/已执行/);
      assert.doesNotMatch(result,/回合完成/);
    }
    assert.match(explain(rows.at(-1)).result.join(" "),/决策超时/);
  }));
}

for(const tail of ["timeout","revoked"]){
  test("a confirmed shelf failure survives "+tail,()=>withRoom(async r=>{
    const {l}=r;
    bind(l);
    l.r.fetch=()=>{throw Error("offline")};
    l.respond=async ({act})=>{
      await act("shelf");
      if(tail==="revoked") l.active=()=>false;
      return {usage,error:tail==="timeout"?"timeout":undefined};
    };
    if(tail==="revoked") await assert.rejects(l.decide(T),/invalid_binding/);
    else {
      await l.decide(T);
      assert.deepEqual([l.errors,l.next],[1,T+300]);
    }
    const [row]=roomRows(r);
    assert.equal(row.status,tail==="revoked"?"interrupted":"deferred");
    assert.equal(row.execution?.stage,"failed");
    assert.match(explain(row).result.join(" "),/动作未完成/);
    assert.deepEqual(history(r),[["shelf","failed"]]);
  }));
}

for (const status of ["completed","cancelled"]) for (const early of [true,false]) {
  test(`World ${status} ${early?"before":"after"} the final answer reaches both memory views once`,()=>withRoom(async r=>{
    const {l}=r, events=bind(l), at=T+(status==="completed"?4:1);
    const end=()=>{
      r.now=T+5;
      if (status==="completed") l.advance_world(r.now,5);
      else {
        finish(l.body,at,true);
        l.receive(l.body.frame(at),at);
        l.persist();
      }
    };
    let live;
    l.respond=async ({act})=>{
      await act("lamp_dim");
      if (early) end();
      live=r.batch(r.now-T);
      return {usage,error:early?"stream":undefined};
    };
    await l.decide(T,()=>r.now);
    if (!early) {
      assert.deepEqual(events("episodes.json"),[]);
      end();
    }
    const [pending]=readTrajectory(live).rows;
    assert.deepEqual([pending.status,pending.execution?.stage],["running",early?status:"started"]);
    const [row]=roomRows(r);
    assert.equal(row.status,early?"failed":"ok");
    assert.deepEqual(row.execution,{action:"lamp_dim",start:T,until:T+4,stage:status,at});
    assert.deepEqual(history(r),[["lamp_dim",status]]);
    assert.equal(l.journal.result(l.dwelling.last),false);
    assert.equal(project(row,r.now).result,status);
    assert.deepEqual(events("episodes.json").map(e=>[e.id,e.action,e.outcome,e.at]),
      [["hd0:"+row.id,"lamp_dim",status,at*1000]]);
  }));
}

test("a caption following a physical action needs the original Room receipt, not a speech forecast",()=>withRoom(async r=>{
  const speech="听见雨声了。", events=bind(r.l);
  await r.near(0);
  r.l.respond=async ({act})=>{ await act("rest"); return {speech,usage}; };
  await r.l.decide(T,()=>T+1);
  const {remark,id,revision}=await r.near(2);
  assert.equal(remark,speech);
  for (const patch of [{client:"b".repeat(36)},{id:id+1},{revision:revision+1}])
    assert.ok(!(await r.send(3,"spoken",{id,...patch})).ok);
  assert.equal(r.rows()[0].displayed,undefined);
  assert.ok(!events("experience.json").some(e=>e.kind==="displayed"));
  assert.ok((await r.send(3,"spoken",{id})).ok);
  assert.ok(!(await r.send(4,"spoken",{id})).ok);
  const [row]=r.rows();
  assert.equal(row.plan.action,"rest");
  assert.equal(row.displayed,T+3);
  assert.ok(!JSON.stringify(row).includes(speech));
  assert.deepEqual(events("experience.json").filter(e=>e.kind==="displayed"),
    [{kind:"displayed",at:(T+3)*1000,text:speech}]);
  const course={change:"attempt",source:id,ref:1,channel:"voice"};
  assert.equal(project({...row,course},T+2).course.delivery,undefined);
  assert.equal(project({...row,course},T+3).course.delivery,"displayed");
}));

test("the interrupted page is stored with rest, not with the later answer",()=>withRoom(async r=>{
  const {l}=r;
  l.r.line=1;
  l.r.clock=1;
  const pauses=()=>Object.values(read(l.store).lingering).map(x=>[x.paused,x.page]);
  const expected=[["reading",l.r.cursor.number]];
  let pending;
  l.respond=async ({act})=>{
    await act("rest");
    pending=pauses();
    return {usage,error:"timeout"};
  };
  await l.decide(T);
  assert.deepEqual(pending,expected);
  assert.deepEqual(pauses(),expected);
  assert.deepEqual(history(r),[["rest","applied"]]);
},{reading:true}));

test("a visitor can invalidate the next choice without obscuring the last World receipt",()=>withRoom(async r=>{
  const {l}=r;
  let progress,stale;
  l.respond=async view=>{
    await view.act("lamp_dim");
    await r.serve(1,"curtain_open");
    r.now=T+5;
    l.advance_world(r.now,5);
    progress=view.current();
    stale=await view.act("rest");
    return {usage};
  };
  await l.decide(T,()=>r.now);
  assert.deepEqual(progress,{receipt:{id:"lamp_dim",stage:"completed"},offers:[]});
  assert.deepEqual(stale,{stage:"rejected",reason:"expired"});
  assert.deepEqual(history(r),[["lamp_dim","completed"]]);
}));

test("the World can finish a live action even when the journal cannot open",()=>withRoom(async r=>{
  const {l}=r;
  l.journal.connect=()=>{throw Error("journal offline")};
  let progress;
  l.respond=async view=>{
    await view.act("lamp_dim");
    r.now=T+5;
    l.advance_world(r.now,5);
    progress=view.current();
    return {usage};
  };
  await l.decide(T,()=>r.now);
  assert.deepEqual(progress.receipt,{id:"lamp_dim",stage:"completed"});
  assert.ok(progress.offers.some(o=>o.id==="rest"));
  assert.deepEqual(history(r),[]);
}));

test("entry takes effect before page end; reading does not settle the last job again",t=>withRoom(async r=>{
  const {l}=r;
  const settled=t.mock.method(l.journal,"result");
  let initial,end;
  l.respond=async view=>{
    await view.act("lamp_dim");
    r.now=T+5;
    l.advance_world(r.now,5);
    initial=await view.act("read");
    l.r.line=l.r.lines.length-1;
    l.r.clock=1000;
    r.now=T+8;
    l.advance_world(r.now,3);
    end=view.current()?.receipt;
    return {usage};
  };
  await l.decide(T,()=>r.now);
  assert.deepEqual(initial,{id:"read",stage:"started"});
  assert.deepEqual(end,{id:"read",stage:"completed",reason:"page_end"});
  assert.equal(settled.mock.callCount(),1);
  assert.deepEqual(history(r),[["lamp_dim","completed"],["read","applied"]]);
}));

test("the original caption can be confirmed while a later timer changes the revision",()=>withRoom(async r=>{
  const {l}=r, events=bind(l), speech="等会儿再读。", place=l.habitat.at;
  const displayed=()=>events("experience.json").filter(e=>e.kind==="displayed");
  await r.near(0);
  l.respond=async()=>({speech,usage});
  await l.decide(T);
  const {remark,id,revision}=await r.near(1);
  assert.equal(remark,speech);
  let acknowledgements, during;
  l.respond=async ({act})=>{
    await act("rest");
    const wrong=await r.send(3,"spoken",{id}); // Sends the current revision.
    const original=await r.send(4,"spoken",{id,revision});
    const replay=await r.send(5,"spoken",{id,revision});
    acknowledgements=[wrong.ok,original.ok,replay.ok];
    during=displayed();
    return {usage};
  };
  await l.decide(r.now=T+2,l.clock);
  assert.deepEqual([l.habitat.at,l.habitat.revision],[place,revision+1]);
  assert.deepEqual(acknowledgements,[false,true,false]);
  assert.deepEqual(during,[{kind:"displayed",at:(T+4)*1000,text:speech}]);
  assert.deepEqual(displayed(),during);
}));

test("a Studio move updates a warm episode feed immediately and only once",()=>withRoom(async r=>{
  const {l}=r, events=bind(l);
  l.persist();
  assert.deepEqual(events("episodes.json"),[]);
  const {world,at,revision}=await l.interact({op:"view"},T);
  const req={op:"select",selection:{world,at,revision,id:"move.desk",turn:digest("move")}};
  assert.equal((await l.interact(req,r.now=T+1)).stage,"completed");
  const first=events("episodes.json");
  assert.ok((await l.interact(req,r.now=T+2)).duplicate);
  const rows=r.rows();
  assert.deepEqual(rows.map(x=>[x.trigger,x.status,x.plan.to]),[["studio","ok","desk"]]);
  assert.deepEqual(first.map(e=>[e.id,e.action,e.at]),[["hd0:"+rows[0].id,"move",(T+1)*1000]]);
  assert.deepEqual(events("episodes.json"),first);
}));

test("a lost Studio connection closes its attempt without inventing a World result",()=>withRoom(async r=>{
  const {l}=r,send=l.scene.send;
  const {world,at,revision}=await l.interact({op:"view"},T);
  l.scene.send=async()=>{throw Error("disconnected")};
  try {
    await assert.rejects(l.interact({op:"select",selection:{world,at,revision,id:"move.desk",turn:digest("lost")}},T+1),/disconnected/);
    assert.deepEqual(r.rows().map(x=>[x.status,x.execution]),[["interrupted",undefined]]);
  } finally { l.scene.send=send; }
}));
