import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,realpathSync,rmSync,symlinkSync,existsSync,mkdirSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture,watch } from "./fixture.mjs";
import { pageFor } from "./presence-page.mjs";
import { openStudio } from "./studio-peer.mjs";
import { digest,save } from "../io.mjs";
import { CNY,CAP,HOLD,Energy,day,midnight,price } from "../actor/energy.mjs";
import { acquireArchiveWriter,readArchiveCheckpoint } from "../../src/archive-writer.ts";

const {page}=await import("../actor/journal.mjs");
const {handle}=await import("../actor/gate.mjs");
const {begin}=await import("../hd0/dwelling.mjs");
const now=1797819000;
const usage={cache_read:4500,cache_write:2000,output:130};
function temp(t) {
  const home=realpathSync.native(mkdtempSync(join(tmpdir(),"lease-")));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  return home;
}

// Register the close before fixture registers removal of its temporary home.
async function open(t, options={}) {
  let actor;
  t.after(()=>actor?.close());
  actor=await fixture({now,...options});
  return actor;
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

test("an old reservation overrun no longer freezes the actor, but the ledger still defers until renewal",async t=>{
  let l;
  t.after(()=>l?.close());
  const home=temp(t),energy=new Energy(home);
  try { energy.settle(energy.hold(now),{...usage,output:20000}); }
  finally { energy.close(); }
  save(join(home,"resume.json"),{next:now+5,prevent:true});
  let calls=0;
  l=await fixture({home,now,observe:()=>{ calls++; return {usage}; }});
  l.energy.cap=2*HOLD;
  await l.tick(l.next,1);
  assert.equal(l.next,midnight(now)+2);
  assert.equal(l.fault,"budget_limit");
  assert.equal(calls,0);
  assert.ok(!Object.hasOwn(l.lease.read(),"prevent"));
  await l.tick(l.next,1);
  assert.equal(calls,1);
});

test("one actor writer per archive; its first quiet deadline needs no World alarm",async t=>{
  const l=await open(t);
  await assert.rejects(fixture({home:l.home,now}),/busy/);
  assert.equal(l.next,now+5);
});

test("a crash after applying a plan preserves the longer deadline; fractional checkpoints round up",async t=>{
  let b;
  t.after(()=>b?.close());
  const l=await fixture({now,idleUntil:t=>t+3600,observe:async view=>{await view.room("rest",{},()=>{});return {usage};}});
  let snapshot;
  const persist=l.persist.bind(l);
  l.persist=(...args)=>{persist(...args);if(l.pause)snapshot=l.lease.read()};
  try { await l.decide(now); } finally { await l.close(); }
  assert(snapshot.pending && snapshot.next===now+3600);
  const writer=acquireArchiveWriter(l.home);
  try { writer.commit({},{...snapshot,next:snapshot.next+.25}); }
  finally { writer.close(); }
  b=await fixture({home:l.home,now:now+1});
  assert.equal(b.next,now+3601);
  await b.tick(now+301,1);
  assert.equal(b.energy.meter(now).calls,1);
  assert.equal(b.next,now+3601);
});

function pausedObserver(t) {
  const ready=Promise.withResolvers(),reply=Promise.withResolvers();
  const release=()=>reply.resolve({usage});
  t.after(release);
  const observe=t.mock.fn(view=>{
    ready.resolve(view);
    return reply.promise;
  });
  return {observe,ready:ready.promise,release};
}

async function deciding(t,start,options) {
  const {observe,ready,release}=pausedObserver(t);
  const l=await open(t,{...options,observe});
  const task=start(l);
  function finish() {
    release();
    return task;
  }
  return {l,view:await ready,finish,observe};
}

test("overlapping clocks cannot replay a decision or replace the active frame",async t=>{
  const {l:life,view,finish,observe}=await deciding(t,l=>l.tick(now+5,1));
  await Promise.all([life.tick(now+99,1),life.decide(now+98)]);
  assert.equal(life.turn.start,now+5);
  assert((await handle(life,{op:"world.view"},null)).reason==="unbound");
  assert(!(await handle(life,{op:"operator.invitation",nonce:"a".repeat(64)})).ok);
  await view.room("rest",{},()=>{});
  await finish();
  assert.equal(life.next,now+605);
  assert.equal(observe.mock.callCount(),1);
  assert.equal(life.energy.meter(now).calls,1);
});

async function projecting(t,options) {
  let at=now;
  const clock=()=>at;
  const l=await open(t,{clock,...options});
  t.mock.timers.enable({apis:["setTimeout"]});
  const send=t.mock.method(l.scene,"send");
  function tick(seconds) {
    at+=seconds;
    t.mock.timers.tick(seconds*1000);
  }
  return {l,clock,send,tick};
}

test("watching sleep needs only an initial snapshot, not a clock, a World sample or a model call",async t=>{
  let active=true;
  const {l,clock,send,tick}=await projecting(t,{active:()=>active});
  begin(l.body,"sleep",now,600);
  const alarm=l.next,meter=l.energy.meter(now);
  l.advance_world(now,0);
  l.start(assert.fail);
  assert.equal(l.attention.next(l,now).at,Infinity);
  assert.equal(l.alarm,undefined);
  const frames=[];
  const leave=l.watch(value=>frames.push(value));
  assert.equal(frames.length,1);
  assert.equal(frames[0].at,now);
  assert.equal(l.alarm,undefined);
  tick(90);
  const late=watch(l);
  assert.equal(late().at,clock());
  assert.equal(late().seq,frames[0].seq);
  assert.deepEqual(late().habitat,frames[0].habitat);
  leave();
  tick(90);
  assert.equal(frames.length,1);
  assert.equal(late().at,now+90);
  assert.equal(l.alarm,undefined);
  active=false;
  await assert.rejects(l.step(clock(),clock),/invalid_binding/);
  assert.equal(late().at,now+90);
  assert.equal(send.mock.callCount(),0);
  assert.equal(l.next,alarm);
  assert.equal(l.dwelling.current.id,"sleep");
  assert.deepEqual(l.energy.meter(now),meter);
});

test("a late viewer sees the same pending decision; only a real completion changes it",async t=>{
  const {observe,ready,release}=pausedObserver(t);
  const {l,clock,send,tick}=await projecting(t,{observe}),frame=watch(l);
  l.start(assert.fail);
  const task=l.decide(now,clock);
  await ready;
  const first=frame();
  assert.equal(first.attention.mode,"deciding");
  tick(50);
  const late=watch(l);
  assert.equal(late().seq,first.seq);
  assert.equal(late().attention.mode,"deciding");
  assert.deepEqual(late().habitat,first.habitat);
  assert.equal(frame(),first);
  assert.equal(send.mock.callCount(),1); // initial sense only
  assert.equal(l.energy.meter(clock()).calls,1);
  // The World may refuse a view as busy. Neither reply completes a decision.
  const execute=t.mock.method(l.body,"execute");
  for (const busy of [false,true]) {
    const world=Promise.withResolvers();
    execute.mock.mockImplementationOnce(()=>world.promise);
    const pending=l.interact({op:"view"},clock());
    tick(30);
    assert.equal(frame(),first);
    if (busy) {
      world.reject(Error("busy"));
      await assert.rejects(pending,/busy/);
    } else { world.resolve(); await pending; }
    tick(1);
    assert.equal(frame(),first);
    assert.equal(late().attention.mode,"deciding");
  }
  release();
  await task;
  assert.equal(frame().attention.mode,"ready");
  assert.ok(frame().seq>first.seq);
  assert.deepEqual(late(),frame());
  assert.equal(observe.mock.callCount(),1);
  assert.equal(l.next,clock()+600);
});

for (const managed of [false,true]) test("shutdown drains a pending decision, managed="+managed,async t=>{
  const {l:life,view,finish}=await deciding(t,l=>l.decide(now),{active:managed?()=>true:undefined});
  const a=life.close(), b=life.close();
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(life.lease.read().pending,true);
    await assert.rejects(fixture({home:life.home,now}),/busy/);
    await life.tick(now+100,10);
    assert.deepEqual(await view.room("rest",{},()=>{}),{stage:"rejected",reason:"expired"});
  } finally {
    await Promise.all([finish(),a,b]);
  }
  assert.equal(page(life.home,now).rows[0].status,managed?"interrupted":"ok");
  assert.equal(readArchiveCheckpoint(life.home).pending,managed);
  const successor=await fixture({home:life.home,now:now+1});
  try {
    assert.equal(successor.next,now+(managed?301:600));
    await successor.tick(now+300,1);
    assert.equal(successor.energy.meter(now).calls,1);
  } finally { await successor.close(); }
  assert.equal(readArchiveCheckpoint(life.home).pending,false);
});

