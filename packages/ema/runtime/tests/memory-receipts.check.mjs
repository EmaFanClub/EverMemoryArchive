import assert from "node:assert/strict";
import test from "node:test";
import { T, usage, withRoom } from "./presence-fixture.mjs";
import { openStudio } from "./studio-peer.mjs";
import { digest } from "../io.mjs";
const { archive, project } = await import("../actor/review-store.mjs");
const { body, readEpisodes } = await import("../actor/continuity.mjs");
const { finish } = await import("../hd0/dwelling.mjs");
const { readTrajectory } = await import("../../../../scripts/expression/room/server/trajectory.mjs");
const { explain } = await import("../../../../scripts/expression/room/client/trajectory.mjs");

const roomRows=r=>readTrajectory(r.batch(r.now-T)).rows.reverse();
const history=r=>archive(r.l.home,r.now).rows.map(x=>[x.action,x.result]);

// Bind the writer before opening the actor, including on restart.
function withOwner(run){
  return withRoom(r=>run(r,{
    episodes:(ms=r.now*1000)=>readEpisodes(r.l.home,r.l.binding,ms).events,
    displayed:()=>body(r.l,r.now).events.filter(e=>e.kind==="displayed")
  }),{bound:true});
}

function actThen(r,id,reply,object){
  const {l}=r;
  l.respond=async view=>{
    await view.room(id,object?{object}:{},()=>{});
    return {usage,...await reply(view)};
  };
  return l.decide(r.now,l.clock);
}

test("a failed answer after an action keeps its receipt, not an old transport backoff",()=>withOwner(async (r,{episodes})=>{
  const {l}=r;
  l.respond=()=>({error:"transport"});
  await l.decide(T);
  assert.deepEqual([l.next,l.errors,l.fault],[T+300,1,"transport"]);
  l.respond=async ({room})=>{ await room("lamp_dim",{},()=>{}); return {usage,error:"timeout"}; };
  await r.tick(300);
  const [row]=r.rows();
  assert.deepEqual([row.trigger,row.status,row.reason,row.execution?.stage],
    ["retry","failed","timeout","started"]);
  const {errors,fault,next}=l.lease.read();
  assert.deepEqual([errors,fault,next],[0,null,T+360]);
  assert.deepEqual(episodes(),[]);
  await r.tick(305);
  const [done]=r.rows();
  assert.deepEqual([done.id,done.status,done.execution.stage],[row.id,"failed","completed"]);
  assert.equal(l.energy.meter(r.now).calls,2);
  assert.deepEqual(archive(l.home,r.now).rows.map(e=>e.result),["completed"]);
  assert.deepEqual(episodes().map(e=>e.id),["hd0:"+row.id]);
  assert.equal(l.journal.result(l.dwelling.last),false);
}));

test("a committed move does not override a later budget stop or replay at the idle deadline",()=>withOwner(async (r,{episodes})=>{
  const {l}=r;
  await actThen(r,"move",()=>{
    throw Object.assign(Error("budget_limit"),{renew:T+3600});
  },"desk");
  const [row]=r.rows();
  assert.deepEqual([row.status,row.execution?.stage,l.habitat.at,l.fault,l.next],["budget","applied","desk","budget_limit",T+3602]);
  assert.deepEqual(episodes().map(e=>e.action),["move"]);
  await r.tick(601);
  assert.equal(l.energy.meter(r.now).calls,1);
}));

test("revocation after starting an action still interrupts the owner",()=>withOwner(async r=>{
  const {l}=r;
  await assert.rejects(actThen(r,"lamp_dim",()=>{ l.active=()=>false; }),/invalid_binding/);
  const [row]=r.rows();
  assert.deepEqual([row.status,row.execution?.stage,l.errors],["interrupted","started",0]);
  assert.equal(l.lease.read().pending,true);
}));

function answerWithSteps(r,steps,answer){
  const {l}=r,receipts=[],live=[];
  if (steps.includes("shelf")) l.r.fetch=()=>{throw Error("offline")};
  l.respond=async ({room})=>{
    for (const id of steps){
      if (id==="shelf") assert.ok((await room("inspect",{object:"computer"},()=>{})).verbs.includes(id));
      receipts.push(await room(id,id==="move"?{object:"desk"}:{},()=>{}));
      if (id==="shelf") assert.ok(!(await room("inspect",{object:"computer"},()=>{})).verbs.includes(id));
      live.push(roomRows(r));
    }
    return {usage,...answer};
  };
  return {receipts,live};
}

