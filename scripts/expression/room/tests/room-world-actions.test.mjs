import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { signalPacket, receipt } from "../server/contact.mjs";
import {traces} from "../scene/action-trace.mjs";
import {hd0Local} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { room, tick, until, send, reply } from "./room-fixture.mjs";

test("same circumstances, different phrasing: identical menus; never an implicit action",()=>{
  const views=[];
  for (const text of ["我想在沙发上看书。","鱼鱼，抱抱我","今天很累，可以借我靠一下吗？","能给花浇水吗","我刚回来","她说「抱抱我」"]){
    const s=room();ai.setWorldObjects(s,true);
    const t=send(s,text);views.push(t.view);
    assert(t.view.actions.includes("water_living")&&t.view.actions.includes("hug"));
    assert(!s.house.readSeat&&!s.house.affection&&!s.plants.job);
    assert(!ai.answerTurn(s,t,undefined));
    assert.equal(t.port.receipt.stage,"skipped");
    assert(!reply(s,t,"hug"));
  }
  for(const v of views)assert.deepEqual(v,views[0]);
  assert(!JSON.stringify(traces()).includes("抱抱我"));
});
test("changing the scene withdraws the same ability; stop, stale revision and permission never widen",()=>{
  const s=room();const a=ai.offerTurn(s);
  assert(!a.view.actions.includes("lamp_dim"));
  ai.setWorldObjects(s,true);
  assert(!reply(s,a,"lamp_dim"));
  const b=ai.offerTurn(s);
  ai.setWorldObjects(s,false);
  assert(!reply(s,b,"lamp_dim"));assert.equal(b.port.receipt.reason,"permission");
  const c=ai.offerTurn(s);s.house.revision++;
  assert(!reply(s,c,"hug"));assert.equal(c.port.receipt.reason,"changed");
  const d=ai.offerTurn(s);ai.commitVisitor(s,"停");
  assert(!reply(s,d,"hug"));assert(!ai.offerTurn(s).view.actions.length);
  ai.commitVisitor(s,"再抱抱我");
  assert(!ai.offerTurn(s).view.actions.includes("hug"));
  assert(!ai.offerTurn(s).view.actions.includes("game"));
});
test("real controller: contact and completed are distinct; a late stop is cancelled not completed",()=>{
  for(const stop of [false,true]){
    const s=room(),t=ai.offerTurn(s);
    assert(reply(s,t,"hug"));
    assert.equal(t.port.receipt.stage,"started");
    until(s,()=>t.port.receipt.stage==="contact");
    if(stop)ai.commitVisitor(s,"停");
    tick(s,30*12);
    assert.equal(t.port.receipt.stage,stop?"cancelled":"completed");
    assert.deepEqual(traces()[0].events.slice(0,3),["选中","已启动","已接触"]);
    assert(!s.house.affection&&!s.hug);
  }
});
test("solo: use the actual plant, not the player's hands; stop repeated watering",()=>{
  const s=room("bed");ai.setWorldObjects(s,true);
  const t=ai.offerTurn(s),{x,z}=s.p;
  assert(!t.view.actions.includes("water_desk"));
  assert(reply(s,t,"water_living"));
  assert.equal(t.port.receipt.stage,"started");
  assert.equal(s.plants.job.maker,1);
  assert(!ai.offerTurn(s).view.actions.includes("water_living"));
  until(s,()=>!s.plants.job,160);tick(s,2);
  assert.equal(t.port.receipt.stage,"completed");
  assert(s.plants.last.ml>0&&s.plants.last.actor===1);
  assert(!ai.offerTurn(s).view.actions.includes("water_living"));
  assert.equal(s.p.x,x);assert.equal(s.p.z,z);
  console.log("plant",s.plants.last.id,s.plants.last.ml,"ml",t.port.receipt.stage);
});
test("solo: own seat, stand, lamp and curtain have real state witnesses",()=>{
  const s=room("bed");ai.setWorldObjects(s,true);const {x,z}=s.p;
  for(const id of ["lamp_dim","curtain_close","sofa","stand","desk","bed"]){
    const t=ai.offerTurn(s);
    assert(t.view.actions.includes(id),[id,t.port.menu.blocked[id],s.mode].join(" "));
    assert(reply(s,t,id),id);
    tick(s,30*46);
    assert.equal(t.port.receipt.stage,"completed",id);
    assert.equal(s.p.x,x);assert.equal(s.p.z,z);
  }
  assert.equal(s.curtains,0);
});
test("presence projects a bounded mask: narrowed, expired, voice and arrival do not grant control",()=>{
  const s=room("bed");ai.setWorldObjects(s,true);
  const i=hd0Local.findIndex(d=>d.id==="water_living");
  assert.equal(i,11);assert(ai.localMask(s)&(1<<i));
  const client=randomUUID();
  const packet={op:"near",cue:"near",revision:2,visitor:ai.surroundings(s),localV2:1<<i};
  const p=signalPacket(client,packet);
  assert.equal(p.localV2,1<<i);
  assert(!signalPacket(client,{...packet,op:"call",cue:"voice",confirm:true}).localV2);
  const r={ok:true,id:1,cue:"near",remaining:2000,revision:2,focus:"listen",skill:"water_living"};
  assert.equal(receipt(r,p).skill,r.skill);
  assert(!receipt(r,{...p,localV2:1}).skill);
  assert(!ai.residentSkill(s,["water_living"],"lamp_dim",1));
  assert(ai.residentSkill(s,["water_living"],"water_living",1));
  assert(s.plants.job);
  ai.commitVisitor(s,"停");tick(s,90);
  assert(!s.plants.job||s.plants.job.cancelled);
});
