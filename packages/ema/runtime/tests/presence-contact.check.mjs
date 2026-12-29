import test from "node:test";
import assert from "node:assert/strict";
import { T, CLIENT, attention, usage, withRoom } from "./presence-fixture.mjs";
import { watch } from "./fixture.mjs";
import { digest } from "../io.mjs";
import { midnight } from "../actor/energy.mjs";

const { COOLDOWN, LEASE, company, publicLine } = await import("../actor/contact.mjs");
const { continuity, TTL } = await import("../actor/memory.mjs");

const reader = run => withRoom(run,{reading:true});
const other = "b".repeat(36);
const beside = {cue:"beside"};
const visit = {cue:"arrival"};
const seated = {kind:"read",seat:"sofaInner"};
const visitor = {seat:"sofa",activity:"sit"};
const unchanged = l => structuredClone([l.activity,l.next,l.since,l.outcome,l.habitat,l.r.cursor.a,l.until]);

test("Public speech is optional, printable, code-point bounded and never a private passage", () => {
  const secret = "不想让别人知道的事情";
  const q = {contact:"near",onMind:{x:{wish:secret}}};
  const speak = (text,state=q,note) => publicLine(state,text,note);
  for (const value of [secret,secret.slice(0,8)+"呀","www.invalid","（独白）","测试".repeat(55),
      "<break>","  (aside)","hello\nworld","https:","999999","１２３４５６","a\u200db",null,123])
    assert.equal(speak(value),null);
  assert.equal(speak("早",{}),null);
  assert.equal(speak("  早  "),"早");
  assert.equal(speak("🌊".repeat(108)),"🌊".repeat(108));
  for (const data of [{lines:[secret]},{items:[[secret]]},{previous:{text:secret}},
      {events:[{feeling:secret}]},{memories:[secret]},{review:{previous:{feeling:secret}}}])
    assert.equal(speak(secret.slice(2,7),{contact:"near",...data}),null);
  assert.equal(speak("唔"+secret+"呀",{contact:"near"},secret),null);
});

test("Clock and attention share perception; only typed context reaches the journal", () => reader(async r => {
  const {l} = r;
  const base = l.question(T);
  assert.equal(base.event,"clock");
  assert.ok((await r.send(0,"near",{cue:"near"})).ok);
  assert.equal(l.question(T).event,"presence");
  let observed;
  l.respond = q => {
    observed = q.facts;
    return {usage,included:["dialogue","reflection","activity","private-sentinel"]};
  };
  assert.ok((await r.send(0,"call",{cue:"near"})).ok);
  assert.ok(observed);
  assert.ok(!("events" in base) && !("events" in observed));
  assert.deepEqual(observed.onMind,Object.values(base.onMind));
  for (const k of ["previous","desk","items","lines","position"])
    assert.deepEqual(observed[k],base[k]);
  assert.deepEqual(r.rows()[0].included,["dialogue","activity","reflection"]);
  assert.ok(!JSON.stringify(r.rows()).includes("private-sentinel"));
  assert.equal(l.energy.meter(T).calls,1);
}));

test("Only displayed captions and the actor's own impression enter the private live view", () => withRoom(async r => {
  const {l}=r;
  for(let i=1;i<=5;i++){
    const text="caption "+i,n=await scheduledGlance(r,text);
    const out=await r.send(n+2,"near",beside);
    assert.equal(out.remark,text);
    assert.ok(!continuity.body(l,r.now).events.some(e=>e.text===text));
    assert.ok((await r.send(n+3,"spoken",{id:out.id})).ok);
  }
  l.memo={text:"reflection sample",at:T};
  l.view.state.memo={text:"private-sentinel",at:T};
  l.lingering={x:"private-sentinel"};
  const body=continuity.body(l,r.now);
  assert.deepEqual(body.events.filter(e=>e.kind==="reflection").map(e=>e.text),["reflection sample"]);
  assert.deepEqual(body.events.filter(e=>e.kind==="displayed").map(e=>e.text),
    ["caption 2","caption 3","caption 4","caption 5"]);
  assert.doesNotMatch(JSON.stringify(body),/private-sentinel|lines/);
  assert.deepEqual(continuity.body(l,r.now+86401).events,[]);
},{reading:true,bound:true}));