// One caption follows the last step. A failed lookup is still a step; only
// the original Room display receipt may turn the words into an experience.
for (const actions of [["shelf"],["shelf","rest"],["rest"]]) {
  test(actions.join(" then ")+": only the final step owns the caption",()=>withOwner(async (r,{displayed})=>{
    const {l}=r,speech="先休息一下。";
    const render=Promise.withResolvers();
    r.connect({present:()=>render.promise}).enter();
    const {receipts}=answerWithSteps(r,actions,{speech,included:["dialogue"]});
    const delay=actions.includes("shelf")?0:1, shown=delay+2;
    await l.decide(T,()=>T+delay);
    assert.deepEqual(receipts,actions.map(id=>({id,stage:id==="shelf"?"failed":"completed"})));
    r.at(shown-1);
    const [offer]=r.offers;
    const pending=roomRows(r), first=pending[0];
    assert.deepEqual([r.offers.length,offer.kind,offer.text,first.included],[1,"say",speech,["dialogue"]]);
    for (const row of pending.slice(1)) {
      assert.deepEqual([row.turn,row.sense,row.included],[first.id,null,undefined]);
    }
    // A journal key and a different offer are not display receipts.
    for (const id of [first.id,pending.at(-1).id,String(Number(offer.id)+1)])
      await r.link.onEvent({type:"result",id,shown:true});
    assert.equal(r.rows()[0].displayed,undefined);
    assert.deepEqual(displayed(),[]);
    r.at(shown);
    render.resolve(true);
    await r.flush();
    r.at(shown+1);
    await r.link.onEvent({type:"result",id:offer.id,shown:true});
    const rows=roomRows(r), last=rows.at(-1);
    const expected=actions.map(a=>[a,a==="shelf"?"failed":"applied"]);
    assert.deepEqual(rows.map(x=>[x.plan.action,x.execution.stage,x.status,x.reason,x.displayed]),
      expected.map((step,i)=>[...step,"ok",null,i===actions.length-1?T+shown:undefined]));
    assert.deepEqual(history(r),expected);
    assert.deepEqual([l.energy.meter(T).calls,l.errors,l.next],[1,0,T+delay+600]);
    assert.match(explain(last).attention.join(" "),/文字已完整显示/);
    assert.ok(!JSON.stringify(r.rows()).includes(speech));
    assert.deepEqual(displayed(),[{kind:"displayed",at:(T+shown)*1000,text:speech}]);
    const course={change:"attempt",source:last.id,ref:1,channel:"voice"};
    assert.equal(project({...last,course},T+shown-1).course.delivery,undefined);
    assert.equal(project({...last,course},T+shown).course.delivery,"displayed");
  }));
}

for (const ids of [["move","shelf"],["shelf","move"]]) {
  test(ids.join(" then ")+" keeps both receipts under one timed-out answer",()=>withRoom(async r=>{
    const {l}=r;
    const {live}=answerWithSteps(r,ids,{error:"timeout"});
    await l.decide(T);
    const expected=ids.map(id=>id==="shelf"?["shelf","failed"]:["move","applied"]);
    assert.deepEqual([l.energy.meter(T).calls,l.errors,l.next],[1,0,T+600]);
    for(const [i,pending] of live.entries()){
      assert.deepEqual(pending.map(x=>[x.turn,x.status,x.execution?.action,x.execution?.stage]),
        expected.slice(0,i+1).map(e=>[pending[0].id,"running",...e]));
    }
    const rows=roomRows(r);
    assert.deepEqual(rows.map(x=>[x.turn,x.status,x.reason,x.execution.action,x.execution.stage]),
      expected.map(e=>[rows[0].id,"failed","timeout",...e]));
    assert.deepEqual(history(r),expected);
    for(const row of rows){
      const result=explain(row).result.join(" ");
      assert.match(result,row.execution.stage==="failed"?/动作未完成/:/已执行/);
      assert.doesNotMatch(result,/回合完成/);
    }
    assert.match(explain(rows.at(-1)).result.join(" "),/决策超时/);
  }));
}

