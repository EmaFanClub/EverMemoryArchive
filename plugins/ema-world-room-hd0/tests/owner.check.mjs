import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, watch } from "./fixture.mjs";
import { pageFor } from "./presence-page.mjs";
import { digest } from "@prism-shadow/EverMemoryArchive/actor";
import { WorldOwner } from "@prism-shadow/EverMemoryArchive/world-sdk";
import { LIST, item, node } from "../runtime/reading.mjs";
const d=await import("../runtime/dwelling.mjs");
const {resolve}=await import("../runtime/activity.mjs");
const devices=await import("../runtime/device.mjs");
const {deviceView}=await import("../resident/continuity.mjs");

const stamp=1797696200;
function assertNoVisitor(l,now) {
  const {event,visitor,call,nearbyChanges}=l.question(now);
  assert.deepEqual([event,visitor,call,nearbyChanges],["clock",undefined,undefined,undefined]);
}

function select({world,at,revision},action,n,object) {
  return {world,at,revision,action,...(object ? {object}:{}),turn:digest(String(n))};
}
test("world receipts are atomic, bounded and scoped to one store",()=>{
  const open=()=>new WorldOwner("garden",{rows:{}});
  let g=open();
  const view=at=>g.frame(at,g.parts.rows,{place:"path",activity:"walk"},[]);
  const inspect=(at,action)=>({revision:view(at).revision,step:action==="seed"?{label:"plant"}:undefined});
  const prepare=id=>{
    assert.equal(id,"seed");
    g.parts.rows.a=(g.parts.rows.a??0)+1;
    return {stage:"completed",undo(){}};
  };
  let saved;
  const commit=()=>{saved=structuredClone(g.fields())};
  const run=(q,write=commit)=>g.select(q,2,inspect,prepare,write);
  const cmd=select(view(1),"seed",0);
  assert.equal(run({...cmd,get action(){throw Error("not a value")}}).reason,"invalid");
  assert.equal(g.select(cmd,NaN,inspect,prepare,commit).reason,"invalid");
  assert.throws(()=>run(cmd,()=>{throw Error("disk")}),/disk/);
  assert.deepEqual(g.parts.rows,{});
  assert(run(cmd).ok);
  const old=select(view(1),"seed",1);
  g=open();
  g.restore(saved);
  assert(run(cmd).duplicate);
  assert.equal(run(old).reason,"stale");
  assert.deepEqual(g.parts.rows,{a:1});
  for (let i=1;i<=17;i++) assert(run(select(view(2),"seed",i)).ok);
  assert.equal(saved.worldState.receipts.length,16);
  assert.equal(run(cmd).reason,"stale");
  const meta=saved.worldState;
  for(const extra of [{world:"elsewhere"},{v:2},{receipts:[...meta.receipts,meta.receipts[0]]},
      {receipts:[{...meta.receipts[0],payload:"untrusted"}]}]) {
    assert.throws(()=>g.restore({...saved,worldState:{...meta,...extra}}));
  }
  for(const id of ["__proto__","constructor","world id"]) assert.throws(()=>new WorldOwner(id,{rows:{}}));
});

async function open(t,options={fetch:async()=>{throw Error("offline");}}) {
  let l;
  t.after(()=>l?.close());
  l=await fixture(options);
  return l;
}