async function judge(r,op,focus,options) {
  const {l} = r, arrival = op === "visit";
  const packet = arrival ? visit : beside;
  let seen, pending;
  l.respond = q => {
    seen = l.turn.q;
    pending = r.rows()[0];
    r.now += arrival ? 1 : 2;
    return attention(q,focus,options);
  };
  const out = await r.send(arrival ? 0 : LEASE,op,packet);
  assert.ok(out.ok && out.focus === focus);
  assert.equal(pending.status,"running");
  assert.equal(pending.trigger,op);
  assert.ok(!("offers" in seen || "allowed" in seen));
  assert.ok(seen.contact === packet.cue && seen.lines.length);
  assert.equal(seen.event,arrival ? "arrival" : "call");
  return {out,seen};
}

for (const focus of ["stay","glance","listen"]) {
  test("An arrival offers a single judgment, not physical rights: "+focus, () => reader(async r => {
    const {l} = r;
    const before = unchanged(l), last = l.last_attention;
    for (const [op,fields] of [["visit",{cue:"voice"}],["visit",{...visit,visitor}],
        ["visit",{...visit,touch:"all"}],["call",visit],["near",visit]])
      assert.equal((await r.send(0,op,fields)).reason,"invalid");
    const speech = "那一页我还留着。刚刚看到一处有趣的地方。".repeat(3);
    const {out,seen} = await judge(r,"visit",focus,focus === "stay" ? {} : {publicLine:speech});
    assert.ok(!("touch" in out));
    assert.equal(out.remark,focus === "stay" ? undefined : speech);
    for (const k of ["visitor","touches","nearbySkills"]) assert.ok(!(k in seen));
    assert.deepEqual(unchanged(l),before);
    assert.equal(l.last_attention,last);
    assert.equal((await r.send(2,"visit",visit)).reason,"cooldown");
    const [row] = r.rows();
    assert.equal(row.trigger,"visit");
    assert.equal(row.sense.contact,"arrival");
    if (focus==="stay") assert.equal(row.plan,null);
    else {
      assert.equal(row.plan.wantsSpeech,true);
      const {id} = out;
      for (const patch of [{text:"forged"},{client:other},{id:true},{revision:-1}])
        assert.ok(!(await r.send(3,"spoken",{id,...patch})).ok);
      assert.ok((await r.send(3,"spoken",{id})).ok);
      assert.ok(r.rows()[0].displayed);
      assert.ok(!(await r.send(4,"spoken",{id})).ok);
    }
    for (const value of [CLIENT,speech]) assert.ok(!JSON.stringify(r.rows()).includes(value));
    assert.ok(!l.question(T+4).contact);
    await r.reopen(5);
    assert.equal((await r.send(5,"visit",{...visit,client:other})).reason,"cooldown");
    assert.equal(r.l.energy.meter(T).calls,1);
  }));

  test("A call cannot steal a reading turn; rendering is independently acknowledged: "+focus, () => reader(async r => {
    const {l} = r;
    assert.ok(!l.question(T).contact);
    assert.ok((await r.send(0,"near",beside)).ok);
    assert.equal(l.question(T).contact,"beside");
    assert.equal(r.rows().length,0);
    assert.equal(l.energy.meter(T).calls,0);
    for (const bad of [{x:123},{client:other},{revision:0}])
      assert.ok(!(await r.send(0,"near",{...beside,...bad})).ok);
    assert.ok((await r.send(0,"gone")).ok && !l.question(T).contact);
    await r.send(0,"near",{cue:"near"});
    assert.ok(!l.question(T+LEASE).contact);
    await r.send(LEASE,"near",beside);
    const before = unchanged(l);
    const {out} = await judge(r,"call",focus,{os:"private"});
    assert.equal(out.remaining,focus==="listen"?6000:focus==="glance"?3000:8000);
    assert.deepEqual(unchanged(l),before);
    assert.equal((await r.send(LEASE+2,"call",beside)).reason,"cooldown");
    assert.ok(r.rows().length === 1 && !r.rows()[0].shown);
    for (const value of [CLIENT,"private"]) assert.ok(!JSON.stringify(r.rows()).includes(value));
    let prior = l.r.clock;
    const n = LEASE+3;
    await l.tick(T+n,.25,() => T+n);
    assert.ok(l.r.clock > prior);
    assert.ok(!(await r.send(n,"shown",{id:42})).ok);
    assert.equal((await r.send(n,"shown",{id:out.id})).ok,focus !== "stay");
    assert.ok(!(await r.send(n,"shown",{id:out.id})).ok);
    assert.equal(!!r.rows()[0].shown,focus !== "stay");
    prior = l.r.clock;
    await l.tick(T+n+10,.25,() => T+n+10);
    assert.notEqual(l.r.clock,prior);
    await r.reopen(n+10);
    assert.ok(!r.l.question(T+n+10).contact);
    assert.equal((await r.send(n+10,"call",{cue:"voice"})).reason,"cooldown");
    assert.equal(r.l.energy.meter(T).calls,1);
    assert.deepEqual(r.rows(n+10+TTL),[]);
  }));
}

