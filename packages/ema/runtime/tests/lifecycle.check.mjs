import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,rmSync,symlinkSync,existsSync,mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture } from "./fixture.mjs";
import { read,save } from "../io.mjs";
import { CNY,CAP,HOLD,Energy,day,midnight,price } from "../actor/energy.mjs";
import { acquireArchiveWriter } from "../../src/archive-writer.ts";

const {page}=await import("../actor/journal.mjs");
const {handle}=await import("../actor/gate.mjs");
const {begin}=await import("../hd0/dwelling.mjs");
const now=1797819000;
const usage={cache_read:4500,cache_write:2000,output:130};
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
    a.cap=b.cap=2*HOLD;
    const next=b.hold(reset), actual={cache_write:65536,cache_read:1,output:4096};
    assert.equal(price(actual),HOLD+4);
    b.settle(next,actual);
    assert.equal(a.meter(reset).spent,price(actual)/CNY);
    assert.equal(a.meter(reset).held,0);
    assert.throws(()=>a.settle(next,actual),/already accounted/);
    assert.equal(a.hold(reset),null);
  } finally { a.close(); b.close(); }
});

test("an old reservation overrun no longer freezes the actor, but the ledger still defers until renewal",async()=>{
  const prior=await fixture({now});
  try { prior.energy.settle(prior.energy.hold(now),{...usage,output:20000}); }
  finally { await prior.close(); }
  save(prior.store,{...read(prior.store),prevent:true});
  let calls=0;
  const l=await fixture({home:prior.home,now,observe:()=>{ calls++; return {usage}; }});
  try {
    l.energy.cap=2*HOLD;
    await l.tick(l.next,1);
    assert.equal(l.next,midnight(now)+2);
    assert.equal(l.fault,"budget_limit");
    assert.equal(calls,0);
    assert.ok(!Object.hasOwn(read(l.store),"prevent"));
    await l.tick(l.next,1);
    assert.equal(calls,1);
  } finally { await l.close(); }
});

test("one actor writer per archive; its first quiet deadline needs no World alarm",async t=>{
  const home=temp(t);
  const l=await fixture({home,now});
  try {
    await assert.rejects(fixture({home,now}),/busy/);
    assert.equal(l.next,now+5);
  } finally { await l.close(); }
});

test("a crash after applying a plan preserves the longer deadline; fractional checkpoints round up",async()=>{
  const l=await fixture({now,idleUntil:t=>t+3600,observe:async view=>{await view.act("rest");return {usage};}});
  let snapshot;
  const persist=l.persist.bind(l);
  l.persist=(...args)=>{persist(...args);if(l.pause)snapshot=read(l.store)};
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
  const life=await fixture({now,observe:async view=>{calls++;started.resolve();await reply.promise;await view.act("rest");return {usage}}});
  try {
    const first=life.tick(now+5,1);
    await started.promise;
    await Promise.all([life.tick(now+99,1),life.decide(now+98)]);
    assert.equal(life.turn.start,now+5);
    assert((await handle(life,{op:"world.view"},null)).reason==="unbound");
    assert(!(await handle(life,{op:"operator.invitation",nonce:"a".repeat(64)})).ok);
    reply.resolve();
    await first;
    assert.equal(life.next,now+605);
    assert.equal(calls,1);
    assert.equal(life.energy.meter(now).calls,1);
  } finally { await life.close(); }
});

test("a sleeping resident keeps the remote Room live without sampling the World or waking the model",async t=>{
  let at=now, active=true, failure;
  const l=await fixture({now,clock:()=>at,active:()=>active});
  try {
    t.mock.timers.enable({apis:["setTimeout"]});
    const send=t.mock.method(l.scene,"send");
    const publish=t.mock.method(l,"publish",time=>{l.projected=time;});
    begin(l.body,"sleep",now,600);
    const alarm=l.next,meter=l.energy.meter(now);
    l.advance_world(now,0);
    l.start(reason=>{failure=reason});
    assert.equal(l.attention.next(l,now).at,Infinity);
    for (let i=1;i<=2;i++) {
      at+=25;
      t.mock.timers.tick(25000);
      assert.equal(read(l.out).at,at);
    }
    assert.equal(publish.mock.callCount(),2);
    active=false;
    at+=25;
    t.mock.timers.tick(25000);
    assert.equal(failure,"invalid_binding");
    assert.equal(read(l.out).at,now+50);
    assert.equal(send.mock.callCount(),0);
    assert.equal(l.next,alarm);
    assert.equal(l.dwelling.current.id,"sleep");
    assert.deepEqual(l.energy.meter(now),meter);
  } finally { await l.close(); }
});

