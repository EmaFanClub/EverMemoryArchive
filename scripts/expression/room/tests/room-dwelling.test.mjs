import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import * as ai from "../scene/entry.mjs";
import {houseIds,household} from "../scene/household-state.mjs";
import {homePose} from "../scene/dwelling-pose.mjs";
import {houseBroker} from "../server/household.mjs";
import {dispatchStudio} from "../server/studio.mjs";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {createTrace} from "../client/room-log.mjs";
import {residentReader,readFrame} from "../server/resident.mjs";
import {observeResident,describe} from "../client/resident-feed.mjs";
import {cleanView} from "../scene/room-policy.mjs";
const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
const epoch=1797696200;
function frame(active=null,rev=1){
  return {status:"ready",seq:3,age:0,auth:false,activity:"resting",
    timing:{at:epoch+15,since:epoch,next:epoch+500,untilEnd:false},
    habitat:{v:1,at:"desk",hand:null,revision:rev,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
    home:{v:1,rev,active,available:active?[]:["cook","water_living","sleep","music"],
      state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
}
function room(f=frame()){
  const s=ai.initial();
  ai.liveStage(s);
  ai.setWorldObjects(s,true);
  assert(ai.mergeHome(s,f,ai.residentPose));
  return s;
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test("closed-room frame, no inferred actions; active work locks hands and stale revisions cannot rewind",()=>{
  const f=frame(["cook",epoch,epoch+54],4);
  const s=room(f), owner=structuredClone(s.p);
  assert.equal(homePose(s).residentWork.t,15);
  s.now+=4;
  assert(ai.mergeHome(s,f,ai.residentPose));
  assert.equal(homePose(s).residentWork.t,19);
  assert.match(describe(f).title,/饭/);
  assert.deepEqual(owner,s.p);
  assert.equal(s.meal,undefined);
  assert(!ai.mergeHome(s,frame(null,2),ai.residentPose));
  const turn=ai.offerTurn(s);
  assert(cleanView(turn.view));
  assert.equal(turn.view.doing,"cook");
  assert(turn.view.actions.includes("break_activity"));
  assert(!turn.view.actions.includes("hug"));
  assert(!turn.view.actions.includes("water_living"));
  const done=frame(null,5);done.home.state[0]=1;
  assert(ai.mergeHome(s,done,ai.residentPose));
  assert.equal(homePose(s).meal.phase,"done");
  assert(!homePose(s).residentWork);
  assert(!ai.mergeHome(s,f,ai.residentPose));
  assert.deepEqual(s.p,owner);
});
test("newly witnessed departure routes only the resident; late join never repeats it",()=>{
  const s=room(),before=structuredClone(s.p);
  const f=frame(["cook",epoch,epoch+54],2);f.timing.at=epoch+1;
  assert(ai.mergeHome(s,f,ai.residentPose));
  assert.equal(s.places.roles[1].want,"MealBench");
  for(let i=0;i<1300&&!homePose(s).residentWork;i++)ai.step(s,{x:0,z:0},cfg,1/30);
  assert.equal(homePose(s).residentWork?.id,"cook");
  assert.equal(s.p.x,before.x);
  assert.equal(s.p.z,before.z);
});
test("an actual shared sip unlocks optional actor refill; neither text nor the sip chooses for her",async()=>{
  const f=frame();
  Object.assign(f.home,{cups:[100,0],available:["refill","brew"],visitor:["drink"]});
  const s=room(f),turn=ai.offerTurn(s);
  assert(cleanView(turn.view));
  assert(turn.view.actions.includes("refill"));
  assert.deepEqual(homePose(s).tea.cups.map(c=>c.ml),[100,0]);
  const client=randomUUID(),id=randomUUID(),sent=[];
  const observer={read:()=>f},broker=houseBroker(observer,{send:async(c,p)=>{
    sent.push(p);
    return {ok:true,serial:p.serial+1};
  }});
  const req={client,id,revision:1,room:turn.view};
  const respond=motion=>dispatchStudio(req,{studio:{send:async()=>({ok:true,id,motion})},
    observer,objects:true,affection:true,household:broker,seats:{remember(){}}});
  await respond({skill:"look"});
  assert(!(await broker.confirm({client,id})).ok);
  await respond({skill:"refill",target:"tea"});
  assert.equal(sent.length,0);
  assert((await broker.confirm({client,id})).ok);
  assert.deepEqual(sent,[{op:"house",skill:"refill",revision:1,serial:1}]);
  assert(!(await broker.confirm({client,id})).ok);
});
const phone={world:"qqbot",via:"phone",phase:"opening",begin:epoch*1000,until:(epoch+33)*1000};
test("Room folds a new device reservation into an older menu without discarding the conversation",async()=>{
  for (const active of [null,["music",epoch,epoch+180]]) {
    const f=frame(active),{view}=ai.offerTurn(room(f));
    const client=randomUUID(),id=randomUUID();
    assert.ok(view.actions.includes(active?"break_activity":"cook"));
    f.home.available=[];
    if(!active) Object.assign(view,{seat:"sofa",pending:"tea"});
    f.home.device=phone;
    let seen;
    const studio={send:async req=>{seen=req.room;return {ok:true,id};}};
    const reply=await dispatchStudio({client,id,revision:1,room:view},
      {studio,observer:{read:()=>f},objects:true,affection:true,seats:{remember(){}}});
    assert.ok(reply.ok && seen);
    assert.ok(seen.actions.includes("nod"));
    assert.ok(!seen.actions.some(a=>["wave","sofa","break_activity","cook","tv","tea","read_with","listen_with"].includes(a)));
    assert.equal(seen.pending,undefined);
    assert.equal(seen.goals,undefined);
  }
});
test("a same-revision device invalidates old Room invitations even if the household menu was already empty",()=>{
  const f=frame();
  f.home.available=[];
  f.home.device={...phone,phase:"posted"};
  const s=room(f),turn=ai.offerTurn(s);
  assert.ok(turn.view.actions.includes("tv"));
  assert.equal(ai.answerTurn(s,turn,{skill:"tv"},randomUUID()),false);
  assert.ok(s.house.ask);
  f.home.device=phone;
  f.timing.at++;
  assert.ok(ai.mergeHome(s,f,ai.residentPose));
  const {view}=ai.offerTurn(s);
  assert.equal(view.pending,undefined);
  assert.ok(view.actions.includes("look")&&!view.actions.includes("wave"));
  delete f.home.device;
  f.timing.at++;
  assert.ok(ai.mergeHome(s,f,ai.residentPose));
  assert.equal(ai.confirmCompany(s,true),false);
  assert.ok(!s.daily);
  assert.ok(ai.offerTurn(s).view.actions.includes("tv"));
});

test("opening QQ while Studio is deciding keeps the reply but cannot authorize the old write",async()=>{
  const f=frame(),client=randomUUID(),id=randomUUID();
  f.home.device={...phone,phase:"posted"};
  const {view}=ai.offerTurn(room(f));
  const observer={read:()=>f},broker=houseBroker(observer,{send:assert.fail});
  const studio={send:async()=>{
    f.home.device=phone;
    f.home.available=[];
    return {ok:true,id,say:"等一会儿吧。",motion:{skill:"cook"}};
  }};
  const reply=await dispatchStudio({client,id,revision:1,room:view},
    {studio,observer,objects:true,affection:true,household:broker,seats:{remember(){}}});
  assert.ok(reply.sceneChanged);
  assert.equal(reply.say,"等一会儿吧。");
  assert.equal(reply.motion,undefined);
  assert.equal((await broker.confirm({client,id})).ok,false);
});

test("a fresh Studio choice gets one receipt for exactly its owner, id and serial",async()=>{
  const f=frame();
  f.home.device={...phone,phase:"posted"};
  const s=room(f),turn=ai.offerTurn(s);
  assert(cleanView(turn.view));
  assert(turn.view.actions.includes("cook"));
  assert(!turn.view.actions.includes("meal"));
  const client=randomUUID(),id=randomUUID();
  const observer={read:()=>f},sent=[];
  let ms=0;
  const channel={send:async(c,x)=>{assert.equal(c,client);sent.push(x);return {ok:true,serial:x.serial+1};}};
  const broker=houseBroker(observer,channel,()=>ms);
  const req={client,id,revision:1,room:turn.view};
  const reply=await dispatchStudio(req,{studio:{send:async message=>{
    assert.ok(message.room.actions.includes("cook"));
    delete f.home.device; // Hiding the receipt does not change the action.
    f.timing.at++;
    assert.ok(ai.mergeHome(s,f,ai.residentPose));
    return {ok:true,id,motion:{skill:"cook"}};
  }},
    observer,objects:true,affection:true,household:broker,seats:{remember(){}}});
  assert.equal((await broker.confirm({client:randomUUID(),id})).ok,false);
  assert.equal((await broker.confirm({client,id:randomUUID()})).ok,false);
  assert(ai.answerTurn(s,turn,reply.motion,id,nonce=>broker.confirm({client,id:nonce})));
  await settle();
  assert.deepEqual(sent,[{op:"house",skill:"cook",revision:1,serial:1}]);
  assert.equal((await broker.confirm({client,id})).ok,false);
  broker.remember(req,reply,f);ms+=5001;
  assert(!(await broker.confirm({client,id})).ok);
  broker.remember(req,reply,f);f.home.rev++;
  assert(!(await broker.confirm({client,id})).ok);
  assert.equal(sent.length,1);
});
test("interruption, no consent, old servers and simulation cannot launch household jobs",()=>{
  const s=room(),t=ai.offerTurn(s);
  ai.commitVisitor(s,"停");
  let sent=0;
  assert(!ai.answerTurn(s,t,{skill:"cook"},"x",()=>sent++));
  assert.equal(sent,0);
  const f=frame();delete f.home;
  assert(!ai.offerTurn(room(f)).view.actions.includes("cook"));
  s.house.local=true;assert.equal(ai.offerTurn(s),undefined);
  for(const skill of ["tv","game_with","web_with","meal_with","sleep_with"]){
    const state=room(),t=ai.offerTurn(state);
    assert(t.view.actions.includes(skill),skill);
    assert(!ai.answerTurn(state,t,{skill},"n"));
    assert(state.house.ask);
    assert(!state.daily&&!state.meal);
    assert(!ai.confirmCompany(state,false));
    assert(!state.daily&&!state.meal);
    const t2=ai.offerTurn(state);
    ai.answerTurn(state,t2,{skill},"n2");
    assert(ai.confirmCompany(state,true),skill);
    if(skill==="meal_with")assert.equal(state.meal.maker,1);
    else assert.equal(state.daily.id,skill.split("_")[0]);
    if(skill==="tv"||skill==="web_with")assert(!state.daily.live);
  }
});
test("the observer transports the full menu over its single existing feed",()=>{
  const f=frame();
  f.home.available=[...houseIds];
  const child=new EventEmitter();
  child.stdout=new PassThrough();
  child.kill=()=>child.stdout.end();
  const r=residentReader("fixture",{monitor:true,launch:()=>child});
  try{
    r.read("test","read");
    const line=JSON.stringify(f);
    assert(line.length>768&&line.length<2048);
    child.stdout.write(line.slice(0,670));
    child.stdout.write(line.slice(670)+"\n");
    const view=r.read("test","read");
    assert.deepEqual(view.home.available,houseIds);
    const trace=createTrace();
    trace.receive(view);
    assert.match(trace.facts(room(f)).detail,/客厅 0%/);
    trace.receive(frame(["cook",epoch,epoch+54],3));
    const live=trace.facts(room(f));
    assert.match(live.formal,/做一顿饭.*39秒/);
  }finally{r.close();}
});
test("a new frame releases exactly one waiting reader; disconnect never revives it",async()=>{
  const child=new EventEmitter();
  child.stdout=new PassThrough();child.kill=()=>child.stdout.end();
  let connections=0;
  const r=residentReader("fixture",{monitor:true,launch:()=>{connections++;return child;}});
  const f=frame();
  try{
    r.read("a","read");child.stdout.write(JSON.stringify(f)+"\n");
    const current=await r.follow("a",-1);
    assert(current.watch);
    const next=r.follow("a",current.timing.seq);
    f.seq++;f.home.rev++;
    child.stdout.write(JSON.stringify(f)+"\n");
    assert.equal((await next).home.rev,f.home.rev);
    const closing=r.follow("a",f.seq);
    r.read("a","disconnect");
    assert.equal((await closing).status,"off");
    assert.equal(connections,1);
  }finally{r.close();}
});
test("bounded telemetry, 400 ms loopback, no new attention signal",async()=>{
  const f=frame(),raw=structuredClone(f);
  raw.home.secret="private";
  assert.deepEqual(readFrame(raw,true).value.home,f.home);
  assert(!readFrame(raw,false).value.home);
  for(const key of ["url","tv","qq","game_with"])assert(!household({...f.home,available:[key]}));
  assert.equal(new Set(houseIds).size,36);
  assert(houseIds.includes("refill"));
  let t=0;
  const calls=[];
  const watch=observeResident(async op=>{calls.push(op);return f;},()=>{},()=>t);
  watch.start();await settle();t=399;watch.tick();await settle();
  assert.deepEqual(calls,["read"]);
  t=400;watch.tick();await settle();
  assert.deepEqual(calls,["read","read"]);
  watch.stop();
});

test("inspector and Studio use one projection; preview never starts or replaces an action",async()=>{
  const {traces}=await import("../scene/action-trace.mjs");
  const {describeWorldFacts}=await import("../../../../packages/ema/src/world-actions.ts");
  const {hd0SceneFacts}=await import("../../../../packages/ema/src/worlds/hd0-actions.ts");
  const f=frame(),s=room(f),t=ai.offerTurn(s),count=traces().length;
  assert.equal(ai.objectPreview(s),describeWorldFacts(hd0SceneFacts(t.view)));
  assert(ai.objectPreview(s).includes('<X id="desk">书桌</X>'));
  assert(!ai.objectPreview(s).includes("book."));
  assert.equal(traces().length,count);
  assert.equal(t.port.receipt.stage,"offered");
  const commits=[];
  assert(!ai.answerTurn(s,t,{skill:"water_living",target:"plant.desk"},randomUUID(),id=>commits.push(id)));
  assert.deepEqual(commits,[]);
  const next=ai.offerTurn(s), nonce=randomUUID();
  assert(ai.answerTurn(s,next,{skill:"water_living",target:"plant.living"},nonce,id=>{commits.push(id);return {ok:true};}));
  await settle();
  assert.deepEqual(commits,[nonce]);
  assert.equal(traces()[0].objectId,"plant.living");
  s.house.local=true;
  assert.equal(ai.objectPreview(s),"");
});
test("a matching object ID cannot revive a lease or authorize a second target",async()=>{
  const f=frame(),s=room(f),t=ai.offerTurn(s);
  const client=randomUUID(),id=randomUUID();
  const broker=houseBroker({read:()=>f},{send:()=>assert.fail("no dispatch")});
  const request={client,id,room:t.view,revision:1};
  const plan={ok:true,id,motion:{skill:"water_living",target:"plant.desk"}};
  broker.remember(request,plan,f);
  assert(!(await broker.confirm({client,id})).ok);
  plan.motion.target="plant.living";
  broker.remember(request,plan,f);f.home.rev++;
  assert(!(await broker.confirm({client,id})).ok);
});