test("Late visits and exhausted budget cannot produce an effect", async () => {
  for (const reason of ["late","budget"]) await reader(async r => {
    const {l} = r;
    if (reason === "budget") l.energy.cap = 0;
    l.respond = async q => {
      if (reason === "late") r.now+=LEASE+2;
      return attention(q,"listen",{publicLine:"expired"});
    };
    const out = await r.send(0,"visit",visit);
    assert.equal(out.reason,reason === "late" ? "expired" : "budget");
    assert.ok(!l.contact.effect);
    assert.ok(!(await r.send(LEASE+3,"visit",visit)).ok);
    assert.equal(l.energy.meter(T).calls,reason === "budget" ? 0 : 1);
  });
});

test("Touch authority narrows on every sample; a clock decision is delivered only once", () => withRoom(async r => {
  const {l} = r;
  const packet = {cue:"near",visitor,touch:"all"};
  assert.ok(!(await r.send(0,"near",{...packet,touch:"unsafe"})).ok);
  assert.ok(!(await r.send(0,"near",{cue:"near",touch:"all"})).ok);
  assert.ok(!(await r.send(0,"call",{...packet,cue:"voice"})).ok);
  const n = l.next-T;
  assert.ok((await r.send(n,"near",packet)).ok);
  l.respond = async q => {
    const visitor=await q.room("inspect",{object:"visitor"},()=>{});
    assert.deepEqual(visitor.verbs,["glance","listen","hug","pat","kiss"]);
    return attention(q,"glance",{touch:"hug"});
  };
  await l.decide(T+n,() => T+n+1);
  assert.equal((await r.send(n+7,"near",packet)).touch,"hug");
  assert.ok(!("touch" in await r.send(n+7,"near",packet)));
  assert.equal(r.rows()[0].plan.touch,"hug");
  const wake = l.next;
  l.respond = async q => {
    const visitor=await q.room("inspect",{object:"visitor"},()=>{});
    assert.deepEqual(visitor.verbs,["glance","listen","pat","kiss"]);
    return attention(q,"listen",{touch:"kiss"});
  };
  assert.equal((await r.send(n+7,"call",{...packet,touch:"gentle"})).touch,"kiss");
  assert.equal(l.next,wake);
  l.respond = q => attention(q,"listen",{touch:"hug"});
  assert.ok(!("touch" in await r.send(n+8+COOLDOWN,"call",{...packet,touch:"gentle"})));
  assert.ok(!l.question(T+n+9+COOLDOWN+LEASE).contact);
  assert.equal(l.energy.meter(T).calls,3);
}));

test("Local bitsets require an observed visitor, are revision bound and cannot be replayed", () => withRoom(async r => {
  const {l} = r;
  const packet = {cue:"near",visitor,localV2:1<<11};
  assert.ok(!(await r.send(0,"near",{cue:"near",localV2:1})).ok);
  for (const localV2 of [1<<22,0,-1,1.5,true,"1"]) assert.ok(!(await r.send(0,"near",{...packet,localV2})).ok);
  assert.ok((await r.send(0,"near",packet)).ok);
  l.respond = async q => {
    const visitor=await q.room("inspect",{object:"visitor"},()=>{});
    assert.deepEqual(visitor.verbs,["glance","listen"]);
    const plant=await q.room("inspect",{object:"plant.living"},()=>{});
    assert.deepEqual(plant.verbs,["water_living"]);
    return attention(q,"stay",{action:"water_living",object:plant.id});
  };
  assert.equal((await r.send(0,"call",packet)).skill,"water_living");
  assert.ok(!("skill" in await r.send(0,"near",packet)));
  const [row] = r.rows();
  assert.equal(row.plan.skill,"water_living");
  assert.ok(!("skills" in row.sense));
  assert.ok(!l.question(T+LEASE+1).contact);
}));

