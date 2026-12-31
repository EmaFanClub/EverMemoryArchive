import assert from "node:assert/strict";
import test from "node:test";
import * as ai from "../scene/entry.mjs";
import { traces } from "../scene/action-trace.mjs";
import { paint, pose, room, tick, until, send, reply } from "./room-fixture.mjs";

test("same circumstances, different phrasing: identical menus; never an implicit action",()=>{
  const views=[];
  for (const text of ["我想在沙发上看书。","鱼鱼，抱抱我","今天很累，可以借我靠一下吗？","能给花浇水吗","我刚回来","她说「抱抱我」"]){
    const s=room();ai.setWorldObjects(s,true);
    const t=send(s,text);views.push(t.view);
    assert(t.view.actions.includes("water_living")&&t.view.actions.includes("hug"));
    assert(!s.activities.actors[0].book && !s.activities.flow && !s.house.affection && !s.plants.job);
    assert(!ai.answerTurn(s,t,undefined));
    assert.equal(t.port.receipt.stage,"skipped");
    assert(!reply(s,t,"hug"));
  }
  for(const v of views)assert.deepEqual(v,views[0]);
  assert(!JSON.stringify(traces()).includes("抱抱我"));
});
test("changing the scene withdraws the same ability; stop, a new posture and permissions never widen it",()=>{
  const s=room();const a=ai.offerTurn(s);
  assert(!a.view.actions.includes("lamp_dim"));
  ai.setWorldObjects(s,true);
  assert(!reply(s,a,"lamp_dim"));
  const b=ai.offerTurn(s);
  ai.setWorldObjects(s,false);
  assert(!reply(s,b,"lamp_dim"));assert.equal(b.port.receipt.reason,"permission");
  const c=ai.offerTurn(s);
  assert(c.view.actions.includes("hug"));
  ai.perform(s,"mySofa");
  until(s,()=>s.places?.roles[0].seat==="sofa" && s.places.roles[0].phase==="idle");
  assert(ai.residentActions(s).includes("hug"),"a side hug is possible but not the standing one");
  assert(!reply(s,c,"hug") && !s.house.affection);
  const d=ai.offerTurn(s);ai.commitVisitor(s,"停");
  assert(!reply(s,d,"hug"));assert(!ai.offerTurn(s).view.actions.length);
  ai.commitVisitor(s,"再抱抱我");
  assert(!ai.offerTurn(s).view.actions.includes("hug"));
  assert(!ai.offerTurn(s).view.actions.includes("game"));
});
test("the contact trace does not promote an unpainted standing embrace to completion", () => {
  const s = room(), t = ai.offerTurn(s);
  assert(reply(s, t, "hug"));
  assert.equal(t.port.receipt.stage, "started");
  until(s, () => t.port.receipt.stage === "contact");
  const shot = pose(s);
  assert.equal(shot.touch, s.house.affection);
  until(s, () => s.hug?.phase === "release");
  assert(!paint(s).touch);
  ai.presentedSkill(s, shot); // The same action still owns the body, but its contact frame is stale.
  until(s, () => !s.house.affection);
  assert.equal(t.port.receipt.stage, "failed");
  assert.deepEqual(traces()[0].events.slice(0, 3), ["选中", "已启动", "已接触"]);
  assert(!s.hug);
});