test("a long observation keeps projecting deciding, never a second observation or an invented completion",async t=>{
  let at=now;
  const waiting=Promise.withResolvers(),release=Promise.withResolvers();
  const l=await fixture({now,clock:()=>at,observe:()=>{waiting.resolve();return release.promise}});
  t.mock.timers.enable({apis:["setTimeout"]});
  const send=t.mock.method(l.scene,"send");
  l.emit(now);
  l.start(assert.fail);
  const task=l.decide(now,()=>at);
  try {
    await waiting.promise;
    const first=read(l.out);
    for (let i=1;i<=2;i++) {
      at+=25;
      t.mock.timers.tick(25000);
      const current=read(l.out);
      assert.equal(current.at,at);
      assert.equal(current.seq,first.seq+i);
      assert.equal(current.attention.mode,"deciding");
      assert.deepEqual(current.habitat,first.habitat);
    }
    assert.equal(send.mock.callCount(),1); // initial sense only
    assert.equal(l.energy.meter(at).calls,1);
    // A live World can refuse a view as busy. Neither reply renews it early.
    const execute=t.mock.method(l.body,"execute");
    for (const busy of [false,true]) {
      const world=Promise.withResolvers();
      execute.mock.mockImplementationOnce(()=>world.promise);
      const pending=l.interact({op:"view"},at);
      at+=25;
      t.mock.timers.tick(25000);
      const beforeReply=read(l.out).at;
      if (busy) {
        world.reject(Error("busy"));
        await assert.rejects(pending,/busy/);
      } else { world.resolve(); await pending; }
      assert.equal(beforeReply,at-25);
      at++;
      t.mock.timers.tick(1000);
      assert.equal(read(l.out).at,at);
      assert.equal(read(l.out).attention.mode,"deciding");
    }
    release.resolve({usage});
    await task;
    assert.equal(read(l.out).attention.mode,"ready");
    assert.equal(l.next,at+600);
  } finally { release.resolve({usage}); await task; await l.close(); }
});

for (const managed of [false,true]) test("shutdown drains a pending decision, managed="+managed,async()=>{
  const started=Promise.withResolvers(), reply=Promise.withResolvers();
  const life=await fixture({now,active:managed?()=>true:undefined,observe:async view=>{
    started.resolve();await reply.promise;
    assert.deepEqual(await view.act("rest"),{stage:"rejected",reason:"expired"});
    return {usage};
  }});
  const turn=life.decide(now);
  await started.promise;
  const a=life.close(), b=life.close();
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(read(life.store).pending,true);
    await assert.rejects(fixture({home:life.home,now}),/busy/);
    await life.tick(now+100,10);
  } finally {
    reply.resolve();
    await Promise.all([turn,a,b]);
  }
  assert.equal(page(life.home,now).rows[0].status,managed?"interrupted":"ok");
  assert.equal(read(life.store).pending,managed);
  const successor=await fixture({home:life.home,now:now+1});
  try {
    assert.equal(successor.next,now+(managed?301:600));
    await successor.tick(now+300,1);
    assert.equal(successor.energy.meter(now).calls,1);
  } finally { await successor.close(); }
  assert.equal(read(life.store).pending,false);
});

test("shutdown disarms an idle actor without scheduling another decision",async()=>{
  const life=await fixture({now,clock:()=>now});
  life.emit(now);
  life.start(assert.fail);
  assert.equal(life.alarm,now+5);
  await life.close();
  assert.equal(life.timer.hasRef(),false);
  assert.equal(read(life.store).last_call,0);
});

test("a refused reservation is a deferral, not a successful decision or a model failure",async()=>{
  const {reduceFrame}=await import("../hd0/frame.mjs");
  const life=await fixture({now});
  try {
    life.energy.cap=0;
    await life.decide(now);
    assert.equal(life.next,midnight(now)+2);
    assert.equal(life.energy.meter(now).calls,0);
    assert.equal(page(life.home,now).rows[0].reason,null);
    const out=reduceFrame(read(life.out),true,now);
    assert.equal(out.status,"deferred");
    assert.equal(out.timing.fault,"budget_limit");
    assert.equal(out.budget,undefined);
    assert.equal(reduceFrame(read(life.out),false,now).timing,undefined);
  } finally { await life.close(); }
});

