import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {workingRoom} from "./paired-fixture.mjs";
import {paint,roomFrame,tick as advance,until} from "./room-fixture.mjs";
import * as ai from '../scene/entry.mjs';
import {cleanView,cleanMotion} from '../scene/room-policy.mjs';

function setup(id="sleep"){
 const s=ai.initial(),result=[],details=[];
 ai.liveStage(s);ai.setAffection(s,true);ai.setWorldObjects(s,true);
 const sync=(r=2,job=null)=>{
   const f=roomFrame("night");
   f.habitat.revision=r;
   f.timing={at:1797696200+r,seq:r};
   f.home={v:1,rev:r,active:job?[job,1797696100,1797699000]:null,available:[],
     state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]};
   return ai.mergeHome(s,f,ai.residentPose);
 };
 assert(sync(1,id));
 const tick=n=>advance(s,n);
 const turn=ai.offerTurn(s);
 const answer=(commit=async()=>({ok:true,serial:2}),skill="hug",present)=>ai.answerTurn(s,turn,{skill},randomUUID(),commit,present);
 turn.trace.onEnd=(r,d)=>{result.push(r);details.push(d);};
 const last=()=>ai.offerTurn(s).view.feedback;
 return {s,turn,result,answer,sync,tick,last,details};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test("only a chosen, still permitted goal can interrupt sleep, once",async()=>{
 const {s,turn,sync,tick,last}=setup();
 let writes=0;
 const choose=(t,skill)=>ai.answerTurn(s,t,skill&&{skill},randomUUID(),()=>{
   writes++;return {ok:true,serial:2};
 });
 assert(turn.view.goals.includes("hug"));
 assert(!choose(turn));assert(!choose(turn,"hug"));
 const stale=ai.offerTurn(s);
 assert(stale.view.goals.includes("hug"));
 ai.setAffection(s,false);
 assert(!choose(stale,"hug"));assert(!ai.soloPending(s));assert.equal(writes,0);
 const fresh=ai.offerTurn(s);
 assert(!fresh.view.goals.includes("hug"));assert(fresh.view.goals.includes("sofa"));
 assert(choose(fresh,"sofa"));await flush();assert(!choose(fresh,"sofa"));
 assert.deepEqual(last(),{goal:"sofa",step:"break_activity",status:"preparing"});
 assert(sync());tick(1200);
 assert.deepEqual(last(),{goal:"sofa",step:"sofa",status:"completed"});
 assert.equal(s.places.roles[1].seat,"sofa");assert.equal(writes,1);assert(!ai.soloPending(s));
});
for(const [label,ack,rev,job,status] of [
 ["denied",{ok:false,reason:"busy"},1,"sleep","rejected"],
 ["ambiguous",{ok:false},2,null,"unconfirmed"],
 ["wrong ack",{ok:true,serial:3},2,null,"unconfirmed"],
 ["unrelated update",{ok:true,serial:2},3,null,"cancelled"],
 ["changed mind",{ok:true,serial:2},2,"meal","cancelled"]]){
 test(label+" cannot perform the second step",async()=>{
   const {s,result,answer,sync,tick,last}=setup();
   assert(answer(async()=>ack));await flush();sync(rev,job);tick(660);
   assert.deepEqual(result,[status]);assert.equal(last().status,status);
   assert(!s.house.affection&&!s.hug);
 });
}
for(const action of ["escape","stop","walk","partner reads","disconnect","permission","withdraw"]){
 test(action+" cancels before contact; a late acknowledgment and observation have no effect",async()=>{
   const {s,result,answer,sync,tick,last,details}=setup();
   let resolve,present=true;
   assert(answer(()=>new Promise(r=>resolve=r),"hug",()=>present));
   assert(!answer());assert(!ai.offerTurn(s).view.goals);
   if(action==="escape")ai.pauseCompany(s);
   if(action==="stop")ai.commitVisitor(s,"停");
   if(action==="walk")advance(s,1,{x:1,z:0});
   if(action==="partner reads")ai.perform(s,"activity:task:0:read");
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
   if(action==="partner reads")assert.equal(ai.surroundings(s).activity,"read");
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
test("Studio reply binds one real sleep interruption to one chosen goal",t=>withRoom(async r=>{
 const {p,s,sync}=await workingRoom(t,r,"sleep");
 const turn=ai.offerTurn(s), result=[];
 turn.trace.onEnd=status=>result.push(status);
 const reply=await p.chat(turn.view,async(_,view)=>{
   assert(view.goals.includes("hug"));assert(!view.actions.includes("hug"));
   return {say:"好呀。",motion:{skill:"hug"}};
 });
 assert.deepEqual(reply.motion,{skill:"hug"});
 let pending;
 assert(ai.answerTurn(s,turn,reply.motion,reply.id,key=>pending=p.page.activate(key)));
 assert((await pending).ok);
 assert(!r.l.dwelling.current);
 assert(!(await p.page.activate(reply.id)).ok);
 assert(!s.house.affection);
 sync();until(s,()=>s.house.affection?.contact);
 paint(s);advance(s,1200);
 assert.deepEqual(result,["completed"]);
 const next=ai.offerTurn(s);
 assert.equal(next.view.feedback.status,"completed");
 assert(cleanView(next.view));
 assert(next.view.actions.includes("game_with"));
 assert(!ai.answerTurn(s,next,{skill:"game_with"},randomUUID()));
 const replyToInvite=ai.offerTurn(s).view;
 assert.equal(replyToInvite.pending,"game_with");
 assert(cleanView(replyToInvite));
 assert(!ai.confirmCompany(s,false));
 assert(!s.daily);
}));
test("no free text or confirmation bypass in goals or feedback",()=>{
 const {turn}=setup(),v=turn.view;
 assert(!cleanMotion(v,{goal:"hug",words:"yes"}));
 for(const extra of [{goal:"hug"},{pair:"join"},{gesture:"nod"}])
   assert(!cleanMotion(v,{skill:"break_activity",...extra}));
 assert(!cleanMotion(v,undefined));
 for(const extra of [{goals:["cook"]},{goals:["hug","hug"]},{actions:[]},
  {goals:["hug"],seat:"desk"},{feedback:{goal:"hug",step:"hug",status:"user text"}}])assert(!cleanView({...v,...extra}));
 assert.deepEqual(cleanMotion(v,{skill:"hug"}),{skill:"hug"});
 assert(!cleanMotion(v,{skill:"hug",reply:"request"}));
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
 assert(sync());tick(90);assert.equal(last().status,"preparing");
 assert(!s.house.affection);
 ai.pauseCompany(s);
 assert.equal(last().status,"cancelled");
 assert(sync(3,"sleep"));tick(10);
 const next=ai.offerTurn(s);
 assert(ai.answerTurn(s,next,{skill:"stand"},randomUUID(),async()=>({ok:true,serial:4})));
 resolve({ok:true,serial:2});await flush();
 assert.deepEqual(last(),{goal:"stand",step:"break_activity",status:"preparing"});
 assert(!ai.answerTurn(s,old,{cancelGoal:true},randomUUID()));
 assert(sync(4));tick(400);
 assert.equal(last().goal,"stand");assert.equal(last().status,"completed");
 assert.deepEqual(result,["cancelled"]);
});
test("a second world activity may yield for a different goal with no sleep branch",async()=>{
 const {s,answer,sync,tick,result,last}=setup("game");
 assert(answer(async()=>({ok:true,serial:2}),"sofa"));await flush();assert(sync());
 tick(1200);assert.equal(last().status,"completed");assert.deepEqual(result,["completed"]);
 assert.equal(s.places.roles[1].seat,"sofa");
});