test("solo: use the actual plant, not the player's hands; stop repeated watering",()=>{
  const s=room("bed");ai.setWorldObjects(s,true);
  const t=ai.offerTurn(s),{x,z}=s.p;
  assert(!t.view.actions.includes("water_desk"));
  assert(reply(s,t,"water_living"));
  assert.equal(t.port.receipt.stage,"started");
  assert.equal(s.plants.job.maker,1);
  assert(!ai.offerTurn(s).view.actions.includes("water_living"));
  until(s,()=>!s.plants.job,160);
  assert.equal(t.port.receipt.stage,"completed");
  assert(s.plants.last.ml>0&&s.plants.last.actor===1);
  assert(!ai.offerTurn(s).view.actions.includes("water_living"));
  assert.equal(s.p.x,x);assert.equal(s.p.z,z);
  assert.equal(s.plants.last.id,"living");
});
test("solo: own seat, stand, lamp and curtain have real state witnesses",()=>{
  const s=room("bed");ai.setWorldObjects(s,true);const {x,z}=s.p;
  for(const id of ["lamp_dim","curtain_close","sofa","stand","desk","bed"]){
    const t=ai.offerTurn(s);
    assert(t.view.actions.includes(id),[id,t.port.menu.blocked[id],s.mode].join(" "));
    assert(reply(s,t,id),id);
    until(s,()=>t.port.receipt.stage!=="started",60);
    assert.equal(t.port.receipt.stage,"completed",id);
    if(id==="lamp_dim")assert.equal(ai.homeSnapshot(s).levels.floor,1);
    else if(id==="curtain_close")assert.equal(s.curtains,0);
    else if(id==="stand")assert(!s.places?.roles[1].seat);
    else assert.equal(s.places.roles[1].seat,id);
    assert.equal(s.p.x,x);assert.equal(s.p.z,z);
  }
  assert.equal(s.curtains,0);
});
test("looking at a plant never selects it; an old observation cannot water it after permission changes",()=>{
  const s=room("bed"),before=traces();
  const off=ai.residentActions(s);
  assert(!off.includes("water_living"));
  ai.setWorldObjects(s,true);
  const on=ai.residentActions(s);
  assert(on.includes("water_living"));
  assert(!on.includes("water_desk")); // already wet
  assert(!on.includes("cook"));       // only the home writer may cook
  assert.deepEqual(ai.residentActions(s),on);
  assert.deepEqual(traces(),before);
  assert(!s.plants.job);
  ai.setWorldObjects(s,false);
  assert(!ai.residentSkill(s,"water_living","3"));
  assert(!s.plants.job && !s.plants.last);
});

test("an interrupted walk leaves the pot dry; only a later, completed trip reports watering",()=>{
  const s=room("bed"),result=[],stop=new AbortController();
  ai.setWorldObjects(s,true);
  const run=(id,signal)=>ai.residentSkill(s,"water_living",id,
    (stage,detail,shown)=>result.push([id,stage,shown]),signal);
  assert(run("1",stop.signal));
  tick(s,20);
  assert.equal(s.plants.job.phase,"walk");
  assert(!ai.residentActions(s).includes("water_living"));
  assert.deepEqual(result,[]);
  stop.abort();
  until(s,()=>!s.plants.job);
  assert.deepEqual(result,[["1","cancelled",false]]);
  assert.equal(s.plants.pots.living.wet,0);
  until(s,()=>ai.residentActions(s).includes("water_living"));
  assert(!run("2",stop.signal));
  assert(run("3"));
  until(s,()=>result.length===2,160);
  assert.deepEqual(result,[["1","cancelled",false],["3","completed",false]]);
  assert.equal(s.plants.last.id,"living");
  assert.equal(s.plants.last.actor,1);
  assert(s.plants.last.ml>0 && s.plants.pots.living.wet>0);
  assert(!ai.residentActions(s).includes("water_living"));
});

test("cancelling a gesture does not cancel the other task's trip",()=>{
  const s=room("bed"),nod=new AbortController(),reports=[];
  ai.setWorldObjects(s,true);
  const act=(kind,id,signal)=>ai.residentSkill(s,kind,id,
    stage=>reports.push([kind,stage]),signal);
  assert(act("water_living","1"));
  const trip=s.plants.job;
  assert(act("nod","2",nod.signal));
  assert.equal(s.house.beat.kind,"nod");
  nod.abort();
  assert.equal(s.plants.job,trip);
  assert.deepEqual(reports,[["nod","cancelled"]]);
  ai.commitVisitor(s,"停");
  until(s,()=>!s.plants.job && !s.house.beat);
  assert.deepEqual(reports,[["nod","cancelled"],["water_living","cancelled"]]);
});