for(const tail of ["timeout","revoked"]){
  test("a confirmed shelf failure survives "+tail,()=>withOwner(async r=>{
    const {l}=r;
    l.r.fetch=()=>{throw Error("offline")};
    const answer=actThen(r,"shelf",()=>{
      if(tail==="revoked") l.active=()=>false;
      else return {error:"timeout"};
    });
    if(tail==="revoked") await assert.rejects(answer,/invalid_binding/);
    else {
      await answer;
      assert.deepEqual([l.errors,l.next],[1,T+300]);
    }
    const [row]=roomRows(r);
    assert.equal(row.status,tail==="revoked"?"interrupted":"deferred");
    assert.equal(row.execution?.stage,"failed");
    assert.match(explain(row).result.join(" "),/动作未完成/);
    assert.deepEqual(history(r),[["shelf","failed"]]);
  }));
}

function lampFrame(r,status="completed"){
  const {l}=r;
  r.now=T+5;
  if (status==="completed") l.advance_world(r.now,5);
  else {
    finish(l.body,T+1,true);
    l.receive(l.body.frame(T+1),T+1);
  }
}

for (const status of ["completed","cancelled"]) for (const early of [true,false]) {
  test(`World ${status} ${early?"before":"after"} the final answer reaches both memory views once`,()=>withOwner(async (r,{episodes})=>{
    const {l}=r,at=T+(status==="completed"?4:1);
    let pending;
    await actThen(r,"lamp_dim",()=>{
      if (early) lampFrame(r,status);
      [pending]=roomRows(r);
      if (early) return {error:"stream"};
    });
    if (!early) {
      assert.deepEqual(episodes(),[]);
      lampFrame(r,status);
    }
    assert.deepEqual([pending.status,pending.execution?.stage],["running",early?status:"started"]);
    const [row]=roomRows(r);
    assert.equal(row.status,early?"failed":"ok");
    assert.deepEqual(row.execution,{action:"lamp_dim",start:T,until:T+4,stage:status,at});
    assert.deepEqual(history(r),[["lamp_dim",status]]);
    assert.equal(l.journal.result(l.dwelling.last),false);
    assert.equal(project(row,r.now).result,status);
    assert.deepEqual(episodes().map(e=>[e.id,e.action,e.outcome,e.at]),
      [["hd0:"+row.id,"lamp_dim",status,at*1000]]);
  }));
}

test("the interrupted page is stored with rest, not with the later answer",()=>withRoom(async r=>{
  const {l}=r;
  l.r.line=1;
  l.r.clock=1;
  const pauses=()=>Object.values(l.lease.read().lingering).map(x=>[x.paused,x.page]);
  const expected=[["reading",l.r.cursor.number]];
  let pending;
  await actThen(r,"rest",()=>{
    pending=pauses();
    return {error:"timeout"};
  });
  assert.deepEqual(pending,expected);
  assert.deepEqual(pauses(),expected);
  assert.deepEqual(history(r),[["rest","applied"]]);
},{reading:true}));

async function dimLamp(r,{beforeFinish,follow}={}){
  let progress,next;
  await actThen(r,"lamp_dim",async view=>{
    await beforeFinish?.();
    lampFrame(r);
    progress=await view.room("inspect",{},()=>{});
    next=await follow?.(view);
  });
  assert.deepEqual(progress.receipt,{id:"lamp_dim",stage:"completed"});
  return {progress,next};
}

test("a visitor can invalidate the next choice without obscuring the last World receipt",()=>withRoom(async r=>{
  r.connect();
  const {progress,next}=await dimLamp(r,{async beforeFinish(){
    assert.ok((await r.use(1,"curtain_open")).ok);
  },follow:view=>view.room("rest",{},()=>{})});
  assert.deepEqual(progress,{receipt:{id:"lamp_dim",stage:"completed"}});
  assert.deepEqual(next,{stage:"rejected",reason:"expired"});
  assert.deepEqual(history(r),[["lamp_dim","completed"]]);
}));