test("a call hands off only granted objects; a clock turn operates the same lamp once", async () => {
  for (const [kind,action,object,skill] of [
    ["call","lamp_dim","lamp","lamp_dim"], ["call","move","desk","desk"],
    ["timer","stand",undefined,"stand"], ["timer","lamp_dim","lamp",undefined],
  ]) await withRoom(async r=>{
    const packet={cue:"near",visitor,localV2:(1<<7)|(1<<2)|(1<<3)};
    await r.send(0,"near",packet);
    r.l.respond=async view=>{
      const room=(verb,object)=>view.room(verb,object?{object}:{},()=>{});
      const info=await room("inspect");
      assert.equal(info.objects.filter(x=>x.id==="lamp").length,1);
      assert.ok(info.verbs.includes("stand"));
      assert.deepEqual((await room("inspect","visitor")).verbs,["glance","listen"]);
      assert.equal((await room("lamp_dim","visitor")).stage,"rejected");
      if (kind==="call") {
        assert.deepEqual((await room("inspect","desk")).verbs,["move"]);
        assert.deepEqual((await room("inspect","lamp")).verbs,["lamp_dim"]);
        assert.equal((await room("move","bed")).stage,"rejected");
        assert.equal((await room("lamp_off","lamp")).stage,"rejected");
      }
      assert.equal((await room(action,object)).stage,skill?"queued":"started");
      return {usage};
    };
    if (kind==="timer") await r.l.decide(T+1);
    const reply=await r.send(2,kind==="call"?"call":"near",packet);
    assert.equal(reply.skill,skill);
    assert.equal(r.l.dwelling.current?.id,skill?undefined:action);
    assert.equal(r.rows()[0].status,"ok");
  });
});

test("A seating receipt does not invent reading progress or permission and cannot displace occupied hands", async () => {
  await withRoom(async r => {
    const {l} = r;
    const wake = l.next;
    const v = {seat:"sofa",activity:"read"};
    assert.equal((await r.send(0,"near",{cue:"near",visitor:{...v,page:2}})).reason,"invalid");
    assert.equal((await r.send(0,"call",{cue:"voice",visitor:v})).reason,"invalid");
    assert.ok((await r.send(0,"near",{cue:"near",visitor:v})).ok);
    assert.deepEqual(l.question(T).visitor,v);
    assert.ok(!l.question(T+LEASE).visitor);
    const {revision} = l.habitat;
    assert.equal((await r.send(LEASE,"seated",{...seated,note:"no"})).reason,"invalid");
    assert.ok((await r.send(LEASE,"seated",seated)).ok);
    assert.equal((await r.send(LEASE,"seated",{...seated,revision})).reason,"stale");
    assert.ok(l.habitat.at === "sofaInner" && l.habitat.hand === null);
    assert.ok(!l.question(T+LEASE).visitor);
    assert.equal(l.next,wake);
    assert.equal(l.energy.meter(T+LEASE).calls,0);
    assert.deepEqual(r.rows(),[]);
  });
  await reader(async r => assert.equal((await r.send(0,"seated",seated)).reason,"busy"));
});

test("A busy lease keeps a delayed timer private, not blind", () => withRoom(async r => {
  const {l} = r;
  await r.near(0,false);
  await r.serve(1,"lamp_dim");
  l.next=T+LEASE-1;
  let seen;
  l.respond=view=>{ seen=view; return r.observe(view); };
  await r.turn(LEASE-1);
  assert.equal(seen.contact,undefined);
  assert.equal(seen.facts.nearbyChanges[0].after,1);
  assert.equal(company(l,T+LEASE),"unknown");
  await r.near(LEASE+1);
  assert.equal(company(l,T+LEASE+11),"unknown"); // Positive availability still requires a fresh report.
}));

test("Timer backoff still admits a seat and an explicit voice call, never an automatic visit", () => withRoom(async r => {
  const {l} = r;
  l.errors=7;
  l.respond=async()=>({error:"transport",usage});
  await l.decide(T,()=>T);
  l.respond=r.observe;
  const next=T+6*3600;
  assert.equal(l.next,next);
  assert.ok((await r.send(0,"seated",seated)).ok);
  assert.equal(l.habitat.at,seated.seat);
  assert.equal((await r.send(1,"visit",visit)).reason,"busy");
  assert.equal((await r.send(2,"call",beside)).reason,"busy");
  assert.equal(l.energy.meter(T).calls,1);
  assert.ok((await r.send(3,"call",{cue:"voice"})).ok);
  assert.equal((await r.send(4,"call",{cue:"voice"})).reason,"cooldown");
  assert.equal(l.energy.meter(T).calls,2);
  assert.deepEqual([l.errors,l.fault,l.next],[8,"transport",next]);
}));

