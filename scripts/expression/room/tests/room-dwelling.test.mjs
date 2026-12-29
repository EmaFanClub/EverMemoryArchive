import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import * as ai from "../scene/entry.mjs";
import {houseIds,household} from "../scene/household-state.mjs";
import {homePose} from "../scene/dwelling-pose.mjs";
import {withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {pairedActor} from "./paired-fixture.mjs";
import {studioGrants} from "../server/studio-grants.mjs";
import {dispatchStudio} from "../server/studio.mjs";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {createTrace} from "../client/room-log.mjs";
import {residentSource,readFrame} from "../server/resident.mjs";
import {describe} from "../client/resident-feed.mjs";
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
test("a real shared sip makes a refill possible; only the resident's chosen action refills it",t=>withRoom(async r=>{
  const p=await pairedActor(t,r,{objects:true});
  const read=p.session.observer.read;
  for(const skill of ["brew","drink"]){
    const f=read();
    assert((await p.page.use({skill,revision:f.habitat.revision,serial:f.home.rev})).ok);
  }
  const s=room(read()), turn=ai.offerTurn(s);
  assert(cleanView(turn.view));
  assert(turn.view.actions.includes("refill"));
  assert.deepEqual(homePose(s).tea.cups.map(c=>c.ml),[100,0]);
  const first=await p.chat(turn.view,async()=>({say:"看到了。",motion:{skill:"look"}}));
  assert.equal(first.motion.skill,"look");
  assert(!(await p.page.activate(first.id)).ok);
  const refill=await p.chat(turn.view,async()=>({say:"我来添。",motion:{skill:"refill",target:"tea"}}));
  assert.equal(refill.motion.skill,"refill");
  assert(!r.l.dwelling.current);
  assert((await p.page.activate(refill.id)).ok);
  assert.equal(r.l.dwelling.current.id,"refill");
  assert(!(await p.page.activate(refill.id)).ok);
  r.now=r.l.dwelling.current.end;
  r.l.advance_world(r.now,0);
  assert.deepEqual(read().home.cups,[150,0]);
  assert(ai.mergeHome(s,read(),ai.residentPose));
  assert.deepEqual(homePose(s).tea.cups.map(c=>c.ml),[150,0]);
}));
const phone={world:"qqbot",via:"phone",phase:"opening",begin:epoch*1000,until:(epoch+33)*1000};
test("an active phone releases her hands at its real end without a new frame or overriding touch permissions",()=>{
  const f=frame();
  f.home.device={...phone,phase:"active"};
  const s=room(f);
  ai.setAffection(s,true);
  const during=ai.offerTurn(s).view.actions;
  assert.equal(homePose(s).residentDevice.phase,"active");
  assert(during.includes("nod") && !during.includes("wave") && !during.includes("hug"));
  assert.equal(ai.scopeFor(s,"hug"),undefined);
  s.now+=phone.until/1000-f.timing.at;
  assert.equal(homePose(s).residentDevice,undefined);
  assert.equal(s.house.dwelling.device.phase,"active");
  const after=ai.offerTurn(s).view.actions;
  assert(after.includes("wave") && after.includes("hug"));
  ai.setAffection(s,false);
  const denied=ai.offerTurn(s).view.actions;
  assert(denied.includes("wave") && !denied.includes("hug"));
});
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
      {studio,observer:{read:()=>f},objects:true,affection:true});
    assert.ok(reply.ok && seen);
    assert.ok(seen.actions.includes("nod"));
    assert.ok(!seen.actions.some(a=>["wave","sofa","break_activity","cook","tv","tea","read_with","listen_with"].includes(a)));
    assert.equal(seen.pending,undefined);
    assert.equal(seen.goals,undefined);
  }
});
test("taking the phone occupies her hands, not her voice; a withdrawn TV invitation stays withdrawn",()=>{
  const f=frame();
  f.home.available=[];
  f.home.device={...phone,phase:"posted"};
  f.timing.seq=1;
  const s=room(f),turn=ai.offerTurn(s);
  assert.ok(turn.view.actions.includes("tv"));
  assert.equal(ai.answerTurn(s,turn,{skill:"tv"},randomUUID()),false);
  assert.ok(s.house.ask);
  f.home.device=phone;
  f.timing.seq++;
  assert.ok(ai.mergeHome(s,f,ai.residentPose));
  ai.step(s,{x:0,z:0},cfg,1/30);
  const {view}=ai.offerTurn(s);
  assert.equal(view.pending,undefined);
  assert.ok(view.actions.includes("look") && view.actions.includes("nod"));
  assert(!view.actions.includes("wave") && !view.actions.includes("tv"));
  delete f.home.device;
  f.timing.seq++;
  assert.ok(ai.mergeHome(s,f,ai.residentPose));
  assert.equal(ai.confirmCompany(s,true),false);
  assert.ok(!s.daily);
  assert.ok(ai.offerTurn(s).view.actions.includes("tv"));
});

