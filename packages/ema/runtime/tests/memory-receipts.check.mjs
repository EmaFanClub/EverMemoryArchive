import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { T, usage, withRoom } from "./presence-fixture.mjs";
import { digest, read } from "../io.mjs";
const { project } = await import("../actor/review-store.mjs");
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
