import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import * as ai from "../scene/entry.mjs";
import {homePose} from "../scene/dwelling-pose.mjs";
import {cleanView,cleanMotion} from "../scene/room-policy.mjs";
import {dispatchStudio,studioBridge} from "../server/studio.mjs";
import {speechGaze} from "../rig/attention.mjs";
import {V,rot} from "../rig/math.mjs";
import {roomFrame,tick} from "./room-fixture.mjs";
const start=1797696200;

function visit(id,activity="resting"){
  const s=ai.initial(), f={...roomFrame(),activity,
    timing:{at:start+15,since:start,next:start+500,untilEnd:false},
    home:{v:1,rev:1,active:id?[id,start,start+54]:null,available:[],
      state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
  ai.liveStage(s);
  ai.setWorldObjects(s,true);
  assert(ai.mergeHome(s,f,ai.residentPose));
  return {s,f};
}
for(const id of ["cook","water_living","game","laundry"]){
  test(id+" continues through a reply, nod, glance and typed interruption",()=>{
    const {s}=visit(id);
    const before=structuredClone(s.house.dwelling), {x,z}=s.p;
    ai.commitVisitor(s,"我说一声。");
    const t=ai.offerTurn(s);
    assert.equal(t.view.awareness.activity,"working");
    assert.equal(t.view.doing,id);
    assert(!t.view.actions.includes("wave"));
    assert(t.view.actions.includes("nod"));
    assert(ai.answerTurn(s,t,{skill:"nod",focus:"listen"},randomUUID()));
    assert.equal(s.house.speechFocus.choice,"listen");
    assert.equal(s.house.beat.kind,"nod");
    s.roomVoice=.5;tick(s,90);
    assert(Math.abs(homePose(s).residentWork.t-18)<.01);
    ai.commitVisitor(s,"补一句。");
    tick(s,12);
    assert(!s.house.speechFocus);
    assert.deepEqual(s.house.dwelling,before);
    assert.deepEqual([s.p.x,s.p.z],[x,z]);
  });
}
test("each turn sees only the current page's proximity and the resident's activity",()=>{
  const {s}=visit(null,"reading");
  for(const near of ["beside","near",null]){
    const v=ai.offerTurn(s,near).view;
    assert.deepEqual(v.awareness,{activity:"reading",near:near??"none"});
    assert.deepEqual(cleanView(v).awareness,v.awareness);
    assert(!v.actions.includes("wave"));
    for(const extra of [{x:0},{draft:"x"},{near:"secret"}])
      assert(!cleanView({...v,awareness:{...v.awareness,...extra}}));
  }
});
test("a focus choice can act on the head without scheduling a second skill; it is not permanent",()=>{
  for(const choice of ["glance","stay","listen"]){
    const {s}=visit(null,"reading");
    const t=ai.offerTurn(s);
    assert(!ai.answerTurn(s,t,{focus:choice},randomUUID()));
    const head=rot(.3,0,0),q=rot(0,0,0);
    const body={head,q,hip:V(0,0,0),low:.8};
    tick(s,18);speechGaze(s,{hip:V(1,.1,.5)},body);
    assert.equal(head.angleTo(body.head)>.06,choice!=="stay");
    s.roomVoice=.4;tick(s,300);
    assert(!s.house.speechFocus);
  }
  const {s}=visit("sleep");
  assert(!cleanMotion(ai.offerTurn(s).view,{focus:"listen"}));
  const fresh=visit("cook").s, turn=ai.offerTurn(fresh);
  ai.commitVisitor(fresh,"停");
  assert(!ai.answerTurn(fresh,turn,{focus:"glance",skill:"nod"},randomUUID()));
  assert(!fresh.house.speechFocus&&!fresh.house.beat);
});
test("fresh and detached submits each send exactly once; never re-run effects on stale data",async t=>{
  const {s,f}=visit("cook");
  const sent=[];
  const studio=studioBridge("fixture",{exchange:async (_,view)=>{
    sent.push(view);return {say:"ok",motion:{skill:"nod",focus:"glance"}};
  }});
  t.after(()=>studio.close());
  const deps={objects:true,observer:{read:()=>f},studio};
  const req={room:ai.offerTurn(s).view,revision:f.habitat.revision,id:randomUUID(),client:randomUUID(),words:"fixture",confirm:true};
  const ok=await dispatchStudio({...req,textIfStale:true},deps);
  assert.equal(ok.motion.focus,"glance");
  assert(sent[0].awareness);
  f.habitat.revision++;
  assert.equal((await dispatchStudio(req,deps)).reason,"unsynced");
  const back=await dispatchStudio({...req,id:randomUUID(),textIfStale:true},deps);
  assert.equal(sent.length,2);
  assert(back.ok&&back.sceneChanged&&!back.motion&&!sent[1]);
});