test("opening QQ during a Studio turn keeps the reply and hands-free nod, but revokes cooking",async()=>{
  for(const skill of ["cook","nod"]){
    const f=frame(),client=randomUUID(),id=randomUUID();
    f.home.device={...phone,phase:"posted"};
    const {view}=ai.offerTurn(room(f));
    assert(view.actions.includes(skill));
    const observer={read:()=>f},grants=studioGrants();
    const studio={send:async()=>{
      f.home.device=phone;
      f.home.available=[];
      return {ok:true,id,say:"等一会儿吧。",motion:{skill}};
    }};
    const reply=await dispatchStudio({client,id,revision:1,room:view},
      {studio,observer,objects:true,affection:true,grants});
    assert.equal(reply.say,"等一会儿吧。");
    assert.deepEqual(reply.motion,skill==="nod"?{skill}:undefined);
    assert(!grants.consume({type:"use",id:"1",turn:id}));
  }
});

test("a fresh Studio choice starts the named job once and cannot cross connections",t=>withRoom(async r=>{
  const p=await pairedActor(t,r,{objects:true});
  const s=room(p.session.observer.read()),turn=ai.offerTurn(s);
  assert(cleanView(turn.view));
  assert(turn.view.actions.includes("cook"));
  assert(!turn.view.actions.includes("meal"));
  const choose=async(_,view)=>{
    assert(view.actions.includes("cook"));
    return {say:"做饭吧。",motion:{skill:"cook"}};
  };
  const previous=await p.chat(turn.view,choose);
  assert.equal(previous.motion.skill,"cook");
  const current=await p.replace();
  assert(!p.page.online);
  assert.equal(p.session.observer.read(),undefined);
  assert(!(await p.page.activate(previous.id)).ok);
  assert(!(await current.page.activate(previous.id)).ok);
  const reply=await current.chat(turn.view,choose);
  assert(!(await current.page.activate(randomUUID())).ok);
  assert(!r.l.dwelling.current);
  let pending;
  assert(ai.answerTurn(s,turn,reply.motion,reply.id,key=>pending=current.page.activate(key)));
  assert((await pending).ok);
  assert.equal(r.l.dwelling.current.id,"cook");
  assert(!(await current.page.activate(reply.id)).ok);
  assert.equal(current.session.observer.read().home.rev,1);
}));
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
function monitor(){
  const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
  child.kill=()=>child.stdout.end();
  const seen=[];
  const watch=residentSource("fixture",{monitor:true,launch:()=>child});
  const stop=watch(view=>seen.push(view));
  return {child,seen,stop};
}
test("the monitor delivers only complete public updates, including the full household menu",async()=>{
  const f=frame();
  f.home.available=[...houseIds];
  const {child,seen,stop}=monitor(), line=JSON.stringify(f);
  child.stdout.write(line.slice(0,670));
  await settle();
  assert.deepEqual(seen,[]);
  const next={...frame(["cook",epoch,epoch+54],3),seq:f.seq+1};
  child.stdout.write(line.slice(670)+"\n"+JSON.stringify(next)+"\n");
  await settle();
  assert.equal(seen.length,2);
  assert.deepEqual(seen[0].home.available,houseIds);
  const trace=createTrace();
  trace.receive(seen[0]);
  assert.match(trace.facts(room(f)).detail,/客厅 0%/);
  trace.receive(seen[1]);
  assert.match(trace.facts(room(f)).formal,/做一顿饭.*39秒/);
  stop();
  assert(child.stdin.writableEnded);
  child.emit("close",0);
  assert.equal(seen.length,2);
});
test("a closed, truncated or malformed monitor stream withdraws the live room exactly once",async()=>{
  for(const tail of ["",'{"seq":4',"bad\n"]){
    const {child,seen,stop}=monitor();
    child.stdout.end(JSON.stringify(frame())+"\n"+tail);
    await settle();
    child.emit("close",1);
    stop();
    assert.deepEqual(seen.map(view=>view?.status??null),["ready",null]);
  }
});
test("only a monitor can see the public household fields and closed menu",()=>{
  const f=frame(),raw=structuredClone(f);
  raw.home.secret="private";
  assert.deepEqual(readFrame(raw,true).value.home,f.home);
  assert(!readFrame(raw,false).value.home);
  for(const key of ["url","tv","qq","game_with"])assert(!household({...f.home,available:[key]}));
  assert.equal(new Set(houseIds).size,36);
  assert(houseIds.includes("refill"));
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
test("the wrong plant cannot be chosen; an intervening lamp change invalidates even a matching target",t=>withRoom(async r=>{
  const p=await pairedActor(t,r,{objects:true});
  const frame=p.session.observer.read(), s=room(frame),turn=ai.offerTurn(s);
  assert(turn.view.actions.includes("water_living"));
  const choose=target=>p.chat(turn.view,async()=>({say:"浇个水。",motion:{skill:"water_living",target}}));
  const wrong=await choose("plant.desk");
  assert(!wrong.motion?.skill);
  assert(!(await p.page.activate(wrong.id)).ok);
  const right=await choose("plant.living");
  assert.equal(right.motion.target,"plant.living");
  assert((await p.page.use({skill:"lamp_dim",revision:frame.habitat.revision,serial:frame.home.rev})).ok);
  assert(!(await p.page.activate(right.id)).ok);
  assert(!r.l.dwelling.current);
  const home=p.session.observer.read().home;
  assert.equal(home.state[4],1);
  assert.deepEqual(home.plants,frame.home.plants);
}));