async function scheduledGlance(r,publicLine) {
  const {l} = r, n = l.next-T;
  await r.send(n,"near",beside);
  l.respond = q => attention(q,"glance",{publicLine});
  await l.decide(T+n,() => T+n+1);
  return n;
}

test("A caption may outlive a glance, not its one-shot receipt; neither is saved as speech", () => reader(async r => {
  const {l} = r, frame=watch(l), publicLine = "测试现场短句。";
  const n = await scheduledGlance(r,publicLine);
  const out = await r.send(n+8,"near",beside);
  assert.equal(out.remark,publicLine);
  assert.equal(out.remaining,0);
  assert.ok(!("remark" in await r.send(n+8,"near",beside)));
  assert.equal(l.energy.meter(T).calls,1);
  assert.ok(r.rows()[0].plan.wantsSpeech);
  for (const value of [r.rows(),l.lease.read(),frame()]) assert.ok(!JSON.stringify(value).includes(publicLine));
  assert.equal((await r.send(n+31,"spoken",{id:out.id})).reason,"stale");
}));

test("Scheduled attention leaves the reader active and needs no second decision", () => reader(async r => {
  const {l} = r, n = await scheduledGlance(r);
  const out = await r.send(n+2,"near",beside);
  assert.equal(out.focus,"glance");
  assert.equal(l.activity,"reading");
  const [row] = r.rows();
  assert.ok(row.trigger === "timer" && row.sense.contact === "beside");
  assert.ok((await r.send(n+2,"shown",{id:out.id})).ok);
  assert.ok((await r.send(n+2,"gone")).ok && !l.question(T+n+2).contact);
  assert.equal(l.energy.meter(T).calls,1);
}));

test("The same visitor keeps the witnessed sip across distance and availability changes, not the old touch grant", () => withRoom(async r => {
  const {l}=r, nearby={...beside,visitor};
  assert.ok((await r.send(0,"seated",{seat:"sofaInner",kind:"tea"})).ok);
  await r.near(1,true,{touch:"all"});
  await r.serve(2,"drink");
  await r.near(3,true,nearby);
  assert.deepEqual(l.contact.allow,[]);
  await r.near(4,false,nearby);
  await r.near(5,true,nearby);
  assert.deepEqual(l.question(T+5).nearbyChanges[0].via,["delivery"]);
  await r.near(6,null);
  await r.near(7);
  assert.equal(l.question(T+7).nearbyChanges,undefined);
}));

test("Returning to the same place cannot revive a caption receipt or a witnessed change", () => withRoom(async r => {
  const {l}=r, speech="等会儿再读。";
  await r.near(0);
  l.respond=async()=>({usage,speech});
  await l.decide(T);
  const {id,revision,remark}=await r.near(1);
  assert.equal(remark,speech);
  await r.serve(1,"lamp_dim");
  assert.equal(l.question(T+1).nearbyChanges[0].object,"lamp");
  for (const [n,object] of [[2,"desk"],[3,l.habitat.at]]) {
    const {world,at,revision}=await l.interact({op:"view"},r.now=T+n);
    const selection={world,at,revision,action:"move",object,turn:digest(object)};
    assert.equal((await l.interact({op:"select",selection},r.now)).stage,"completed");
    assert.equal(l.habitat.at,object);
  }
  assert.equal((await r.send(4,"spoken",{id,revision})).reason,"stale");
  await r.near(5);
  await r.serve(6,"curtain_open");
  assert.deepEqual(l.question(T+6).nearbyChanges.map(x=>x.object),["curtain"]);
}));

