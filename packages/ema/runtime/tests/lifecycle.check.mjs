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
    const next=b.hold(reset);
    assert.throws(()=>b.settle(next,{...usage,output:1e6}),{blocked:true});
    assert.equal(a.meter(reset).spent,price({...usage,output:1e6})/CNY);
  } finally { a.close(); b.close(); }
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

test("sleep waits for a completion event; no model or sampling timer",async()=>{
  const l=await fixture({now,clock:()=>now,active:()=>true});
  try {
    begin(l.body,"sleep",now,600);
    const alarm=l.next,meter=l.energy.meter(now);
    l.emit(now);
    l.start(assert.fail);
    assert.equal(l.attention.next(l,now).at,Infinity);
    assert.equal(l.alarm,now+55); // projection only
    assert.equal(l.next,alarm);
    assert.equal(l.dwelling.current.id,"sleep");
    assert.deepEqual(l.energy.meter(now),meter);
  } finally { await l.close(); }
});

test("shutdown drains a pending decision before handing the lease to a successor",async()=>{
  const started=Promise.withResolvers(), reply=Promise.withResolvers();
  const life=await fixture({now,observe:async view=>{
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
  const successor=await fixture({home:life.home,now:now+1});
  try {
    assert.equal(successor.next,now+600);
    assert.equal(successor.energy.meter(now).calls,1);
    assert.equal(read(life.store).pending,false);
  } finally { await successor.close(); }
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