test("a direct verb needs no inspection; looking at a spine never reserves it",async t=>{
  const {body:w}=await open(t);
  const scene=()=>w.frame(stamp).question;
  const request=(op,req,revision=w.habitat.revision)=>w.execute({
    op,serial:w.dwelling.rev,req:{...req,revision},
  },stamp);
  const initial=scene();
  assert.ok(!("offers" in initial) && !("allowed" in initial));
  assert.equal(resolve(initial,"break_activity"),undefined);
  assert.equal(resolve(initial,"take","book.0"),undefined);
  assert.equal(resolve(initial,"lamp_dim","curtain"),undefined);
  const moved=await request("perform",resolve(initial,"move","shelf"));
  assert.equal(moved.execution.action,"move");
  const {revision,layout}=w.habitat;
  const all=await request("room",{action:"inspect"});
  assert.ok(all.objects.some(o=>o.id==="book.0"));
  assert.ok(all.objects.every(o=>!("verbs" in o) && !("action" in o)));
  const inspect=object=>request("room",{action:"inspect",object});
  assert.deepEqual((await inspect("book.0")).verbs,["take"]);
  assert.deepEqual((await inspect("book.6")).verbs,["lower"]);
  assert.equal(await inspect("book.8"),null);
  assert.deepEqual(await request("room",{action:"inspect",object:"book.0"},revision-1),{ok:false,reason:"stale"});
  const take=resolve(scene(),"take","book.0");
  assert.equal(w.habitat.revision,revision);
  // Visible layout can change independently of the actor's own revision.
  const move={revision,layout,book:0,source:"shelf",dest:"night"};
  assert.deepEqual(await w.execute({op:"use",req:{move}},stamp),{ok:true,layout:layout+1});
  assert.equal(await inspect("book.0"),null);
  assert.deepEqual(await request("perform",take),{ok:false,reason:"unavailable"});
  assert.deepEqual(await request("perform",{action:"rest"},revision-1),{ok:false,reason:"stale"});
  assert.equal(w.habitat.hand,null);
  assert.equal(w.habitat.revision,revision);
  assert.equal(w.history.length,1);
});

test("shared objects name each serving; text inspects only the resident's side",async t=>{
  const {body:w}=await open(t);
  let at=stamp;
  const command=(op,req)=>w.execute({op,serial:w.dwelling.rev,req:{...req,revision:w.habitat.revision}},++at);
  const use=skill=>command("use",{serial:w.dwelling.rev,skill});
  const see=(object,op="room")=>command(op,{action:"inspect",object});
  for (const skill of ["brew","drink","drink"]) assert.ok((await use(skill)).ok);
  const tea=await see("tea");
  assert.equal(tea.label,"茶具");
  assert.equal(tea.state,"自己的杯子：空的；对方的杯子：50毫升");
  assert.ok(tea.verbs.includes("refill"));
  const mine=await see("tea","view");
  assert.equal(mine.state,"自己的杯子：空的");
  assert.ok(!mine.verbs.includes("refill"));
  const receipt=await command("perform",resolve(w.question(at),"refill","tea"));
  assert.equal(receipt.stage,"started");
  assert.deepEqual(d.cups(w.dwelling),[50,0]);
  w.advance(at=receipt.execution.until,0);
  assert.deepEqual(d.cups(w.dwelling),[150,0]);
  assert.equal((await see("tea")).state,"自己的杯子：空的；对方的杯子：150毫升");
  assert.deepEqual(await see("tea","view"),mine);
  assert.ok((await use("cook")).ok);
  const plate=await see("dishes","view");
  assert.ok((await use("meal")).ok);
  assert.equal((await see("dishes")).state,"自己的餐盘：有饭；对方的餐盘：用完待洗");
  assert.equal(plate.state,"自己的餐盘：有饭");
  assert.deepEqual(await see("dishes","view"),plate);
});

