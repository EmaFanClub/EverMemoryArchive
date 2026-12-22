import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,rmSync,symlinkSync,existsSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture } from "./fixture.mjs";
import { read,save } from "../life/io.mjs";
import { CNY,CAP,HOLD,Energy,day,midnight,price } from "../life/energy.mjs";
import { acquireLifeLease } from "../../src/life-lease.ts";
import { driveLife } from "../../src/life-cycle.ts";
const {withDeparture,handle}=await import("../life/gate.mjs");
const {runOwner}=await import("../life/standalone.mjs");
const {fixtureBook}=await import("../life/reading.mjs");
const {SCOPE}=await import("../life/course.mjs");
const {begin}=await import("../life/dwelling.mjs");
const now=1797819000;
const usage={cache_read:4500,cache_write:2000,output:130};
const options={clock:()=>now,book:fixtureBook(),brain:()=>{throw Error("unexpected")}};
function temp(t) {
  const home=mkdtempSync(join(tmpdir(),"lease-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  return home;
}

test("the shared monetary reservation survives restarts, competing writers and the local day boundary",t=>{
  const dir=temp(t);
  let a=new Energy(dir);
  assert.equal(price({cache_read:1e6,cache_write:1e6,output:1e6})/CNY,4.84);
  for (const cache_write of [-1,0.25,"10",true,2**53]) assert.throws(()=>price({...usage,cache_write}));
  const id=a.hold(now);
  a.close();
  a=new Energy(dir);
  const b=new Energy(dir);
  try {
    assert.equal(a.meter(now).held,HOLD/CNY);
    a.settle(id,usage);
    assert.equal(a.meter(now).spent,.0023);
    assert.throws(()=>b.settle(id,usage));
    a.db.prepare("INSERT INTO meals(d,at,cost) VALUES(?,?,?)").run(day(now),now,CAP-price(usage)-HOLD);
    assert(a.hold(now));
    assert.equal(b.hold(now),null);
    assert.equal(b.meter(now).left,0);
    const reset=midnight(now);
    assert.equal(b.hold(reset-1),null);
    assert.equal(a.meter(reset).left,CAP/CNY);
    const next=b.hold(reset);
    assert.throws(()=>b.settle(next,{...usage,output:1e6}),{blocked:true});
    assert.equal(a.meter(reset).spent,price({...usage,output:1e6})/CNY);
  } finally { a.close(); b.close(); }
});

test("no second clock in a passive world; failed listener releases the same writer lease",async t=>{
  const events=[];
  await driveLife({
    frame(){events.push("tick");return {now,next:0,prevent:true,errors:0}},
    idle(){events.push("idle")},
    wait(){events.push("yield");return false},
  });
  assert.deepEqual(events,["tick","idle","yield"]);
  const home=temp(t);
  const listeners=process.listenerCount("SIGTERM");
  await assert.rejects(runOwner(home,options,{listen(){throw Error("listener")}}),/listener/);
  assert.equal(listeners,process.listenerCount("SIGTERM"));
  const l=await fixture({home,now});
  try {
    await assert.rejects(fixture({home,now}),/busy/);
    assert.equal(l.next,now+5);
  } finally { await l.close(); }
});

test("a crash after applying a plan preserves the longer deadline; fractional checkpoints round up",async()=>{
  const l=await fixture({now,brain:()=>({usage,plan:{action:"rest",seconds:3600},
    lifeUpdate:{course:{v:1,scope:SCOPE},audit:{}}})});
  let snapshot;
  const persist=l.persist.bind(l);
  l.persist=()=>{persist();if(l.pause)snapshot=read(l.store)};
  try { await l.decide(now); } finally { await l.close(); }
  assert(snapshot.pending && snapshot.next===now+3600);
  snapshot.next+=.25;
  save(l.store,snapshot);
  const b=await fixture({home:l.home,now:now+1});
  try {
    assert.equal(b.next,now+3601);
    await b.tick(now+301,1);
    assert.equal(b.energy.meter(now).calls,1);
    assert.equal(b.next,now+3601);
  } finally { await b.close(); }
});

test("overlapping clocks cannot replay a decision or replace the active frame",async()=>{
  const started=Promise.withResolvers(),reply=Promise.withResolvers();
  let calls=0;
  const life=await fixture({now,brain:()=>{calls++;started.resolve();return reply.promise}});
  try {
    const first=life.tick(now+5,1);
    await started.promise;
    await Promise.all([life.tick(now+99,1),life.decide(now+98)]);
    assert.equal(life.input.now,now+5);
    assert((await handle(life,{op:"world.view"},null)).reason==="unbound");
    assert(!(await handle(life,{op:"operator.invitation",nonce:"a".repeat(64)})).ok);
    reply.resolve({plan:{action:"rest",seconds:600},usage});
    await first;
    assert.equal(life.next,now+605);
    assert.equal(calls,1);
    assert.equal(life.energy.meter(now).calls,1);
  } finally { await life.close(); }
});

test("sleep only polls for a brief display receipt and keeps its alarm and budget",async()=>{
  const l=await fixture({now});
  try {
    begin(l,"sleep",now,600);
    const waits=[],alarm=l.next,meter=l.energy.meter(now);
    const gate={wait(seconds) {
      waits.push(seconds);
      // A stale display expires; the actual lease and schedule remain intact.
      l.glance={until:now*1000-1};
    }};
    await l.serve(gate,()=>waits.length>1 || (!!waits.length&&!l.glance));
    assert.equal(waits.length,1);
    assert(waits[0]>0 && waits[0]<=.35);
    assert.equal(l.next,alarm);
    assert.equal(l.dwelling.current.id,"sleep");
    assert.deepEqual(l.energy.meter(now),meter);
  } finally { await l.close(); }
});

test("a single operator opening can end quietly and never becomes a visit or a retry",async()=>{
  let calls=0;
  const open=home=>fixture({now,home,brain:q=>{
    calls++;
    assert(q.courseFrame.opening);
    return {plan:{action:"rest",seconds:300},usage};
  }});
  const channel=Object.assign(()=>assert.fail("no delivery"),{open:()=>true});
  let l=await open();
  try {
    l.channel=channel;
    assert(!(await withDeparture(l,now,now-299)).ok);
    assert(!(await withDeparture(l,now,0)).ok);
    assert.equal(calls,0);
    assert.deepEqual(await withDeparture(l,now,now-301),{ok:true,stage:"quiet"});
    assert(!l.opening && !l.onceAway && !l.departed && !l.lineAttempt);
    await l.close();
    l=await open(l.home);
    l.channel=channel;
    assert(!(await withDeparture(l,now+90,now-301)).ok);
    assert(calls===1 && !l.pendingLine);
  } finally { await l.close(); }
});

test("shutdown drains a pending decision before handing the lease to a successor",async()=>{
  const started=Promise.withResolvers(), reply=Promise.withResolvers();
  const life=await fixture({now,brain:()=>{started.resolve();return reply.promise}});
  const turn=life.decide(now);
  await started.promise;
  const a=life.close(), b=life.close();
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(read(life.store).pending,true);
    await assert.rejects(fixture({home:life.home,now}),/busy/);
    await life.tick(now+100,10);
  } finally {
    reply.resolve({plan:{action:"rest",seconds:600},usage});
    await Promise.all([turn,a,b]);
  }
  const successor=await fixture({home:life.home,now:now+1});
  try {
    assert.equal(successor.next,now+600);
    assert.equal(successor.energy.meter(now).calls,1);
    assert.equal(read(life.store).pending,false);
  } finally { await successor.close(); }
});

test("shutdown interrupts an idle gate without scheduling another decision",async()=>{
  const life=await fixture({now});
  const started=Promise.withResolvers(), done=Promise.withResolvers();
  let interrupted=0;
  const serving=life.serve({
    wait(){started.resolve();return done.promise},
    interrupt(){interrupted++;done.resolve()},
  },()=>false);
  await started.promise;
  try { await life.close(); } finally { done.resolve(); await serving; }
  assert.equal(interrupted,1);
  assert.equal(read(life.store).last_call,0);
});

test("a refused reservation is a deferral, not a successful decision or a model failure",async()=>{
  const {reduceFrame}=await import("../life/feed.mjs");
  const life=await fixture({now});
  try {
    life.energy.cap=0;
    await life.decide(now);
    assert.equal(life.next,midnight(now)+2);
    assert.equal(life.energy.meter(now).calls,0);
    const out=reduceFrame(read(life.out),true,now);
    assert.equal(out.status,"deferred");
    assert.equal(out.timing.fault,"budget_limit");
    assert.equal(out.budget,undefined);
    assert.equal(reduceFrame(read(life.out),false,now).timing,undefined);
  } finally { await life.close(); }
});

test("an operator receives deferred rather than a false silence on exhausted budget",async()=>{
  const l=await fixture({now});
  l.channel=Object.assign(()=>assert.fail("no delivery"),{open:()=>true});
  l.energy.cap=0;
  try {
    assert.deepEqual(await withDeparture(l,now,now-301),{ok:true,stage:"deferred"});
    assert.equal(l.lastOpportunity,now);
    assert.equal(l.energy.meter(now).calls,0);
    assert(!(await withDeparture(l,now,now-301)).ok);
  } finally { await l.close(); }
});

test("a switched parent directory cannot create a writer in a different home",t=>{
  const root=temp(t), real=join(root,"real"), alias=join(root,"alias");
  mkdirSync(join(real,"state"),{recursive:true});
  symlinkSync(real,alias,process.platform==="win32"?"junction":"dir");
  assert.throws(()=>acquireLifeLease(join(alias,"state")),/invalid_binding/);
  assert.equal(existsSync(join(real,"state","writer.sqlite")),false);
});
