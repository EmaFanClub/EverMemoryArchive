import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ActionPlans,planChoices} from '../../../../packages/ema/src/action-plan.ts';
import {houseBroker} from '../server/household.mjs';
import {dispatchStudio,studioBridge} from '../server/studio.mjs';
import * as ai from '../scene/entry.mjs';
import {cleanView,cleanMotion} from '../scene/room-policy.mjs';

const cfg=JSON.parse(readFileSync(new URL('../client/tuning.json', import.meta.url)));
const frame=(r=1,id="sleep")=>({
 status:"ready",seq:r,age:0,activity:"resting",timing:{at:1797696200+r,seq:r},
 habitat:{v:1,at:"night",hand:null,revision:r,layout:0,vase:false,
 bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
 home:{v:1,rev:r,active:id?[id,1797696100,1797699000]:null,available:[],
 state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}});
function setup(id="sleep"){
 const s=ai.initial(),result=[],details=[];
 ai.liveStage(s);ai.setAffection(s,true);ai.setWorldObjects(s,true);
 const sync=(r=2,job=null)=>ai.mergeHome(s,frame(r,job),ai.residentPose);
 assert(sync(1,id));
 const tick=n=>{while(n-->0)ai.step(s,{x:0,z:0},cfg,1/30);};
 const turn=ai.offerTurn(s);
 const answer=(commit=async()=>({ok:true,serial:2}),skill="hug",present)=>ai.answerTurn(s,turn,{skill},randomUUID(),commit,present);
 turn.trace.onEnd=(r,d)=>{result.push(r);details.push(d);};
 const last=()=>ai.offerTurn(s).view.feedback;
 return {s,turn,result,answer,sync,tick,last,details};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test("different world, two preparations, no implicit choice, cycle, untrusted grant or replay",()=>{
 const graph=[
 {id:"open",requires:["key"],add:["access"],prepare:true},
 {id:"close",requires:["access"],remove:["access"],prepare:true},
 {id:"find",requires:["access"],add:["volume"],prepare:true},
 {id:"borrow",requires:["volume"]},{id:"read",requires:["volume"]}];
 const paths=planChoices(["key"],graph,e=>e.id!=="borrow");
 assert.deepEqual([...paths],[["read",["open","find","read"]]]);
 assert.equal(planChoices([],graph,()=>true).size,0);
 assert.equal(planChoices(["key"],graph,()=>true,2).size,0);
 const runner=new ActionPlans(),a={},b={},log=[];
 const select=(name,who=a)=>runner.choose(who,paths,name,x=>log.push(x));
 assert(!select("borrow"));const first=select("read");
 assert(!select("read"));assert(!runner.claim(b,first,()=>true));
 assert(!runner.claim(a,structuredClone(first),()=>true));
 assert(runner.claim(a,first,()=>true));assert(!runner.claim(a,first,()=>true));
 const second=runner.settle(a,first,"completed");
 assert.equal(second.step,"find");assert.deepEqual(log,[]);
 runner.cancel(a);
 const fresh=select("read");runner.settle(a,second,"completed");
 assert.equal(runner.active(a),fresh);
 assert(!runner.claim(a,fresh,()=>false));
 assert.deepEqual(log.map(x=>x.status),["cancelled","rejected"]);
});
for(const [label,ack,rev,job,status] of [
 ["denied",{ok:false,reason:"busy"},1,"sleep","rejected"],
 ["ambiguous",{ok:false},2,null,"unconfirmed"],
 ["wrong ack",{ok:true,serial:3},2,null,"unconfirmed"],
 ["unrelated update",{ok:true,serial:2},3,null,"cancelled"],
 ["changed mind",{ok:true,serial:2},2,"meal","cancelled"],
 ["no observation",{ok:true,serial:2},1,"sleep","unconfirmed"]]){
 test(label+" cannot perform the second step",async()=>{
   const {s,result,answer,sync,tick,last}=setup();
   assert(answer(async()=>ack));await flush();sync(rev,job);tick(660);
   assert.deepEqual(result,[status]);assert.equal(last().status,status);
   assert(!s.house.affection&&!s.hug);
 });
}
for(const action of ["escape","stop","walk","disconnect","permission","withdraw"]){
 test(action+" cancels before contact, late ack and heartbeat remain inert",async()=>{
   const {s,result,answer,sync,tick,last,details}=setup();
   let resolve,present=true;
   assert(answer(()=>new Promise(r=>resolve=r),"hug",()=>present));
   assert(!answer());assert(!ai.offerTurn(s).view.goals);
   if(action==="escape")ai.pauseCompany(s);
   if(action==="stop")ai.commitVisitor(s,"停");
   if(action==="walk")ai.step(s,{x:1,z:0},cfg,1/30);
   if(action==="disconnect")present=false;
   if(action==="permission")ai.setAffection(s,false);
   if(action==="withdraw"){
     ai.commitVisitor(s,"换个话题");
     const second=ai.offerTurn(s);
     assert.equal(second.view.feedback.status,"preparing");
     assert(!second.view.actions.includes("break_activity"));
     assert(ai.answerTurn(s,second,{cancelGoal:true},randomUUID()));
   }
   tick(1);resolve({ok:true,serial:2});await flush();
   present=true;sync();tick(720);
   assert.deepEqual(result,["cancelled"]);assert.equal(last().goal,"hug");
   assert.deepEqual(details,[{phase:"prepare",cause:action==="withdraw"?"withdrawn":
     action==="permission"?"permission":"interrupted"}]);
   assert(!s.house.affection&&!s.hug);
 });
}
test("stop after rising cancels the actual approaching actor, no resumed stack",async()=>{
 const {s,result,answer,sync,tick,last,details}=setup();
 assert(answer());await flush();assert(sync());tick(49);
 assert.equal(last().status,"acting");assert(s.house.affection);
 ai.pauseCompany(s);tick(700);
 assert.deepEqual(result,["cancelled"]);assert.equal(last().status,"cancelled");
 assert.equal(details[0].phase,"perform");assert.notEqual(details[0].cause,"withdrawn");
 assert(!s.house.affection&&!s.hug&&!s.house.dwelling.active);
});
test("fresh frame before ACK, no standing until release observed; one real seat exit",async()=>{
 const {s,result,answer,sync,tick,last}=setup();
 let resolve;
 assert(answer(()=>new Promise(r=>resolve=r),"stand"));
 assert(sync());tick(5);assert(ai.homePose(s).night?.slots[1].k>.8);
 tick(60);assert(!s.house.affection);assert.equal(s.places.roles[1].seat,"bed");
 assert.deepEqual(result,[]);resolve({ok:true,serial:2});await flush();tick(420);
 assert.deepEqual(result,["completed"]);assert.equal(last().goal,"stand");
 assert(!s.places?.roles[1].seat);assert(!s.hug);
});
test("Studio reply binds one authorized prerequisite to one goal; no extra writer",async()=>{
 const {s,turn,sync,tick,result,last}=setup();
 const writes=[],client=randomUUID(),id=randomUUID();
 const ctx={client,id,confirm:true,words:"synthetic",revision:1,room:turn.view};
 const observer={read:()=>frame()};
 const household=houseBroker(observer,{send:async(c,x)=>{
   assert.equal(c,client);writes.push(x.skill);return {ok:true,serial:2};}});
 const studio=studioBridge("fixture",{exchange:async(_,view)=>{
   assert(view.goals.includes("hug"));assert(!view.actions.includes("hug"));
   return {say:"synthetic",motion:{skill:"hug"}};
 }});
 const reply=await dispatchStudio(ctx,{observer,studio,household,seats:{remember(){}},objects:true,affection:true});
 assert.deepEqual(reply.motion,{skill:"hug"});
 assert(ai.answerTurn(s,turn,reply.motion,id,key=>household.confirm({client,id:key})));
 await flush();assert.deepEqual(writes,["break_activity"]);
 assert.equal((await household.confirm({client,id})).ok,false);
 assert(sync());tick(1200);assert.deepEqual(result,["completed"]);
 assert.equal(last().status,"completed");assert(cleanView(ai.offerTurn(s).view));studio.close();
});
test("no free text or confirmation bypass in goals or feedback",()=>{
 const {turn}=setup(),v=turn.view;
 assert(!cleanMotion(v,{goal:"hug",words:"yes"}));
 for(const extra of [{goal:"hug"},{pair:"join"},{gesture:"nod"}])
   assert(!cleanMotion(v,{skill:"break_activity",...extra}));
 assert.deepEqual(cleanMotion(v,undefined,"care.soft"),{delivery:"care.soft"});
 for(const extra of [{goals:["cook"]},{goals:["hug","hug"]},{actions:[]},
  {goals:["hug"],seat:"desk"},{feedback:{goal:"hug",step:"hug",status:"user text"}}])assert(!cleanView({...v,...extra}));
 assert(!cleanMotion({...v,requested:true},{skill:"hug"}));
 assert.deepEqual(cleanMotion({...v,requested:true},{skill:"hug",reply:"request"}),{skill:"hug",reply:"request"});
 assert.deepEqual(cleanMotion(v,{skill:"break_activity",focus:"listen"}),{skill:"break_activity"});
});
test("another sentence is not a stop. Resident may withdraw across the handover",async()=>{
 const {s,result,answer,sync,tick,last}=setup();
 assert(answer());await flush();
 ai.commitVisitor(s,"天气不错。");
 const next=ai.offerTurn(s);
 assert.equal(next.view.feedback.status,"preparing");
 assert(!next.view.actions.includes("break_activity"));
 assert(sync());tick(49);assert.equal(last().status,"acting");
 assert(ai.answerTurn(s,next,{cancelGoal:true},randomUUID()));tick(900);
 assert.deepEqual(result,["cancelled"]);assert(!s.house.affection);
 assert(!ai.answerTurn(s,next,{cancelGoal:true},randomUUID()));
});
test("stale stop cannot cancel a different plan; observation without ACK never advances",async()=>{
 const {s,result,answer,sync,tick,last}=setup();
 let resolve;
 assert(answer(()=>new Promise(r=>resolve=r)));
 const old=ai.offerTurn(s);
 assert(sync());tick(600);assert.equal(last().status,"unconfirmed");
 resolve({ok:true,serial:2});await flush();
 assert(sync(3,"sleep"));tick(10);
 const next=ai.offerTurn(s);
 assert(ai.answerTurn(s,next,{skill:"stand"},randomUUID(),async()=>({ok:true,serial:4})));
 assert(!ai.answerTurn(s,old,{cancelGoal:true},randomUUID()));
 await flush();assert(sync(4));tick(400);
 assert.equal(last().goal,"stand");assert.equal(last().status,"completed");
 assert.deepEqual(result,["unconfirmed"]);
});
test("a second world activity may yield for a different goal with no sleep branch",async()=>{
 const {s,answer,sync,tick,result,last}=setup("game");
 assert(answer(async()=>({ok:true,serial:2}),"sofa"));await flush();assert(sync());
 tick(1200);assert.equal(last().status,"completed");assert.deepEqual(result,["completed"]);
 assert.equal(s.places.roles[1].seat,"sofa");
});