test("screen shortcuts share source access and cooldowns; titles never authorize a fetch",async t=>{
  const calls=[];
  const {body:w}=await open(t,{
    fetch:async url=>{
      calls.push(url);
      return new Response('<a href="/novel/9">样本</a></td><td><a href="/author">作者</a>',
        {headers:{"content-type":"text/html"}});
    },
    bili:async entry=>{
      calls.push(entry);
      return node("样本","fixture",[item("百合会","只读文字","text",LIST)]);
    },
  });
  w.habitat.at="desk";
  let at=stamp;
  const command=(op,req)=>w.execute({op,serial:w.dwelling.rev,req:{...req,revision:w.habitat.revision}},++at);
  const see=object=>command("room",{action:"inspect",object});
  const act=(action,object)=>command("perform",resolve(w.question(at),action,object));
  assert.deepEqual((await see("link.0")).verbs,["open"]);
  assert.deepEqual((await see("link.2")).verbs,["open"]);
  assert.equal(await see("link.1"),null);
  assert.deepEqual((await see("text.1")).verbs,[]);
  assert.equal(await command("view",{action:"inspect",object:"link.0"}),null);
  assert.equal((await act("open","link.1")).reason,"unavailable");
  assert.deepEqual(calls,[]);
  assert.equal((await act("open","link.0")).stage,"completed");
  assert.deepEqual(calls,[LIST]);
  assert.equal((await act("shelf","computer")).reason,"unavailable");
  w.r.home();
  assert.deepEqual((await see("link.0")).verbs,[]);
  assert.equal((await act("open","link.0")).reason,"unavailable");
  assert.equal((await act("bili","computer")).stage,"completed");
  assert.equal(await see("link.0"),null);
  assert.deepEqual((await see("text.0")).verbs,[]);
  assert.equal((await act("open","link.0")).reason,"unavailable");
  w.r.home();
  assert.equal((await act("open","link.2")).reason,"unavailable");
  assert.deepEqual(calls,[LIST,{op:"bili"}]);
  at+=1800;
  assert.equal((await act("open","link.2")).stage,"completed");
  assert.equal((await act("bili","computer")).reason,"unavailable");
  assert.deepEqual(calls,[LIST,{op:"bili"},{op:"bili"}]);
});

function medium(via,phase,token="a") {
  return {op:"medium",selection:{via,phase,token:token.repeat(64),route:"f".repeat(64),since:1}};
}

test("using a phone occupies the resident, not the visitor's hands",async t=>{
  let now=stamp;
  const l=await open(t,{now,clock:()=>now});
  const at=stamp+1, {revision}=l.habitat, serial=l.dwelling.rev;
  const before=await l.interact({op:"view"},stamp);
  assert.ok(l.view.display.home.available.includes("shower"));
  assert.ok(d.can(l,"lamp_off",at));
  assert.ok((await l.interact(medium("phone","opening"),at)).ok);
  assert.deepEqual(l.view.display.home.available,[]);
  assert.ok(!("offers" in l.view.question));
  const room=object=>l.command({op:"room",serial,req:{action:"inspect",object,revision}},at);
  assert.deepEqual((await room("lamp")).verbs,[]);
  assert.deepEqual(l.view.media,[]);
  now=at;
  const guest=pageFor(l);
  assert.equal((await guest.seat({id:randomUUID(),seat:"sofaInner",kind:"tea",revision})).reason,"busy");
  assert.equal((await l.command({op:"perform",serial,req:{action:"lamp_off",revision}},at)).reason,"unavailable");
  assert.equal((await l.command({op:"perform",serial,req:{action:"move",to:"desk",revision}},at)).reason,"unavailable");
  assert.equal((await l.interact({op:"select",selection:select(before,"brew",1)},at)).ok,false);
  assert.equal(l.habitat.revision,revision);
  assert.equal(l.dwelling.current,null);
  assert.ok(l.view.display.home.visitor.includes("brew"));
  assert.ok((await guest.use({skill:"brew",revision,serial})).ok);
  guest.disconnect();
  assert.ok((await l.interact(medium("phone","active"),at+2)).ok);
  assert.deepEqual(l.view.display.home.available,[]);
  assert.ok(l.body.frame(at+33).display.home.available.includes("shower"));

});