test("shutdown disarms an idle actor without scheduling another decision",async()=>{
  const life=await fixture({now,clock:()=>now});
  life.emit(now);
  life.start(assert.fail);
  assert.equal(life.alarm,now+5);
  await life.close();
  assert.equal(life.timer.hasRef(),false);
  const saved=readArchiveCheckpoint(life.home);
  assert.equal(saved.next,now+5);
  assert.equal(saved.pending,false);
});

test("a refused reservation is a deferral, not a successful decision or a model failure",async t=>{
  const {reduceFrame}=await import("../hd0/frame.mjs");
  const life=await open(t),latest=watch(life);
  life.energy.cap=0;
  await life.decide(now);
  assert.equal(life.next,midnight(now)+2);
  assert.equal(life.energy.meter(now).calls,0);
  assert.equal(page(life.home,now).rows[0].reason,null);
  const frame=latest();
  const out=reduceFrame(frame,true,now);
  assert.equal(out.status,"deferred");
  assert.equal(out.timing.fault,"budget_limit");
  assert.equal(out.budget,undefined);
  assert.deepEqual(out.home,frame.home);
  assert.deepEqual(out.habitat,frame.habitat);
  const publicView=reduceFrame(frame,false,now);
  assert(!publicView.timing && !publicView.home && !publicView.habitat && !publicView.activity);
  for(const [mode,fault] of [["deferred","auth"],["blocked","timeout"]]){
    const denied=reduceFrame({...frame,attention:{mode,fault}},true,now);
    assert.equal(denied.status,mode);
    assert.equal(denied.auth,fault==="auth");
    assert.equal(denied.habitat.at,frame.habitat.at);
    assert(!denied.home && denied.habitat.spines===undefined);
  }
});

