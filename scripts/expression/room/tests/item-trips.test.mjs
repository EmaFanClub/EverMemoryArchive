import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as ai from "../scene/entry.mjs";
import {withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {pairedActor} from "./paired-fixture.mjs";
import {paint} from "./room-fixture.mjs";
import {household} from "../scene/household-state.mjs";
const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
function sim(at="desk"){
 const frame={status:"ready",activity:"resting",age:0,timing:{at:1797696200,seq:1},
   habitat:{v:1,at,hand:null,revision:5,layout:1,vase:false,bins:{table:[0],tray:[],night:[],sofa:[]},version:null,page:null},
   home:{v:1,rev:1,night:false,active:null,available:[],plates:[1,2],bites:0,cups:[150,0],visitor:["meal","clear","drink"],state:[1,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
 const s=ai.initial();ai.liveStage(s);ai.setWorldObjects(s,true);assert.ok(ai.mergeHome(s,frame,ai.residentPose));
 const h=s.house,w=h.dwelling;h.objectsGranted=true;
 const tick=(n,stop=()=>false)=>{while(n-->0&&!stop())ai.step(s,{x:0,z:0},cfg,1/30)};
 tick(20);
 const finish=()=>{tick(3000,()=>!s.itemTrip);assert.equal(s.itemTrip?.mark,undefined)};
 const use=(skill,send)=>ai.startUse(s,{skill,serial:w.rev,revision:h.revision},send);
 return {s,h,w,use,tick,finish,frame};
}
for(const at of ["desk","sofaWindow"])test("no renderer: walk to own bowl, resume only acknowledged portions; resident at "+at,()=>{
 const {s,h,w,tick,finish,use}=sim(at),sent=[];
 const accept=(p,cb)=>{
   assert.equal(s.places.roles[0].seat,"sofa");assert.equal(s.itemTrip.claim.phase,"commit");
   assert.equal(p.bite,w.bites+1);sent.push(p.bite);
   w.bites=p.bite%4;if(!w.bites)w.plates[0]=2;
   cb({ok:true,serial:++w.rev});
 };
 assert.ok(use("meal",accept));assert.equal(sent.length,0);
 assert.equal(use("drink",accept),false);
 tick(1100,()=>w.bites===1);ai.perform(s,"release");
 assert.equal(s.itemTrip,undefined);assert.deepEqual(sent,[1]);assert.deepEqual(w.plates,[1,2]);
 assert.ok(use("meal",accept));finish();
 assert.deepEqual(sent,[1,2,3,4]);assert.deepEqual(w.plates,[2,2]);assert.equal(s.itemLedger.active.length,0);
 assert.equal(h.local,false);
});
test("a stopped/stale trip cannot send an effect; no retry after a missing receipt",()=>{
 const {s,h,w,use,tick,finish}=sim();let writes=0;
 assert.ok(use("drink",()=>writes++));w.rev++;tick(1);assert.ok(!s.itemTrip);
 assert.ok(use("meal",()=>writes++));tick(4);ai.step(s,{x:.4,z:.2},cfg,1/30);
 assert.equal(writes,0);assert.ok(!s.itemTrip);
 let done;assert.ok(use("drink",(p,cb)=>{writes++;done=cb}));finish();
 assert.equal(writes,1);done({ok:true,serial:w.rev+1});assert.ok(!s.itemTrip);
 h.objectsGranted=false;assert.equal(use("drink",()=>writes++),false);
});
for(const pair of [[1,2],[2,1],[2,2]])test("bring only dirty dishes to sink "+pair,()=>{
 const {s,w,use,finish}=sim();w.plates=[...pair];const hits=[];
 assert.ok(use("clear",(p,cb)=>{hits.push([s.itemTrip.mark,...s.itemTrip.picked]);cb({ok:true,serial:++w.rev})}));
 finish();assert.deepEqual(hits,[["DishSink",...[0,1].filter(i=>pair[i]===2)]]);
});
for(const skill of ["brew","refill","cook","drink"])test("contact before "+skill,()=>{
 const {s,w,use,finish}=sim();w.visitor=[skill];const hits=[];
 assert.ok(use(skill,(p,cb)=>{hits.push(s.itemTrip.mark);cb({ok:true,serial:++w.rev})}));
 assert.equal(hits.length,0);finish();
 assert.deepEqual(hits,[{brew:"TeaBench",refill:"TeaBench",cook:"MealBench",drink:"sofa"}[skill]]);
});
test("book never goes home remotely: pickup, interruption, resume and conditional placement",()=>{
 const {s,h,tick,finish}=sim();const hits=[];
 const go=()=>ai.moveItem(s,0,"table","shelf",(p,cb)=>{hits.push([p.id,s.itemTrip.mark]);cb({ok:true,layout:++h.layout})});
 assert.ok(go());tick(1500,()=>s.itemTrip?.claim.phase==="carry");assert.equal(s.itemTrip?.claim.phase,"carry");
 assert.equal(h.layout,1);assert.equal(hits.length,0);ai.perform(s,"release");
 assert.equal(h.layout,1);assert.equal(s.itemLedger.active.length,0);
 assert.ok(go());finish();assert.deepEqual(hits,[[0,"BookRow"]]);
});
test("concurrent book lease invalidates the visitor claim",()=>{
 const {s,h,tick}=sim();assert.ok(ai.moveItem(s,0,"table","night",()=>assert.fail()));
 h.held=0;tick(1);assert.ok(!s.itemTrip);
});
test("a shared meal accepts only the next bite of the visitor's own serving",t=>withRoom(async r=>{
 const p=await pairedActor(t,r,{objects:true});
 const read=p.session.observer.read;
 const use=(skill,extra={})=>{
   const {habitat,home}=read();
   return p.page.use({skill,serial:home.rev,revision:habitat.revision,...extra});
 };
 assert((await use("cook")).ok);
 const {habitat,home}=read();
 assert.deepEqual(home.plates,[1,1]);
 assert.equal(home.bites,0);
 const packet={type:"use",id:"1",skill:"meal",serial:home.rev,revision:habitat.revision,bite:1};
 for(const extra of [{actor:"resident"},{bite:0},{bite:1.5},{bite:5}])
   assert.equal(p.link.onEvent({...packet,...extra}),false);
 assert(!(await use("meal",{bite:2})).ok);
 assert(!(await use("lamp_dim",{bite:1})).ok);
 assert.equal(read().home.rev,home.rev);
 for(let bite=1;bite<=4;bite++){
   assert((await use("meal",{bite})).ok);
   assert.deepEqual(read().home.plates,[bite===4?2:1,1]);
   assert(!(await use("meal",{bite})).ok);
   if(bite===1)assert(!(await use("meal")).ok,"no whole-plate shortcut after a bite");
 }
 assert.equal(read().home.rev,home.rev+4);
 assert.equal(household({...home,bites:4}),undefined);
 assert.equal(household({...home,bites:2}).bites,2);
}));
test("sink steps support both feet, handle a single bowl and fold before receipt",()=>{
 const {s,w,use,tick}=sim();
 const phases=new Set();let committed=false;
 assert.ok(use("clear",(p,cb)=>{committed=true;cb({ok:true,serial:++w.rev})}));
 for(let i=0;i<2100&&!committed;i++){
   tick(1);const view=ai.homePose(s);const c=view.meal?.cleanup;
   if(!c)continue;
   phases.add(c.phase);assert.equal(c.slot,1);
   if(c.stool.u>0)assert.equal(c.drawer,1);
   if(c.flow){assert.equal(c.stool.u,2);assert.equal(c.phase,"rinse")}
   assert.equal(view.meal.bowls[0].at,"tray");
   assert.equal(w.plates[1],2);
 }
 assert.ok(committed);
 for(const phase of ["deploy","dock","ascend","scrub","rinse","rack","down","stow"])assert.ok(phases.has(phase),phase);
});

for (const key of ["table","desk","phone","sofa:lap:0:0","sofa:back:0:1"]) {
 test("visitor approaches and actually uses "+key+" without a renderer",()=>{
   const {s,h,tick,finish,w}=sim();
   const cups=[...w.cups],rev=w.rev;
   if(key.startsWith("sofa"))ai.perform(s,key);else assert(ai.handAction(s,key));
   const item=s.itemTrip.claim.item;
   if(!key.startsWith("sofa")){
     tick(960,()=>s.itemTrip?.claim.phase==="use");
     assert.equal(s.itemTrip?.claim.phase,"use",JSON.stringify([s.p.x,s.p.z,h.pairNote,s.places.roles[0]]));
     if(key==="phone")assert(ai.handAction(s,key));
   }
   finish();
   assert.equal(s.visitorUses?.[item],1,JSON.stringify([h.pairNote,s.places.roles[0]]));
   if(key.startsWith("sofa")) {
     const id=Number(key.at(-1));
     assert.equal(s.sofa.pads[id].who,0);
     assert.equal(s.sofa.pads[id].at,key.split(":")[1]);
   }
   assert.deepEqual(w.cups,cups);
   assert.equal(w.rev,rev);
   assert.equal(s.itemLedger.active.length,0);
 });
}
test("moving away releases the visitor claim with no phantom sip",()=>{
 const {s,tick}=sim();
 assert(ai.handAction(s,"table"));
 tick(960,()=>s.itemTrip?.claim.phase==="use");
 assert.equal(s.itemTrip.claim.phase,"use");
 ai.step(s,{x:1,z:0},cfg,1/30);
 assert.equal(s.itemTrip,undefined);
 assert.equal(s.itemLedger.active.length,0);
 assert.equal(s.visitorUses,undefined);
});
test("a disconnected household cannot authorize shared writes; personal props still work",()=>{
 const {s,h,use}=sim();
 delete h.dwelling;
 assert.equal(use("meal",()=>assert.fail("stale write")),false);
 assert(ai.handAction(s,"phone"));
 for(let i=0;i<650&&s.itemTrip?.claim.phase!=="use";i++)ai.step(s,{x:0,z:0},cfg,1/30);
 assert.equal(s.itemTrip?.claim.phase,"use");
 assert(ai.handAction(s,"phone"));
 for(let i=0;i<60;i++)ai.step(s,{x:0,z:0},cfg,1/30);
 assert.equal(s.visitorUses["phone:visitor"],1);
 assert.equal(s.itemTrip,undefined);
});

function teaSession(){
 const {s,h,tick,finish,frame}=sim();
 h.cupDocks=["bench","bench"];
 Object.assign(h.dwelling,{cups:[0,0],visitor:["brew"]});
 const seen=[],view=()=>ai.homePose(s).tea;
 const until=(p)=>{tick(1900,()=>s.itemTrip?.claim.phase===p);assert.equal(s.itemTrip?.claim.phase,p)};
 let receipt;
 function start(skill){
   const {rev:serial}=h.dwelling;receipt=null;
   const send=(p,cb)=>{receipt=cb;seen.push(p.skill)};
   assert.ok(ai.startUse(s,{skill,serial,revision:h.revision},send),skill);
 }
 function ack(){assert.ok(receipt);receipt({ok:true,serial:seen.length+1})}
 function sync(ml,other=0){
   const next=structuredClone(frame);
   next.home={...h.dwelling,rev:seen.length+1,cups:[ml,other],visitor:[ml?"drink":"brew"]};
   next.home.state[1]=Number(!!other);
   next.timing.at+=Math.ceil(s.now)+2;
   ai.mergeHome(s,next,ai.residentPose);
   assert.equal(h.dwelling.rev,next.home.rev);
 }
 return {s,h,tick,finish,view,start,ack,sync,seen,until};
}
test("brew, late snapshot, pick up the same cup, finish on the sofa, return it to the kettle",()=>{
 const {s,h,tick,finish,view,start,ack,sync,seen,until}=teaSession();
 start("brew");until("commit");
 assert.equal(view().cups[0].ml,150);assert.deepEqual(h.dwelling.cups,[0,0]);
 ack();tick(54);assert(s.itemTrip.awaitFeed);
 assert.equal(view().cups[0].ml,150);
 sync(150);finish();assert.deepEqual(h.cupDocks,["bench","bench"]);
 assert.equal(view().cups[0].ml,150);
 tick(1200);
 assert.equal(view().cups[0].dock,"bench");assert.equal(view().phase,"served");
 start("drink");until("grasp");assert.equal(s.itemTrip.mark,"TeaBench");assert.equal(view().phase,"lift");
 until("carry");assert.equal(view().phase,"carry");assert.equal(seen.length,1);
 until("commit");assert.equal(s.places.roles[0].seat,"sofa");assert.equal(view().phase,"sip");
 sync(100);ack();finish();
 assert.deepEqual(h.cupDocks,["rest","bench"]);
 for(const ml of [50,0]){
   start("drink");assert.equal(s.itemTrip.mark,"sofa");until("commit");ack();sync(ml);finish();
   assert.equal(view().cups[0].ml,ml);assert.equal(view().cups[0].dock,"rest");
 }
 start("brew");until("grasp");assert(view().fromTray);
 until("carry");assert.equal(s.itemTrip.mark,"TeaBench");until("use");assert.equal(view().phase,"lift");
 until("commit");ack();sync(150);finish();
 assert.deepEqual(seen,["brew","drink","drink","drink","brew"]);
 assert.deepEqual(h.cupDocks,["bench","bench"]);
 assert.equal(s.itemLedger.active.length,0);
});
test("walking away during commit must not turn a late brew receipt into a delivery",()=>{
 const {s,h,view,start,ack,sync,seen,until}=teaSession();
 start("brew");until("commit");ai.perform(s,"release");assert(!s.itemTrip);
 sync(150);ack();assert(!s.itemTrip);assert.deepEqual(seen,["brew"]);
 assert.equal(view().cups[0].dock,"bench");
 start("drink");until("carry");ai.perform(s,"release");
 assert.equal(view().cups[0].dock,"bench");assert.equal(h.dwelling.cups[0],150);
 assert.deepEqual(seen,["brew"]);
});

test("a refill changes the amount, not either person's resting place",async()=>{
 const {teaPreview}=await import("../scene/tea-location.mjs");
 const cups=[0,1].map(owner=>({owner,ml:50,dock:"rest"}));
 for(const actor of [0,1])for(const t of [0,.35,.9,1]){
    const v=teaPreview(cups,actor,1-actor,t,false);
    assert.equal(v.phase,"served");
    assert.equal(v.cups[actor].ml,50);assert.equal(cups[1-actor].ml,50);
    assert.deepEqual(v.cups.map(c=>c.dock),["rest","rest"]);
 }
});

for (const phase of ["approach","grasp","use","place"]) {
 test("personal prop switch during "+phase+" releases the old claim first",()=>{
   const {s,w,tick,finish}=sim();
   assert(ai.handAction(s,"phone"));
   if(phase==="place"){
     tick(900,()=>s.itemTrip?.claim.phase==="use");
     ai.handAction(s,"phone");
   }
   tick(900,()=>s.itemTrip?.claim.phase===phase);
   assert.equal(s.itemTrip?.claim.phase,phase);
   assert(ai.handAction(s,"table"));
   assert.equal(s.itemLedger.active.length,1);
   if(phase!=="approach"){
     assert.equal(s.itemTrip.hand,"phone");
     assert(ai.handAction(s,"desk"));
   }
   finish();
   assert.equal(s.itemLedger.active.length,0);
   assert.equal(s.visitorUses["coffee:"+(phase==="approach"?"table":"desk")],1);
   assert.equal(w.rev,1);
 });
}
test("cancelling the return motion discards its handoff",()=>{
 const {s,tick}=sim();
 ai.handAction(s,"phone");tick(960,()=>s.itemTrip?.claim.phase==="use");
 ai.handAction(s,"table");
 ai.perform(s,"release");tick(160);
 assert.equal(s.itemLedger.active.length,0);
 assert.equal(s.visitorUses?.["coffee:table"],undefined);
});
test("both lamps are physical switches; partner sleep settings stay private",async()=>{
 const {ownCue}=await import("../scene/visit-actions.mjs");
 assert(ownCue("prop:lamp:1"));assert(!ownCue("prop:night:1"));assert(!ownCue("prop:lamp:2"));
 const {s}=sim();const before=[...s.objects.lights];
 ai.perform(s,"prop:lamp:1");
 assert.deepEqual(s.objects.lights,[before[0],!before[1]]);
});

test("live meal: a stale seat cannot keep eating from a remote tray",()=>{
 const {s,use,tick}=sim("sofaWindow");
 let writes=0;
 assert.ok(use("meal",()=>writes++));
 tick(1200,()=>s.itemTrip?.claim.phase==="grasp");
 assert.equal(s.itemTrip?.claim.phase,"grasp");
 s.p.x-=1;
 tick(2);
 assert.equal(s.itemTrip,undefined);
 assert.equal(writes,0);
 assert.equal(s.itemLedger.active.length,0);
});
test("swapped seats: reserve both cleanup stops by tray, not by plate owner",()=>{
 const {s,w,use,tick,finish}=sim("sofaWindow");
 w.plates=[2,2];
 const hits=[];
 assert.ok(use("clear",(packet,cb)=>{hits.push(...s.itemTrip.picked);cb({ok:true,serial:++w.rev})}));
 for(const mark of ["DishAisle","DishWindow"]){
   tick(1200,()=>s.itemTrip?.claim.phase==="grasp");
   assert.equal(s.itemTrip?.mark,mark);
   assert.equal(s.itemTrip.claim.phase,"grasp");
   tick(100,()=>s.itemTrip?.claim.phase!=="grasp");
 }
 finish();
 assert.deepEqual(hits,[0,1]);
});
test("live resident can dine on the window side without moving either actor",()=>{
 const {s,frame}=sim("sofaWindow");
 const now=frame.timing.at;
 frame.home.active=["meal",now-5,now+100];
 frame.home.rev++;frame.habitat.revision++;
 frame.timing.seq++;frame.timing.at++;
 const x=s.a.x,z=s.a.z;
 assert.ok(ai.mergeHome(s,frame,ai.residentPose));
 const v=ai.homePose(s);
 assert.deepEqual([s.a.x,s.a.z],[x,z]);
 assert.deepEqual(v.meal.bowls.map(b=>[b.owner,b.dock,b.at]),[[0,1,"tray"],[1,0,"hand"]]);
});

test("desk coffee: a blocked primary exit uses a side step, without moving the visitor",()=>{
 const {s,tick,finish}=sim("desk");
 ai.setAffection(s,true);
 assert(ai.handAction(s,"desk"));finish();
 assert.equal(s.visitorUses["coffee:desk"],1);
 const here=[s.p.x,s.p.z];
 ai.commitVisitor(s,"虚构消息");const turn=ai.offerTurn(s);
 tick(8*30);
 assert(ai.answerTurn(s,turn,{skill:"hug"},"fixture"));
 let out=0,contact=false;
 for(let i=0;i<1200&&turn.port.receipt.stage!=="completed";i++){
   tick(1);
   const role=s.places?.roles[1];
   if(role?.phase==="out"){
     out++;
     assert(role.exitGate);
     assert(Math.hypot(s.p.x-s.a.x,s.p.z-s.a.z)>=.398);
   }
   assert.deepEqual([s.p.x,s.p.z],here);
   if(!contact&&s.house.affection?.contact){
     assert.equal(paint(s).touch,s.house.affection);
     contact=true;
   }
 }
 assert(out>30&&contact);
 assert.equal(turn.port.receipt.stage,"completed");
});
