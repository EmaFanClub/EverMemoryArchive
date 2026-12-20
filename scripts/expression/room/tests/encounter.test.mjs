import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as ai from "../scene/entry.mjs";
import { cleanView } from "../scene/room-policy.mjs";

const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
const epoch=1797696200;
function room(at="desk"){
  const s=ai.initial();
  ai.liveStage(s);
  ai.setWorldObjects(s,true);
  const frame={status:"ready",activity:"resting",age:0,timing:{at:epoch,seq:1},
    habitat:{v:1,at,hand:null,revision:3,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
    home:{v:1,rev:1,active:null,available:[],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
  const merge=()=>ai.mergeHome(s,frame,ai.residentPose);
  const tick=(seconds=1,inp={x:0,z:0})=>{
    for(let i=0;i<seconds*30;i++)ai.step(s,inp,cfg,1/30);
  };
  assert(merge());
  tick();
  const accept=skill=>{
    const t=ai.offerTurn(s);
    assert(t.view.actions.includes(skill));
    assert(!ai.answerTurn(s,t,{skill},"fixture"));
    assert(!s.house.joint);
    assert(ai.confirmCompany(s,true));
    return t.port;
  };
  const settle=port=>{
    for(let i=0;i<55&&["started","contact"].includes(port.receipt.stage);i++)tick();
    assert.equal(port.receipt.stage,"completed");
  };
  const advance=()=>{
    frame.timing.seq++;
    frame.timing.at=epoch+Math.floor(s.now);
    frame.home.rev++;
    frame.habitat.revision++;
  };
  const poll=()=>{
    for(let i=0;i<30;i++){
      frame.timing.at=epoch+Math.floor(s.now);
      frame.timing.seq++;
      merge();
      tick();
    }
    assert.equal(s.house.revision,frame.habitat.revision);
  };
  return {s,frame,merge,tick,accept,settle,advance,poll};
}


import {dispatchStudio} from "../server/studio.mjs";
import {receipt} from "../server/contact.mjs";
import {cleanMotion} from "../scene/room-policy.mjs";
import {arrivals} from "../server/room-arrival.mjs";
import {contactLane,evidenceClock,invitationBook} from "../../../../packages/ema/src/cognition/encounter.ts";

test("witness continuity and invitation ownership do not depend on an avatar or a world",()=>{
  const e=evidenceClock(),owner={};
  e.observe(owner,"rev1","station");const start=e.token(owner,"rev1");
  e.observe(owner,"rev2","station");assert.equal(start,e.token(owner,"rev2"));
  e.observe(owner,"rev3","train");e.observe(owner,"rev4","station");
  assert.notEqual(start,e.token(owner,"rev4"));
  const a=invitationBook(),key={};
  a.open(key,{},"travel",21);
  assert(!a.read(structuredClone(key),10));
  assert.equal(a.read(key,11).skill,"travel");assert(!a.read(key,21));
  a.take(key);assert(!a.read(key,20));
  assert.equal(contactLane(100,115,90,true),"request");
  assert.equal(contactLane(100,115,90,false),"cooldown");
});
for(const mode of ["ask","decline","accept","stop","expired","older","revoke","change"])test("original ticket only / "+mode,()=>{
  const {s,tick,frame,merge}=room();
  ai.commitVisitor(s,"想玩游戏吗？");
  const initial=ai.offerTurn(s);
  ai.answerTurn(s,initial,{skill:"game_with"},"first");
  const ticket=s.house.ask;
  assert(ticket);
  tick(1);
  ai.commitVisitor(s,"要玩哪一个？");
  const clarify=ai.offerTurn(s);
  assert.equal(clarify.view.pending,"game_with");
  ai.answerTurn(s,clarify,{skill:"nod"},"clarify");
  tick(2);
  assert.equal(s.house.ask,ticket);
  ai.commitVisitor(s,mode==="stop"?"停":"好呀");
  const t=ai.offerTurn(s);
  assert(!s.daily&&!s.house.joint);
  if(mode==="expired")tick(26);
  if(mode==="older")ai.commitVisitor(s,"再等等");
  if(mode==="revoke")ai.setWorldObjects(s,false);
  if(mode==="change"){frame.home.rev++;frame.home.active=["cook",epoch,epoch+60];merge();}
  const result=ai.answerTurn(s,t,mode==="ask"?{}:{answer:mode==="decline"?"decline":"accept"},"later");
  assert.equal(result,mode==="accept");
  assert.equal(!!s.house.joint,mode==="accept");
  if(mode==="ask")assert.equal(s.house.ask,ticket);
  if(["stop","decline","expired"].includes(mode))assert(!s.house.ask);
  assert(!ai.answerTurn(s,t,{answer:"accept"},"again"));
});
test("no auto-repeat or permission laundering during the autonomous cooldown",()=>{
  const {s}=room();
  ai.setAffection(s,true);
  s.house.nextTouch=s.now+75;s.house.reopenTouch=s.now-18;
  assert(!ai.scopeFor(s));
  ai.commitVisitor(s,"再摸摸头吗？");
  const t=ai.offerTurn(s);
  assert(t.view.requested&&t.view.actions.includes("pat"));
  assert(!ai.scopeFor(s));
  assert(!cleanMotion(t.view,{skill:"pat"}));
  assert(!ai.residentSkill(s,["pat"],"pat","silent"));
  assert(ai.answerTurn(s,t,{skill:"pat",reply:"request"},"response"));
  ai.commitVisitor(s,"停");
  ai.commitVisitor(s,"可以再来吗？");
  assert(!ai.offerTurn(s).view.actions.includes("pat"));
});
test("different facts, no frames, and persistent writes cannot cross a refresh",async()=>{
  for(const kind of ["same","activity","page","seat","permission","write","lost","regress"]){
    const {s,frame}=room();
    ai.setAffection(s,true);
    ai.commitVisitor(s,"在吗");
    const t=ai.offerTurn(s);
    const old=structuredClone(frame);let now=old;
    const id=kind==="write"?"brew":"hug";
    if(kind==="write"){old.home.available=["brew"];t.view.actions.push(id);}
    const res=await dispatchStudio({room:t.view,revision:old.habitat.revision,client:"fixture",id:"turn"},{
      observer:{read:()=>now},affection:true,objects:true,seats:{remember(){}},
      studio:{send:async v=>{
        assert(v.room.actions.includes(id));now=structuredClone(old);
        now.habitat.revision++;
        if(kind==="activity")now.activity="browsing";
        if(kind==="seat")now.habitat.at="bed";
        if(kind==="page")now.habitat.page=1;
        if(kind==="permission")now.home.available=["brew"];
        if(kind==="regress")now.home.rev--;
        if(kind==="lost")now=null;
        return {ok:true,motion:{skill:id}};
      }}
    });
    assert.equal(!!res.motion,kind==="same",kind);
  }
});
test("a follow-up does not lose the seating receipt or create a new one",()=>{
  const a=arrivals(()=>42),frame={status:"ready",habitat:{hand:null,revision:3}};
  const body={client:"f",revision:3,id:1,room:{v:2,actions:["tea"]}};
  a.remember(body,{ok:true,id:1,motion:{skill:"tea"}},frame);
  a.remember({...body,id:2,room:{v:2,pending:"tea"}},{ok:true,id:2},frame);
  const x={client:"f",revision:3,id:1,kind:"tea",seat:"sofaInner"};
  assert(!a.consume({...x,id:2},frame));assert(a.consume(x,frame));assert(!a.consume(x,frame));
});
test("short gaze and valid one-shot action carry independent clocks",()=>{
  const raw={ok:true,id:7,revision:3,cue:"beside",focus:"glance",remaining:0,actionRemaining:3380,touch:"hug"};
  const p={op:"near",cue:"beside",touch:"all",revision:3};
  assert.equal(receipt(raw,p).actionRemaining,3380);
  assert(!receipt({...raw,actionRemaining:9900},p).ok);
  assert(!receipt(raw,{...p,touch:null}).touch);
});

import {WorldActionRegistry} from "../../../../packages/ema/src/world-actions.ts";
import {confirmedVisit} from "../scene/visit-actions.mjs";
import {traces} from "../scene/action-trace.mjs";

test("only explicit transient action keys can narrow a world revision",()=>{
  const w=new WorldActionRegistry("lab",{status:()=>({connected:true,permissions:{write:"granted"}})});
  w.register([{id:"hello",label:"Hello",group:"social"},{id:"share",label:"Share",group:"social",
    permission:{provider:"gallery",scope:"write"}}]);
  for(const kind of ["incidental","mutated","lost","unkeyed","actor","denied","protected","later"]){
    const keys={hello:"seat",share:"seat"};
    let rev=1,actor="a",allowed=true,calls=0;
    const port=w.open(()=>({actor,revision:rev,actionKeys:kind==="unkeyed"?undefined:keys,
      availability:()=>allowed||"busy"}));
    if(kind!=="lost")rev++;
    if(kind==="mutated")keys.hello="elsewhere";
    if(kind==="lost")delete keys.hello;
    if(kind==="actor")actor="b";
    if(kind==="denied")allowed=false;
    const id=kind==="protected"?"share":"hello";
    const receipt=port.choose(id,(_,check)=>{
      if(kind==="later")keys.hello="moved";
      if(!check())return false;
      calls++;
      return true;
    });
    port.choose(id,()=>{calls++;return true});
    assert.equal(calls,Number(kind==="incidental"),kind);
    assert.equal(receipt.stage,kind==="incidental"?"started":kind==="later"?"failed":"rejected",kind);
  }
});
for(const skill of ["hug","pat","kiss"])test("a delayed "+skill+" survives a fading meal hint and a household refresh",async()=>{
  const {s,frame,merge,tick,advance,settle}=room("sofaWindow");
  ai.setAffection(s,true);tick(5);
  confirmedVisit(s,"meal");
  ai.commitVisitor(s,"虚构消息");
  const t=ai.offerTurn(s);
  assert(t.view.actions.includes(skill));
  const res=await dispatchStudio({room:t.view,revision:frame.habitat.revision,client:"fixture",id:"turn"},{
    observer:{read:()=>frame},affection:true,objects:true,seats:{remember(){}},
    studio:{send:async v=>{
      assert(v.room.actions.includes(skill));
      tick(8);advance();
      frame.home.pulse={phase:"cooldown",count:1,objects:["tea"]};
      frame.home.night=true;
      merge();
      return {ok:true,motion:{skill}};
    }}
  });
  assert.equal(res.motion?.skill,skill);
  assert(ai.answerTurn(s,t,res.motion,"fixture"));
  assert(!ai.answerTurn(s,t,res.motion,"again"));
  settle(t.port);
  assert(traces()[0].events.includes("已接触"));
});
test("meal cleanup still requires hands; a finished meal no longer does",()=>{
  const {s}=room("sofaWindow");ai.setAffection(s,true);
  s.meal={phase:"done",cleanup:{phase:"wash"}};
  assert(!ai.offerTurn(s).view.actions.includes("hug"));
  s.meal.cleanup.phase="clean";
  assert(ai.offerTurn(s).view.actions.includes("hug"));
});
test("an outstanding touch cannot cross stop, withdrawal, movement or an intervening encounter",()=>{
  for(const kind of ["stop","move","permission","intervening","changed","deadline","newer","sleep"]){
    const {s,frame,tick,merge,advance}=room("sofaWindow");
    ai.setAffection(s,true);tick(5);ai.commitVisitor(s,"虚构消息");
    const t=ai.offerTurn(s);
    assert(t.view.actions.includes("hug"));
    if(kind==="stop")ai.commitVisitor(s,"停");
    if(kind==="move")tick(.2,{x:.7,z:0});
    if(kind==="permission")ai.setAffection(s,false);
    if(kind==="newer")ai.commitVisitor(s,"等一下");
    if(kind==="deadline")s.now+=61;
    if(kind==="intervening"||kind==="changed"){
      frame.activity="browsing";advance();merge();
      if(kind==="intervening"){frame.activity="resting";advance();merge();}
    }
    if(kind==="sleep")s.activities.actors[0].task="nap";
    assert(!ai.answerTurn(s,t,{skill:"hug"},"fixture"),kind);
    assert(!s.house.affection,kind);
    if(kind==="stop")assert(t.trace.blocked.includes("停止"));
    if(kind==="permission")assert.equal(t.trace.blocked,"未授权");
  }
});

import {suspendActivity,advanceInterlude} from "../../../../packages/ema/src/cognition/encounter.ts";
import {hd0Stage} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {stageStamps,persistent} from "../scene/witness.mjs";
test("interlude: a released resource is reclaimed only after return to the same lease",()=>{
  const source={station:"workshop",resource:"pencil"};
  let session=suspendActivity(source,"a");
  assert.equal(advanceInterlude(session,"a","finished"),session);
  for(const [event,phase] of [["released","yielded"],["finished","returning"],["arrived","recovering"],["reclaimed","resumed"]]){
    const lost=advanceInterlude(session,"b",event);
    assert.equal(lost.phase,"abandoned");
    assert.equal(advanceInterlude(lost,"a",event),lost);
    session=advanceInterlude(session,"a",event);
    assert.equal(session.phase,phase);
    assert.equal(advanceInterlude(session,"a",event),session);
  }
  assert.equal(session.source,source);
});
test("every stage action has a scope; refresh is not a grant and a writer keeps its version",()=>{
  const v={contact:"c",phase:"solo",gesture:"g",partner:"me",write:"1"};
  const a=stageStamps(v),b=stageStamps({...v,write:"2"});
  assert.equal(Object.keys(a).length,hd0Stage.length);
  for(const {id} of hd0Stage){
    assert(a[id],id);
    assert.equal(a[id]!==b[id],persistent(id),id);
  }
});
for(const id of ["nod","sofa","game_with","invite","brew"])test("scoped choice survives an unrelated pulse: "+id,async()=>{
  const {s,frame,merge,tick}=room();
  frame.home.available=["brew"];frame.home.rev++;merge();
  ai.commitVisitor(s,"虚构消息");const turn=ai.offerTurn(s);
  assert(turn.view.actions.includes(id));
  frame.home.pulse={phase:"routine",objects:["tea"],count:2};merge();tick(1);
  let writes=0;
  const ok=ai.answerTurn(s,turn,{skill:id},"choice",()=>{writes++;return {ok:true}});
  if(id==="game_with"){
    assert(!ok&&!s.daily&&s.house.ask);
    frame.home.pulse.count=3;merge();tick(1);
    assert(ai.confirmCompany(s,true));
    assert(s.daily);
  }else assert(ok);
  assert.equal(writes,Number(id==="brew"));
  assert(!ai.answerTurn(s,turn,{skill:id},"replay"));
});
test("a stale feed invalidates pending offers, but an ordinary fresh update does not",()=>{
  const {s,frame,merge,advance}=room();
  const old=ai.offerTurn(s);
  advance();merge();
  frame.habitat.revision-=2;assert(!merge());
  frame.habitat.revision+=2;merge();
  assert(!ai.answerTurn(s,old,{skill:"nod"},"stale"));
  const fresh=ai.offerTurn(s);
  advance();merge();
  assert(ai.answerTurn(s,fresh,{skill:"nod"},"live"));
});
test("a fresh physical view retains transient actions during timeout without minting writes",async()=>{
  const {s,frame,merge}=room();
  ai.setAffection(s,true);frame.home.available=["brew"];frame.home.rev++;merge();
  const turn=ai.offerTurn(s);
  const {home,habitat,activity}=frame;
  const physical={status:"deferred",age:1,room:{home,habitat,activity},timing:{...frame.timing,fault:"timeout"}};
  for(const id of ["hug","brew","game_with"]){
    const r=await dispatchStudio({id,room:turn.view,revision:habitat.revision,client:"fixture"},{
      observer:{read:()=>physical},objects:true,affection:true,
      seats:{remember(){assert.fail("seat write")}},household:{remember(){assert.fail("world write")}},
      studio:{send:async packet=>{
        assert(packet.room.actions.includes("hug"));
        assert(!packet.room.actions.includes("brew")&&!packet.room.actions.includes("game_with"));
        return {ok:true,motion:{skill:id}};
      }}
    });
    assert.equal(r.motion?.skill,id==="hug"?id:undefined);
  }
});