test("a switched parent directory cannot create a writer in a different home",t=>{
  const root=temp(t), real=join(root,"real"), alias=join(root,"alias");
  mkdirSync(join(real,"state"),{recursive:true});
  symlinkSync(real,alias,process.platform==="win32"?"junction":"dir");
  assert.throws(()=>acquireArchiveWriter(join(alias,"state")),/invalid_binding/);
  assert.equal(existsSync(join(real,"state","writer.sqlite")),false);
});

test("silence finishes one task without choosing or performing a World action", async()=>{
  const l=await fixture({now,observe:async()=>({usage})});
  try {
    await l.decide(now);
    const [row]=page(l.home,now+1).rows;
    assert.deepEqual([row.status,row.plan,row.execution],["ok",null,undefined]);
    assert.equal(l.energy.meter(now).calls,1);
    assert.equal(l.next,now+600);
  } finally { await l.close(); }
});

test("a World push refreshes the current task, not a second model turn",async()=>{
  let t=now;
  const l=await fixture({now,clock:()=>t,observe:async view=>{
    const first=await view.act("lamp_dim");
    assert.deepEqual(first,{id:"lamp_dim",stage:"started"});
    assert.deepEqual(view.current().offers,[]);
    t+=5;
    l.advance_world(t,5);
    const live=view.current();
    assert.deepEqual(live.receipt,{id:"lamp_dim",stage:"completed"});
    assert.ok(live.offers.some(o=>o.id==="rest"));
    assert.deepEqual(await view.act("rest"),{id:"rest",stage:"completed"});
    return {usage};
  }});
  try {
    await l.decide(now,()=>t);
    const rows=page(l.home,t+1).rows;
    assert.deepEqual(rows.map(r=>[r.plan?.action,r.status]),[["rest","ok"],["lamp_dim","ok"]]);
    assert.equal(rows[1].execution.stage,"completed");
    assert.equal(l.energy.meter(now).calls,1);
  } finally { await l.close(); }
});

test("a stale Room request still projects the completion carried by its reply once",async()=>{
  let t=now;
  const l=await fixture({now,clock:()=>t});
  try {
    const packet=(op,skill)=>({op,skill,client:"a".repeat(36),revision:l.habitat.revision,serial:l.dwelling.rev});
    assert.ok((await l.signal(packet("house","lamp_dim"),t)).ok);
    const stale=packet("serve","curtain_open");
    t=l.dwelling.current.end;
    // HD0 advances before checking the request. No separate timer push follows.
    assert.ok(l.body.advance(t,t-now));
    assert.equal((await l.signal(stale,t)).reason,"stale");
    const frame=read(l.out);
    assert.equal(read(l.store).dwelling.last.status,"completed");
    assert.equal(frame.habitat.revision,l.habitat.revision);
    assert.ok(!frame.home.active);
    assert.equal((await l.signal(stale,t)).reason,"stale");
    assert.equal(read(l.out).seq,frame.seq);
    assert.equal(l.energy.meter(t).calls,0);
  } finally { await l.close(); }
});

test("another visitor's World change does not grant a stale task a new menu",async()=>{
  let query,choice;
  const l=await fixture({now,observe:async view=>{
    const reply=await l.signal({op:"serve",skill:"lamp_dim",client:"a".repeat(36),
      revision:l.habitat.revision,serial:l.dwelling.rev},now);
    assert.equal(reply.ok,true);
    query=view.current();
    choice=await view.act("lamp_bright");
    return {usage};
  }});
  try {
    await l.decide(now);
    assert.equal(query,undefined);
    assert.deepEqual(choice,{stage:"rejected",reason:"expired"});
    assert.equal(l.dwelling.lamp,1);
  } finally { await l.close(); }
});

test("a withdrawn notice expires before admission without clearing or repeating the last fault",async()=>{
  const l=await fixture({now,observe:()=>({error:"transport"})});
  try {
    await l.decide(now);
    assert.equal(l.next,now+300);
    const withdraw=l.attention.notice("qq",l.next,()=>true), submit=l.observe;
    l.observe=view=>{withdraw();return submit(view);};
    await l.tick(l.next,1);
    const [retry]=page(l.home,now+300).rows;
    assert.deepEqual([retry.status,retry.reason,l.errors,l.fault,l.energy.meter(now).calls],
      ["expired",null,1,"transport",1]);
  } finally { await l.close(); }
});