test("a switched parent directory cannot create a writer in a different home",t=>{
  const root=temp(t), real=join(root,"real"), alias=join(root,"alias");
  mkdirSync(join(real,"state"),{recursive:true});
  symlinkSync(real,alias,process.platform==="win32"?"junction":"dir");
  assert.throws(()=>acquireArchiveWriter(join(alias,"state")),/invalid_binding/);
  assert.equal(existsSync(join(real,"state","writer.sqlite")),false);
});

test("describing and inspecting an empty room never reserve a World action", async t=>{
  const {l,view,finish}=await deciding(t,l=>l.decide(now));
  assert.equal(view.addressed,false);
  assert.equal(view.facts.visitor,undefined);
  assert.ok(!("offers" in view));
  const before=structuredClone(l.body.checkpoint());
  const self=await view.room(undefined,{},()=>{});
  assert.match(self.description,/inspect/);
  assert.ok(self.verbs.includes("rest"));
  const room=await view.room("inspect",{},()=>{});
  assert.ok(room.objects.some(x=>x.id==="lamp"));
  const lamp=await view.room("inspect",{object:"lamp"},()=>{});
  assert.equal(lamp.id,"lamp");
  assert.ok(lamp.verbs.includes("lamp_dim"));
  assert.deepEqual(l.body.checkpoint(),before);
  await finish();
  const [row]=page(l.home,now+1).rows;
  assert.deepEqual([row.status,row.plan,row.execution],["ok",null,undefined]);
  assert.equal(l.energy.meter(now).calls,1);
  assert.equal(l.next,now+600);
});