test("the World can finish a live action even when the journal cannot open",()=>withRoom(async r=>{
  r.l.journal.connect=()=>{throw Error("journal offline")};
  const {progress}=await dimLamp(r);
  assert.ok(progress.verbs.includes("rest"));
  assert.deepEqual(history(r),[]);
}));

test("entry takes effect before page end; reading does not settle the last job again",t=>withRoom(async r=>{
  const {l}=r,settled=t.mock.method(l.journal,"result");
  const {next}=await dimLamp(r,{async follow(view){
    const initial=await view.room("read",{},()=>{});
    l.r.line=l.r.lines.length-1;
    l.r.clock=1000;
    r.now=T+8;
    l.advance_world(r.now,3);
    return [initial,(await view.room("inspect",{},()=>{})).receipt];
  }});
  assert.deepEqual(next,[{id:"read",stage:"started"},{id:"read",stage:"completed",reason:"page_end"}]);
  assert.equal(settled.mock.callCount(),1);
  assert.deepEqual(history(r),[["lamp_dim","completed"],["read","applied"]]);
}));

test("the original caption can be confirmed while a later timer changes the revision",()=>withOwner(async (r,{displayed})=>{
  const {l}=r,speech="等会儿再读。",{at:place,revision}=l.habitat;
  const render=Promise.withResolvers();
  r.connect({present:()=>render.promise}).enter();
  l.respond=async()=>({speech,usage});
  await l.decide(T);
  const [offer]=r.offers;
  assert.equal(offer.text,speech);
  let before,during;
  r.now=T+2;
  await actThen(r,"rest",async()=>{
    r.at(3);
    await r.link.onEvent({type:"result",id:String(Number(offer.id)+1),shown:true});
    before=displayed();
    r.at(4);
    render.resolve(true);
    await r.flush();
    during=displayed();
    r.at(5);
    await r.link.onEvent({type:"result",id:offer.id,shown:true});
  });
  assert.deepEqual([l.habitat.at,l.habitat.revision],[place,revision+1]);
  assert.deepEqual(before,[]);
  assert.deepEqual(during,[{kind:"displayed",at:(T+4)*1000,text:speech}]);
  assert.deepEqual(displayed(),during);
  assert.deepEqual(roomRows(r).map(row=>row.displayed),[T+4,undefined]);
}));

test("a detached page and its successor cannot confirm an unfinished caption",()=>withOwner(async (r,{displayed})=>{
  const render=Promise.withResolvers();
  r.connect({present:()=>render.promise}).enter();
  r.l.respond=()=>({speech:"你来了。",usage});
  await r.l.decide(T);
  const old=r.link, result={type:"result",id:r.offers[0].id,shown:true};
  await r.disconnect();
  r.connect({client:"b".repeat(36)}).enter();
  await old.onEvent(result);
  await r.link.onEvent(result);
  render.resolve(true);
  await r.flush();
  assert.deepEqual(r.offers,[]);
  assert.deepEqual(displayed(),[]);
  assert.equal(r.rows()[0].displayed,undefined);
}));

test("a Studio move is visible once on commit and expires at 72h without a redraw",()=>withOwner(async (r,{episodes})=>{
  const {l}=r;
  l.persist();
  assert.deepEqual(episodes(),[]);
  const {world,at,revision}=await l.interact({op:"view"},T);
  const req={op:"select",selection:{world,at,revision,action:"move",object:"desk",turn:digest("move")}};
  assert.equal((await l.interact(req,r.now=T+1)).stage,"completed");
  const first=episodes();
  assert.ok((await l.interact(req,r.now=T+2)).duplicate);
  const rows=r.rows();
  assert.deepEqual(rows.map(x=>[x.trigger,x.status,x.plan.to]),[["studio","ok","desk"]]);
  assert.deepEqual(first.map(e=>[e.id,e.action,e.at]),[["hd0:"+rows[0].id,"move",(T+1)*1000]]);
  assert.deepEqual(episodes(),first);
  const expiry=(T+1+72*3600)*1000;
  assert.deepEqual(episodes(expiry-1),first);
  assert.deepEqual(episodes(expiry),[]);
}));

