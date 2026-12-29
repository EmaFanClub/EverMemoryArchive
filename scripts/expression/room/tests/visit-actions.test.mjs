import test from "node:test";
import { withRoom } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as ai from "../scene/entry.mjs";
import { rainOptions } from "../scene/rain-policy.ts";
import { pairedActor } from "./paired-fixture.mjs";
import { hd0VisitorVerbs, hd0ObservationFacts, readHD0Scene, hd0SceneFacts } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
const {liveStage,initial,perform,step,mergeHome,residentPose,pointRain,expandRain,chooseRain,bindVisit}=ai;
const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
const tick=(s,n)=>{for(let i=0;i<n*30;i++)step(s,{x:0,z:0},cfg,1/30)};

const setup=()=>{
 const s=initial(),t=1797696200;liveStage(s);
 const frame={status:"ready",activity:"resting",age:0,timing:{at:t,seq:1},
 habitat:{v:1,at:"sofaWindow",hand:null,revision:2,layout:0,vase:false,bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
 home:{v:1,night:false,rev:1,active:null,available:[],cups:[0,0],plates:[0,0],visitor:["brew","cook"],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
 assert(mergeHome(s,frame,residentPose));s.house.objectsGranted=true;return s;
};

test("live: user activities are visible and do not take over the reader",()=>{
 for(const [cmd,sec,name] of [
  ["activity:task:0:wash",16,"wash"],["activity:task:0:sleep",19,"sleep"],
  ["myDesk",17,"game"],["prop:water:0",2,"water"],["personal:tv",23,"tv"],["personal:web",25,"web"],
  ["activity:task:0:read",15,"read"],["activity:groom:0:morning",14,"groom"]
 ]){
   const s=setup(), earlier=structuredClone(s.places.roles[1]);
   perform(s,cmd);tick(s,sec);
   assert(!s.house.local && !s.house.pair && !s.house.affection);
   assert.equal(s.places.roles[1].seat,earlier.seat,cmd);
   assert.equal(s.places.roles[1].slot,earlier.slot,cmd);
   if (name==="tv" || name==="web"){
     assert.equal(s.daily?.phase,"waiting");
     assert.notEqual(ai.surroundings(s)?.activity,name,"a tab picker is not a stream");
     s.daily.phase="doing"; // simulated permission; never open or capture a real tab
   }
   assert.equal(ai.surroundings(s)?.activity,name,cmd+":"+s.daily?.phase);
   if (name==="tv" || name==="web"){
     assert(s.daily?.solo);
     perform(s,"life:end");tick(s,6);
     assert(!s.daily && !s.house.local);
     assert.equal(s.places.roles[1].seat,earlier.seat);
   }
 }
});
test("live: no stage anywhere in the wheel (including stale, cold and ungranted objects)",()=>{
  const s=setup();
  const check=(card,path=[])=>{
    const menu=expandRain(s,card,path);
    assert(menu && menu.choices.length===4,path.join("/"));
    assert.equal(new Set(menu.choices.map(n=>n.id)).size,4,path.join("/"));
    for(const item of menu.choices){
      assert(item.scope!=="local" && item.id!=="practice" && !item.label.includes("演练"),path.join("/")+"/"+item.id);
      if(item.branch)check(card,[...path,item.id]);
    }
  };
  for(const state of [{},{dwelling:undefined},{objectsGranted:false},{revision:-1}]){
    Object.assign(s.house,state);
    check(pointRain(s));
    for (const kind of ["shower","sofa","resident","bed","cup","television","window","screen","desk","pillow","kitchen","table","fridge","bedside","linen","basin","me"]){
       const hit={kind,key:0,slot:1},base=rainOptions(hit,{});
       if(base)check({...base,hit,token:"mock"});
    }
    const menu=expandRain(s,pointRain(s),["things","living","tea"]);
    assert.equal(menu.choices.some(i=>i.scope==="world"),!Object.keys(state).length);
  }
});
test("live and legacy: no forced partner, invitations are drafts, sleep is not consent",()=>{
  const s=setup(), her=structuredClone(s.a), drafts=[];
  bindVisit(s,{compose:t=>drafts.push(t),serve:assert.fail});
  for(const cmd of ["life:sleep","sofa:pillow:1","life:wash","hug","herDesk","togetherSofa","activity:task:1:read","activity:join:0:read","come"]){
    perform(s,cmd);
    assert(!s.house.local&&!s.daily&&!s.house.affection&&!s.house.pair&&!s.hug&&!s.sofa?.pillow,cmd);
    assert.deepEqual(s.a,her);
  }
  const before=drafts.length;assert(before>=4);
  s.house.dwelling.active=["sleep",1797696200,1797699200];
  perform(s,"life:sleep");perform(s,"hug");
  assert.equal(drafts.length,before);
});
test("live: forwarding a current writer offer is not itself a visitor activity",()=>{
  const s=setup(), events=[];
  bindVisit(s,{serve:e=>events.push(e),compose:assert.fail});
  perform(s,"tea:brew:0");perform(s,"meal:cook:0");perform(s,"plant:water:0:leaf");
  assert.deepEqual(events,[{skill:"brew",revision:2,serial:1},{skill:"cook",revision:2,serial:1}]);
  assert(!s.tea&&!s.meal&&!s.house.local);
  assert.equal(ai.surroundings(s).activity,"free");
  s.now+=36;perform(s,"meal:cook:0");assert.equal(events.length,3);
  delete s.house.dwelling;
  perform(s,"meal:cook:0");assert.equal(events.length,3);
  assert.notEqual(ai.surroundings(s).activity,"tea");
});
test("the same activities can be described in Studio, across the room, or nearby, without granting actions",t=>withRoom(async r=>{
 const p=await pairedActor(t,r,{lifeLink:true});
 Object.assign(p.view,{at:"room",chat:false});
 p.page.enter();
 for(const [activity,text] of Object.entries(hd0VisitorVerbs)){
   const studio=readHD0Scene({v:2,seat:"away",activity,fish:"desk",phase:"solo",actions:[]});
   assert(studio,activity);
   assert(hd0SceneFacts(studio).flat().join("").includes(text),activity);
   for(const at of ["room","near"]){
     Object.assign(p.view,{at,activity});
     p.page.sample();
     const question=r.l.question(r.now);
     assert.deepEqual(question.visitor,{at,activity});
     assert.deepEqual(r.l.encounter.observe().actions,[]);
     assert(hd0ObservationFacts(question).flat().join("").includes(text),at+":"+activity);
   }
 }
 p.view.share=false;
 p.page.sample();
 assert.equal(r.l.question(r.now).visitor,undefined);
}));

test("a projected activity cannot smuggle private text or grant a disabled motor or object",t=>withRoom(async r=>{
 const p=await pairedActor(t,r);
 Object.assign(p.view,{activity:"read",actions:["hug","stand","sofa","lamp_dim","nod"]});
 p.page.enter();
 const offered=r.l.encounter.observe();
 assert.deepEqual(offered.visitor,{at:"near",activity:"read"});
 assert.deepEqual(offered.actions,["nod"]);
 for(const extra of [{activity:"private note"},{page:2},{text:"draft"},{share:"not a token"},
   {weather:"rain"},{at:"seat",seat:"desk"},{busy:true,chat:"yes"}]){
   assert.equal(p.link.onEvent({type:"view",at:"near",share:"S",...extra}),false);
 }
 assert.deepEqual(r.l.question(r.now).visitor,offered.visitor);
 assert(!(await p.page.use({skill:"lamp_dim",revision:r.l.habitat.revision,serial:r.l.dwelling.rev})).ok);
 assert.equal(p.session.observer.read().home.state[4],2);
 p.view.at="room";
 p.page.sample();
 assert.equal(r.l.question(r.now).visitor,undefined);
 assert.deepEqual(r.l.encounter.observe().actions,[]);
}));