test("the device handoff precedes display and does not survive a new action or restart",async t=>{
  let now=stamp,b;
  t.after(()=>b?.close());
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  const l=await fixture({now,clock:()=>now}),frame=watch(l);
  const deviceStep=(via,phase,elapsed,token)=>l.interact(medium(via,phase,token),now=stamp+elapsed);
  const tick=seconds=>{ now+=seconds; t.mock.timers.tick(seconds*1000); };
  try {
    const wake=l.next=stamp+900;
    const before=await l.interact({op:"view"},stamp+56);
    assert((await deviceStep("phone","opening",57)).ok);
    const held=await l.interact({op:"view"},stamp+58);
    assert.deepEqual((await l.interact({op:"view",action:"describe"},stamp+58)).verbs,[]);
    assert.match(JSON.stringify(held),/正在打开 QQ/);
    assert(!JSON.stringify(held).includes("private draft"));
    assert(!(await l.interact({op:"select",selection:select(before,"brew",57)},stamp+59)).ok);
    assert(!(await deviceStep("phone","opening",59)).ok);
    assert(!(await deviceStep("phone","active",58)).ok);
    assert.equal((await deviceStep("phone","active",62)).device.phase,"active");
    l.start(assert.fail);
    assert.equal(l.alarm,frame().home.device.until/1000); // A busy device still needs a physical release.
    assert((await deviceStep("phone","posted",63)).ok);
    assert.equal(l.alarm,wake);
    const phone=frame();
    assert.equal(phone.home.device.phase,"posted");
    tick(phone.home.device.until/1000-now-1);
    assert.equal(frame(),phone);
    tick(1);
    assert.equal(frame().home.device,undefined);
    assert.equal(l.alarm,wake);
    assert.equal(l.habitat.at,"sofaWindow");
    assert.equal((await deviceStep("computer","opening",95,"b")).delay,3000);
    assert(!(await deviceStep("computer","active",96,"b")).ok);
    assert((await deviceStep("computer","active",99,"b")).ok && l.habitat.at==="desk");
    assert(!(await deviceStep("computer","posted",100)).ok);
    assert((await deviceStep("computer","posted",101,"b")).ok);
    const device=frame().home.device;
    assert.deepEqual(Object.keys(device).sort(),["begin","phase","until","via","world"]);
    assert.equal(device.via,"computer");
    assert.equal(device.phase,"posted");
    const receipt=frame();
    l.emit(++now);
    assert.equal(frame(),receipt); // unchanged content does not refresh a receipt
    assert.equal(l.alarm,wake);
    // The receipt is still on screen, but the actor can already use the lamp.
    const shown=await l.interact({op:"view"},now);
    assert.ok(shown.objects.some(o=>o.id==="communication"&&o.state==="QQ 已发送"));
    const req={action:"inspect",object:"lamp",revision:l.habitat.revision};
    assert.ok((await l.interact({op:"view",action:"inspect",object:"lamp"},now)).verbs.includes("lamp_dim"));
    assert.ok((await l.command({op:"room",serial:l.dwelling.rev,req},now)).verbs.includes("lamp_dim"));
    assert.ok(l.view.display.home.available.includes("lamp_dim"));
    await l.perform({action:"lamp_dim"},now);
    assert.equal(deviceView(l,now*1000),undefined);
    l.advance_world(now+=4,4);
    assert.equal(l.dwelling.lamp,1);
    assert((await deviceStep("phone","opening",130,"c")).ok);
    l.habitat.revision++;
    assert(!(await deviceStep("phone","active",132,"c")).ok);
    assertNoVisitor(l,now);
  } finally { await l.close(); }
  b=await fixture({home:l.home,now:stamp+134});
  assert.equal(b.habitat.at,"desk");
  assert(!deviceView(b,(stamp+135)*1000));
  assert.equal(devices.pocket(b),"pocket");
  assert.deepEqual(devices.inventory(b,["rest"]).free,["touch","screen"]);
  b.habitat.hand=0;
  assert.deepEqual(devices.devices(b),["phone"]);
  b.habitat.hand=null;
  d.begin(b.body,"shower",stamp+140,240);
  assert.equal(devices.pocket(b),"dry");
  assert.deepEqual(devices.inventory(b,["rest"]).free,[]);
  assert.deepEqual(devices.devices(b),[]);
  b.advance_world(stamp+380,0);
  assert.equal(devices.pocket(b),"pocket");
});
