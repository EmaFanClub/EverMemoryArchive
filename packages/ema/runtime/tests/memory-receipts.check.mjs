import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { T, usage, withRoom } from "./presence-fixture.mjs";
import { digest, read } from "../io.mjs";
const { archive, project } = await import("../actor/review-store.mjs");
const { finish } = await import("../hd0/dwelling.mjs");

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
  assert.deepEqual([row.trigger,row.status,row.reason,row.step,row.execution?.stage],
    ["retry","failed","timeout","done","started"]);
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
  assert.deepEqual([row.status,row.step,l.habitat.at,l.fault,l.next],["budget","done","desk","budget_limit",T+3602]);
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
  const [row]=r.rows();
  assert.deepEqual([row.status,row.step,row.reason,row.displayed],["ok","execute","action",T+2]);
  assert.equal(archive(l.home,r.now).rows[0].result,"failed");
  assert.deepEqual([l.errors,l.next,l.actions(T+2).includes("shelf")],[0,T+600,false]);
}));

test("a failed shelf stays a failed action when the same turn goes on to rest",()=>withRoom(async r=>{
  const {l}=r, receipts=[];
  l.r.fetch=()=>{throw Error("offline")};
  l.respond=async ({act})=>{
    receipts.push(await act("shelf"),await act("rest"));
    return {usage};
  };
  await l.decide(T);
  assert.deepEqual(receipts,[{id:"shelf",stage:"failed"},{id:"rest",stage:"completed"}]);
  assert.deepEqual(r.rows().map(x=>[x.plan.action,x.status,x.step,x.reason]),
    [["rest","ok","done",null],["shelf","ok","execute","action"]]);
  assert.deepEqual(archive(l.home,T).rows.map(x=>[x.action,x.result]),[["shelf","failed"],["rest","applied"]]);
  assert.equal(l.energy.meter(T).calls,1);
}));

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
    l.respond=async ({act})=>{
      await act("lamp_dim");
      if (early) end();
      return {usage};
    };
    await l.decide(T,()=>r.now);
    if (!early) {
      assert.deepEqual(events("episodes.json"),[]);
      end();
    }
    const [row]=r.rows();
    assert.equal(row.status,"ok");
    assert.deepEqual(row.execution,{action:"lamp_dim",start:T,until:T+4,stage:status,at});
    assert.equal(l.journal.result(l.dwelling.last),false);
    assert.equal(project(row.id,T,row,r.now).result,status);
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
  assert.equal(project(id,T,{...row,course},T+2).course.delivery,undefined);
  assert.equal(project(id,T,{...row,course},T+3).course.delivery,"displayed");
}));