test("a World push refreshes the current task, not a second model turn",async ctx=>{
  let t=now;
  const clock=()=>t;
  const {l,view,finish}=await deciding(ctx,l=>l.decide(now,clock),{clock});
  const first=await view.room("lamp_dim",{},()=>{});
  assert.deepEqual(first,{id:"lamp_dim",stage:"started"});
  assert.deepEqual((await view.room("inspect",{},()=>{})).receipt,first);
  assert.deepEqual(await view.room("rest",{},()=>{}),{stage:"rejected",reason:"unavailable"});
  t+=5;
  l.advance_world(t,5);
  const live=await view.room("inspect",{},()=>{});
  assert.deepEqual(live.receipt,{id:"lamp_dim",stage:"completed"});
  assert.ok(live.verbs.includes("rest"));
  assert.deepEqual(await view.room("rest",{},()=>{}),{id:"rest",stage:"completed"});
  assert.deepEqual(await view.room("lamp_bright",{},()=>{}),{id:"lamp_bright",stage:"started"});
  // The query itself crosses the deadline; no separate World push arrives.
  const send=l.scene.send.bind(l.scene),start=t;
  ctx.mock.method(l.scene,"send",(input,at)=>{
    l.body.advance(at,at-start);
    return send(input,at);
  },{times:1});
  t=l.dwelling.current.end;
  assert.deepEqual((await view.room("inspect",{},()=>{})).receipt,{id:"lamp_bright",stage:"completed"});
  await finish();
  const rows=page(l.home,t+1).rows;
  assert.deepEqual(rows.map(r=>[r.plan?.action,r.status]),[["lamp_bright","ok"],["rest","ok"],["lamp_dim","ok"]]);
  assert.deepEqual([rows[0].execution.stage,rows[2].execution.stage],["completed","completed"]);
  assert.equal(l.energy.meter(now).calls,1);
});

function request(l,skill) {
  return {skill,revision:l.habitat.revision,serial:l.dwelling.rev};
}

test("a stale Room request still projects the completion carried by its reply once",async ctx=>{
  let t=now;
  const l=await open(ctx,{clock:()=>t}),latest=watch(l);
  const studio=await openStudio(l);
  assert.ok((await studio.activate(request(l,"lamp_dim"))).ok);
  studio.close();
  const {page}=pageFor(l);
  const stale=request(l,"curtain_open");
  t=l.dwelling.current.end;
  // HD0 advances before checking the request. No separate timer push follows.
  assert.ok(l.body.advance(t,t-now));
  assert.equal((await page.use(stale)).reason,"stale");
  const frame=latest();
  assert.equal(l.lease.read().dwelling.last.status,"completed");
  assert.equal(frame.habitat.revision,l.habitat.revision);
  assert.ok(!frame.home.active);
  assert.equal((await page.use(stale)).reason,"stale");
  assert.equal(latest().seq,frame.seq);
  assert.equal(l.energy.meter(t).calls,0);
});

test("another visitor's World change does not grant a stale task fresh authority",async t=>{
  const {l,view,finish}=await deciding(t,l=>l.decide(now));
  const {page}=pageFor(l);
  const reply=await page.use(request(l,"lamp_dim"));
  assert.equal(reply.ok,true);
  for (const action of ["inspect","lamp_bright"])
    assert.deepEqual(await view.room(action,{},()=>{}),{stage:"rejected",reason:"expired"});
  await finish();
  assert.equal(l.dwelling.lamp,1);
});

test("a withdrawn notice expires before admission without clearing or repeating the last fault",async t=>{
  const l=await open(t,{observe:()=>({error:"transport"})});
  await l.decide(now);
  assert.equal(l.next,now+300);
  const withdraw=l.attention.notice("qq",()=>true), submit=l.observe;
  l.observe=view=>{withdraw();return submit(view);};
  await l.tick(l.next,1);
  const [retry]=page(l.home,now+300).rows;
  assert.deepEqual([retry.status,retry.reason,l.errors,l.fault,l.energy.meter(now).calls],
    ["expired",null,1,"transport",1]);
});

test("a legacy lease becomes one checkpoint; neither late writes nor damage revive old JSON",t=>{
  const home=temp(t), writer=join(home,"writer.sqlite"), source=digest(home);
  const data={source,next:now,errors:0,pending:false};
  writeFileSync(writer,"",{mode:0o600});
  save(join(home,"resume.json"),data);
  const first=acquireArchiveWriter(home,source);
  try {
    assert.equal(first.read().next,now);
    first.commit({activity:"resting"},{...data,next:now+5});
    assert.throws(()=>readArchiveCheckpoint(home),/busy/);
  } finally { first.close(); }
  const next=acquireArchiveWriter(home,source);
  try {
    assert.throws(()=>first.commit({},data));
    assert.deepEqual(next.read(),{...data,activity:"resting",next:now+5});
  } finally { next.close(); }
  writeFileSync(writer,"not a database");
  assert.throws(()=>readArchiveCheckpoint(home),/storage/);
});