test("a lost Studio connection closes its attempt without inventing a World result",()=>withRoom(async r=>{
  const {l}=r,send=l.scene.send;
  const {world,at,revision}=await l.interact({op:"view"},T);
  l.scene.send=async()=>{throw Error("disconnected")};
  try {
    await assert.rejects(l.interact({op:"select",selection:{world,at,revision,action:"move",object:"desk",turn:digest("lost")}},T+1),/disconnected/);
    assert.deepEqual(r.rows().map(x=>[x.status,x.execution]),[["interrupted",undefined]]);
  } finally { l.scene.send=send; }
}));

test("reviewing a burst of Room receipts never consumes their shared history",()=>withOwner(async (r,{episodes})=>{
  const {l}=r;
  const tickets=[digest("first"),digest("second")];
  const studio=await openStudio(l);
  const receipt=ticket=>studio.onEvent({type:"record",action:"read_with",status:"completed",ticket});
  l.respond=async ()=>{
    for(let i=0;i<10;i++){
      r.at(i);
      await receipt(digest("read:"+i));
    }
    r.at(10);
    for(const ticket of tickets)await receipt(ticket);
    return {usage};
  };
  await l.decide(T,l.clock);
  const paired=episodes();
  assert.equal(episodes(r.now*1000-1).length,10);
  assert.equal(paired.length,12);
  assert.deepEqual(paired.slice(-2).map(e=>e.id),tickets.map(t=>"room:"+t).sort());
  l.respond=async ()=>({usage});
  await l.decide(r.now=T+45);
  assert.deepEqual(episodes(),paired);
  await receipt(digest("read:9"));
  await receipt(tickets[0]);
  assert.deepEqual(episodes(),paired);
  assert.deepEqual(l.retrospect.events,[]);
}));

for(const until of ["journal retry","restart","next turn"]){
  test("late lamp receipt survives a write lock until "+until,t=>withOwner(async (r,{episodes})=>{
    const reopen=until==="restart",next=until==="next turn";
    const {l}=r,lock=l.journal.connect();
    const studio=await openStudio(l);
    let pending,revision;
    try {
      await dimLamp(r,{async beforeFinish(){
        r.now=T+5; // Room reports first; the lamp ended at +4 but its frame is late.
        await studio.onEvent({type:"record",ticket:digest("read"),action:"read_with",status:"completed"});
        lock.exec("BEGIN IMMEDIATE");
      }});
      [pending]=r.rows();
      revision=l.dwelling.rev;
      assert.equal(pending.execution.stage,"started");
      assert.deepEqual(episodes().map(e=>e.action),["join_reading"]);
      if(reopen)await l.close();
      if(next){
        let seen;
        l.respond=async ({facts})=>{
          seen=[l.journal.key,facts.review.events.map(e=>[e.action,e.ago])];
          lock.exec("ROLLBACK"); // This turn could not reserve its own row.
          return {usage};
        };
        await l.decide(r.now=T+20,l.clock);
        assert.deepEqual(seen,[null,[["lamp_dim",16],["read_with",15]]]);
      }
    } finally {lock.close();}
    if(reopen)await r.reopen(r.now-T+1);
    if(until==="journal retry"){
      t.mock.timers.enable({apis:["setTimeout"]});
      l.start(assert.fail);
      assert.ok(r.now<l.alarm && l.alarm<l.next);
      const delay=Math.ceil((l.alarm-r.now)*1000);
      r.now=l.alarm;
      t.mock.timers.tick(delay);
      assert.equal(l.alarm,l.next);
    }
    const settled=episodes();
    assert.deepEqual(settled.map(e=>[e.action,e.at]),[["lamp_dim",(T+4)*1000],["join_reading",(T+5)*1000]]);
    r.l.emit(r.now+=25);
    assert.deepEqual(episodes(),settled);
    assert.deepEqual(r.rows().map(e=>[e.id,e.status,e.execution.stage]),
      [[pending.id,reopen?"interrupted":"ok","completed"]]);
    assert.deepEqual(r.l.retrospect.events.map(e=>[e.action,e.at]),next?[]:[["lamp_dim",T+4],["read_with",T+5]]);
    assert.deepEqual([r.l.dwelling.rev,r.l.energy.meter(r.now).calls],[revision,next?2:1]);
  }));
}