for (const change of ["same","next client","busy","interrupted","late"])
  test("World accepted a refill before the reply: "+change, () => withRoom(async r => {
    const {l}=r, line="给你添一点茶。";
    assert.ok((await r.send(0,"seated",{seat:"sofaInner",kind:"tea"})).ok);
    await r.near(1);
    await r.serve(2,"drink");
    const send=l.scene.send.bind(l.scene);
    l.scene.send=async (input,at)=>{
      const receipt=await send(input,at);
      if (input.op==="respond" && receipt.value.ok) {
        if (change==="next client") {
          await r.send(7,"gone");
          r.client=other;
          await r.near(8);
        }
        if (change==="busy") await r.near(7,false);
        if (change==="interrupted") l.input("chat","queued");
        if (change==="late") r.now=T+28;
      }
      return receipt;
    };
    l.respond=q=>attention(q,"stay",{action:"refill",publicLine:line});
    await r.tick(6);
    const [row]=r.rows();
    assert.equal(row.execution.stage,"started");
    assert.equal(row.plan.action,"refill");
    assert.equal(l.dwelling.current.key,row.id);
    assert.equal(l.energy.meter(T).calls,1);
    if (change!=="same") assert.ok(!l.contact.effect);
    const poll=change==="late"?29:9;
    assert.equal((await r.near(poll)).remark,change==="same"?line:undefined);
    assert.equal((await r.near(poll+1)).remark,undefined);
    assert.ok(!JSON.stringify(row).includes(line));
  }));

test("Withdrawing an offer before the first poll drops a queued line, even after resuming", () =>
  withRoom(async r=>{
    await r.tea();
    r.l.respond=q=>attention(q,"listen",{publicLine:"要再喝一点吗？"});
    await r.tick(6);
    assert.ok(r.l.contact.effect?.remark);
    assert.equal((await r.near(7,false)).remark,undefined);
    assert.equal((await r.near(8)).remark,undefined);
  }));

test("A scheduled line needs no fake action and cannot overwrite a physical receipt", async () => {
  for (const action of [undefined,"lamp_dim"]) await withRoom(async r=>{
    const line="这一页很好看。";
    await r.near(1);
    r.l.respond=q=>attention(q,"stay",{action,publicLine:line});
    await r.l.decide(T+2,()=>T+2);
    const out=await r.near(3);
    assert.equal(out.remark,line);
    assert.equal((await r.near(3)).remark,undefined);
    assert.ok((await r.send(4,"spoken",{id:out.id})).ok);
    const [row]=r.rows();
    assert.equal(row.plan.action,action??null);
    assert.equal(row.execution?.stage,action?"started":undefined);
    assert.ok(row.displayed);
  });
});

for (const reply of ["speech","silence","glance","invalid"])
  test("A visitor changing the lamp spares only valid speech on its own: "+reply,()=>withRoom(async r=>{
    await r.near(0);
    const line="想听听你今天的事。";
    r.l.respond=async view=>{
      if (reply==="glance") assert.equal((await view.room("glance",{object:"visitor"},()=>{})).stage,"queued");
      await r.serve(1,"lamp_dim");
      assert.deepEqual(await view.room("inspect",{},()=>{}),{stage:"rejected",reason:"expired"});
      return {usage,speech:reply==="silence"?undefined:reply==="invalid"?"[私语]":line};
    };
    await r.l.decide(T,()=>r.now);
    const out=await r.near(2);
    assert.equal(r.rows()[0].status,reply==="speech"?"ok":"expired");
    assert.equal(out.remark,reply==="speech"?line:undefined);
    assert.notEqual(out.focus,"glance");
  }));

test("Malformed calls, late answers and the midnight hold fence are isolated from ordinary planner health", () =>
  reader(async r => {
    const {l} = r, voice = {cue:"voice"};
    l.respond = async q => {
      assert.equal((await q.room("move",{object:"bed"},()=>{})).stage,"rejected");
      return {usage,error:"action"};
    };
    assert.equal((await r.send(0,"call",voice)).reason,"unconfirmed");
    assert.equal(r.rows()[0].status,"failed");
    assert.equal(l.habitat.at,"sofaWindow");
    assert.equal(l.health().mode,"ready");
    l.respond = q => { r.now+=LEASE+1; return attention(q,"listen"); };
    assert.equal((await r.send(COOLDOWN+1,"call",voice)).reason,"expired");
    assert.equal(l.contact.effect,null);
    const n = midnight(T)-T-10;
    assert.equal((await r.send(n,"call",voice)).reason,"budget");
    assert.equal(r.rows(n)[0].status,"budget");
    assert.equal(l.energy.meter(T).calls,2);
  }));
