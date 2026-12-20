import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import * as ai from "../scene/entry.mjs";
import {homePose} from "../scene/dwelling-pose.mjs";
import {cleanView,cleanMotion} from "../scene/room-policy.mjs";
import {dispatchStudio} from "../server/studio.mjs";
import {speechGaze} from "../rig/attention.mjs";
import {V,rot} from "../rig/math.mjs";
import {stepFocus} from "../scene/parallel.mjs";
const start=1797696200;

function visit(id,activity="resting"){
  const s=ai.initial(), f={status:"ready",seq:3,age:0,auth:false,activity,
    timing:{at:start+15,since:start,next:start+500,untilEnd:false},
    habitat:{v:1,at:"desk",hand:null,revision:1,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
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
    const before=structuredClone(s.house.dwelling), person=structuredClone(s.p);
    ai.commitVisitor(s,"我说一声。");
    const t=ai.offerTurn(s);
    assert.equal(t.view.awareness.activity,"working");
    assert.equal(t.view.doing,id);
    assert(!t.view.actions.includes("wave"));
    assert(t.view.actions.includes("nod"));
    assert(ai.answerTurn(s,t,{skill:"nod",focus:"listen",delivery:"joy.soft"},randomUUID()));
    assert.equal(s.house.speechFocus.choice,"listen");
    assert.equal(s.house.beat.kind,"nod");
    s.now+=3;
    assert.equal(homePose(s).residentWork.t,18);
    s.roomVoice=.5;stepFocus(s);
    ai.commitVisitor(s,"补一句。");
    s.now+=.4;stepFocus(s);
    assert(!s.house.speechFocus);
    assert.deepEqual(s.house.dwelling,before);
    assert.deepEqual(s.p,person);
  });
}
test("coarse transitions stabilise; hidden/expired cues or snapshots expose no trail",()=>{
  const {s}=visit(null,"reading");
  const sample=(near,act,dt)=>{s.now+=dt;ai.samplePresence(s,near,act);};
  sample("near","free",.1);sample("near","free",.3);
  assert.equal(ai.sceneSignal(s).near,"none");
  sample("near","free",.4);sample("beside","sit",.2);sample("beside","sit",.7);
  sample("beside","read",.2);sample("beside","read",.7);
  const v=ai.offerTurn(s).view;
  assert.deepEqual(v.awareness,{activity:"reading",near:"beside",recent:["beside","sit","read"]});
  assert.deepEqual(cleanView(v).awareness,v.awareness);
  assert(!v.actions.includes("wave"));
  for(const extra of [{recent:["secret"]},{recent:["read","read","read","sit"]},{x:0},{draft:"x"},{near:"none"}])
    assert(!cleanView({...v,awareness:{...v.awareness,...extra}}));
  assert.equal(ai.sceneSignal(structuredClone(s)).near,"none");
  for(let i=0;i<20;i++)sample("beside","read",1);
  assert.deepEqual(ai.sceneSignal(s).recent,[]);
  sample("near","free",.2);sample("near","free",.7);sample(null,null,.1);
  assert.equal(ai.sceneSignal(s).near,"none");
  s.house.local=true;assert(!ai.sceneSignal(s));
});
test("a focus choice can act on the head without scheduling a second skill; it is not permanent",()=>{
  for(const choice of ["glance","stay","listen"]){
    const {s}=visit(null,"reading");
    const t=ai.offerTurn(s);
    assert(!ai.answerTurn(s,t,{focus:choice},randomUUID()));
    const head=rot(.3,0,0),q=rot(0,0,0);
    const body={head,q,hip:V(0,0,0),low:.8};
    s.now+=.61;speechGaze(s,{hip:V(1,.1,.5)},body);
    assert.equal(head.angleTo(body.head)>.06,choice!=="stay");
    const hardEnd=s.now+9;
    while(s.now<hardEnd){s.roomVoice=.4;s.now+=.1;stepFocus(s);}
    assert(!s.house.speechFocus);
  }
  const {s}=visit("sleep");
  assert(!cleanMotion(ai.offerTurn(s).view,{focus:"listen"}));
  const fresh=visit("cook").s, turn=ai.offerTurn(fresh);
  fresh.house.revision++;
  assert(!ai.answerTurn(fresh,turn,{focus:"glance",skill:"nod"},randomUUID()));
  assert(!fresh.house.speechFocus&&!fresh.house.beat);
});
test("fresh and detached submits each send exactly once; never re-run effects on stale data",async()=>{
  const {s,f}=visit("cook");
  const sent=[];
  const deps={objects:true,observer:{read:()=>f},studio:{send:async x=>{
    sent.push(x);return {ok:true,id:x.id,say:"ok",motion:{skill:"nod",focus:"glance"}};
  }},seats:{remember(){}}};
  const req={room:ai.offerTurn(s).view,revision:1,id:randomUUID(),client:randomUUID(),words:"fixture",confirm:true};
  const ok=await dispatchStudio({...req,textIfStale:true},deps);
  assert.equal(ok.motion.focus,"glance");
  assert(sent[0].room.awareness&&!Object.hasOwn(sent[0],"textIfStale"));
  f.habitat.revision=2;
  assert.equal((await dispatchStudio(req,deps)).reason,"unsynced");
  const back=await dispatchStudio({...req,id:randomUUID(),textIfStale:true},deps);
  assert.equal(sent.length,2);
  assert(back.ok&&back.sceneChanged&&!back.motion&&!sent[1].room);
});
