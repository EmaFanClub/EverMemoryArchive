import test from "node:test";
import assert from "node:assert/strict";
import {withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {archive} from "../../../../packages/ema/runtime/actor/review-store.mjs";
import * as ai from "../scene/entry.mjs";
import {pairedActor} from "./paired-fixture.mjs";
import {paint,tick,until} from "./room-fixture.mjs";
import {readLongReview} from "../server/trajectory.mjs";
import {outcomeHint} from "../client/trajectory.mjs";

const at=1800000000,detail={phase:"prepare",cause:"withdrawn"};
function reviewed(run) {
  return withRoom(r=>run(r,()=>archive(r.l.home,r.now).receipts??[]));
}

async function choose(t,r,skill,reportOutcomes=true){
  const p=await pairedActor(t,r,{objects:true,affection:true,reportOutcomes});
  const s=ai.initial();
  ai.liveStage(s);
  ai.setAffection(s,true);
  ai.setWorldObjects(s,true);
  assert(ai.mergeHome(s,p.read(),ai.residentPose));
  tick(s,45);
  ai.commitVisitor(s,"可以吗？");
  const turn=ai.offerTurn(s);
  const reply=await p.chat(turn.view,async()=>({say:"嗯。",motion:{skill}}));
  assert.equal(reply.motion?.skill,skill);
  return {p,s,turn,reply};
}

function review(data){
  const report=readLongReview({v:1,days:30,at,...data},7,at);
  assert.doesNotMatch(JSON.stringify(report),/secret/);
  return report;
}

for(const expected of ["failed","cancelled"]){
  test("a Studio hug reaches review only when it ends: "+expected,t=>reviewed(async(r,receipts)=>{
    t.mock.method(Date,"now",()=>(r.now-3600)*1000);
    const {p,s,turn,reply}=await choose(t,r,"hug");
    let reported;
    turn.trace.onEnd=(status,detail)=>{
      reported=p.send({type:"result",turn:reply.id,status,detail});
    };
    assert(ai.answerTurn(s,turn,reply.motion,reply.id));
    assert.deepEqual(receipts(),[]);
    until(s,()=>s.house.affection?.contact);
    assert.deepEqual(receipts(),[]);
    if(expected==="cancelled"){
      assert.equal(paint(s).touch,s.house.affection);
      ai.commitVisitor(s,"停");
    }
    until(s,()=>!s.house.affection);
    await reported;
    const result=receipts();
    assert.deepEqual(result.map(({action,status,at})=>[action,status,at]),[["hug",expected,r.now]]);
    await p.send({type:"result",turn:reply.id,status:"completed"});
    assert.deepEqual(receipts(),result);
  }));
}

test("recording disabled, a persistent World action and another connection never grant a Studio receipt",t=>reviewed(async(r,receipts)=>{
  const hidden=await choose(t,r,"nod",false);
  await hidden.p.send({type:"result",turn:hidden.reply.id,status:"completed"});
  await hidden.p.disconnect();
  const kitchen=await choose(t,r,"cook");
  await kitchen.p.send({type:"result",turn:kitchen.reply.id,status:"completed"});
  await kitchen.p.disconnect();
  const previous=await choose(t,r,"pat");
  const current=await previous.p.replace();
  await current.send({type:"result",turn:previous.reply.id,status:"completed"});
  assert.deepEqual(receipts(),[]);
  const reply=await current.chat(ai.offerTurn(previous.s).view,async()=>({say:"嗯。",motion:{skill:"tilt"}}));
  await current.send({type:"result",turn:reply.id,status:"completed"});
  assert.deepEqual(receipts().map(x=>x.action),["tilt"]);
}));

test("paired Room still reads earlier topic labels without displaying private text",()=>{
  const topic="音乐欣赏";
  const report=review({
    rows:[{turn:1,at:at-86400,action:"music",result:"completed"}],
    studio:[{turn:200,at}],observations:[
      {turn:1,topic,body:"secret"},{turn:200,topic,os:"secret"},{turn:201,topic}
    ]});
  assert.deepEqual(report.interests.map(t=>[t.label,t.days,t.count]),[[topic,2,2]]);
  assert.deepEqual(report.interests[0].examples.map(e=>e.world),["studio","hd0"]);
});

test("long review separates a display receipt, a cancelled plan, and a later unrelated choice",()=>{
  const data=review({rows:[{turn:2,at,action:"rest",result:"applied",
    course:{change:"attempt",ref:3,source:1,channel:"voice",delivery:"displayed",theme:"secret"}}],
    encounters:[{turn:1,at:at-10,course:{change:"formed",ref:3,source:1}}],
    receipts:[{at:at-1,action:"hug",status:"cancelled",detail,text:"secret"},
      {at,action:"attention",status:"completed"},{at,action:"rest",status:"completed"},
      {at:at+2,action:"hug",status:"completed"},{at:at-1,action:"secret",status:"failed"}]});
  assert.equal(data.intentions[0].steps.at(-1).result,"displayed");
  assert.equal(data.receipts.length,1);
  assert.match(outcomeHint(data.receipts[0]),/准备阶段.*主动撤回/);
});
