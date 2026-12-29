import test from "node:test";
import { CLIENT, T, withRoom } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as ai from "../scene/entry.mjs";
import { rainOptions } from "../scene/rain-policy.ts";
import { signalPacket } from "../server/contact.mjs";
import { hd0VisitorVerbs, hd0ObservationFacts, readHD0Scene, hd0SceneFacts, readHD0Contact } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
const {liveStage,initial,perform,step,mergeHome,residentPose,pointRain,expandRain,chooseRain,bindVisit,confirmedVisit}=ai;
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
  for(const state of [{},{now:50},{objectsGranted:false},{revision:-1}]){
    Object.assign(s.house,state);s.now=state.now??0;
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
test("live: only current writer offer is forwarded, only success becomes a short observation",()=>{
  const s=setup(), events=[];
  bindVisit(s,{serve:e=>events.push(e),compose:assert.fail});
  perform(s,"tea:brew:0");perform(s,"meal:cook:0");perform(s,"plant:water:0:leaf");
  assert.deepEqual(events,[{skill:"brew",revision:2,serial:1},{skill:"cook",revision:2,serial:1}]);
  assert(!s.tea&&!s.meal&&!s.house.recentUse&&!s.house.local);
  confirmedVisit(s,"brew");assert.equal(ai.surroundings(s).activity,"tea");
  s.now+=36;perform(s,"meal:cook:0");assert.equal(events.length,2);
  assert.notEqual(ai.surroundings(s).activity,"tea");
});
test("a single activity vocabulary reaches Studio, nearby and room-only without granting motor rights",()=>withRoom(async r=>{
 const {l,client}=r, packet={op:"near",cue:"room",ambient:false,revision:1};
 await l.perform({action:"move",to:"desk"},T);
 const base=l.question(T+1);
 const observe=async wire=>{
   const response=await l.signal(wire,T+1);
   assert.ok(response.ok);
   return l.question(T+1);
 };
 for(const [activity,text] of Object.entries(hd0VisitorVerbs)){
   const visitor={seat:"away",activity};
   const studio=readHD0Scene({v:2,...visitor,fish:"desk",phase:"solo",actions:[]});
   assert(studio,activity);
   assert(hd0SceneFacts(studio).flat().join("").includes(text));
   assert.deepEqual(signalPacket(client,{...packet,cue:"near",visitor}).visitor,visitor);
   assert.deepEqual(signalPacket(client,{...packet,roomActivity:activity,visitor,localV2:1,sky:"rain",touch:"all"}),{...packet,client,roomActivity:activity});
   const room=await observe({...packet,client,roomActivity:activity});
   assert.deepEqual(room,{...base,event:"presence",contact:"room",roomActivity:activity});
   const near=await observe({...packet,client,cue:"near",visitor});
   assert.deepEqual(near,{...base,event:"presence",contact:"near",visitor,recentNearby:["near"]});
   for (const state of [room,near])
     assert(hd0ObservationFacts(state).flat().join("").includes(text),activity);
 }
 assert.deepEqual(signalPacket(client,{...packet,roomActivity:"private text"}),{...packet,client});
 assert.equal((await l.signal({...packet,client,roomActivity:"private text"},T+2)).reason,"invalid");
}));

test("the page projects observations; the paired receiver rejects even hidden extra grants",()=>{
 const client=CLIENT, visitor={seat:"desk",activity:"read"};
 const near={op:"near",revision:1,cue:"beside",ambient:true};
 const page={...near,visitor:{...visitor,page:2},allowSky:true,sky:"storm"};
 const packet={...near,client,visitor};
 const granted=signalPacket(client,{...page,touch:"gentle"});
 assert.deepEqual(granted,{...packet,touch:"gentle"});
 assert.deepEqual(readHD0Contact(granted),granted);
 assert.deepEqual(signalPacket(client,{...page,touch:"all"}),packet);

 for(const action of [page,{op:"call",revision:1,cue:"voice",confirm:true},{op:"visit",revision:1,cue:"arrival",confirm:true}]) {
   const {op,cue,revision}=action;
   const plain=signalPacket(client,action);
   assert.deepEqual(plain,op==="near"?packet:{op,client,cue,revision});
   assert.deepEqual(readHD0Contact(plain),plain);
   assert.equal(signalPacket(client,{...action,client:"b".repeat(36)}),null);
   assert.equal(readHD0Contact({...plain,client:"invalid"}),undefined);
   assert.equal(readHD0Contact({...action,client}),undefined);
   assert.deepEqual(signalPacket(client,{...action,lens:"quad-v1"}),plain);
   for(const lens of [true,"quad-v1"]) assert.equal(readHD0Contact({...plain,lens}),undefined);
 }
 for(const raw of [
   {...packet,visitor:page.visitor},
   {...packet,touch:"all"},
   Object.assign(Object.create({touch:"gentle"}),packet),
   Object.defineProperty({...packet},"localV2",{value:-1}),
   Object.defineProperty({...packet},"touch",{enumerable:true,get:assert.fail}),
 ]) assert.equal(readHD0Contact(raw),undefined);
});
