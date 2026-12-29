import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fixture, fixtureHome, watch } from "./fixture.mjs";
import { pageFor } from "./presence-page.mjs";
import { openStudio } from "./studio-peer.mjs";
import { digest, save } from "../io.mjs";
import { WorldOwner } from "../../src/world-state.ts";
import { LIST, item, node } from "../hd0/reading.mjs";
const d=await import("../hd0/dwelling.mjs");
const {resolve}=await import("../hd0/activity.mjs");
const devices=await import("../hd0/device.mjs");
const {deviceView,gesture}=await import("../actor/continuity.mjs");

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

test("HD0 reports the applied revision even when the reading tool says started",async t=>{
  const {body:w}=await open(t);
  const move=select(await w.execute({op:"view"},stamp),"move",1,"desk");
  const chosen=await w.execute({op:"select",req:move},stamp);
  assert.deepEqual(chosen.execution,{action:"move",stage:"applied",at:stamp,revision:w.habitat.revision});
  const duplicate=await w.execute({op:"select",req:move},stamp+1);
  assert(duplicate.duplicate && !duplicate.execution);
  const conflict=await w.execute({op:"select",req:{...move,object:"bed"}},stamp+1);
  assert.equal(conflict.reason,"conflict");
  assert.equal(w.habitat.at,"desk");
  const perform=(action,now,clock)=>w.execute({op:"perform",serial:w.dwelling.rev,
    req:{action,revision:w.habitat.revision}},now,clock);
  for (const [action,at] of [["read",stamp+2],["next",stamp+3]]) {
    const result=await perform(action,at+.5);
    assert.equal(result.stage,"started");
    assert.deepEqual(result.execution,{action,stage:"applied",at,revision:w.habitat.revision});
  }
  w.r.line=w.r.lines.length-1;
  w.r.clock=w.r.duration;
  w.advance(stamp+4,1);
  assert.deepEqual(w.frame(stamp+4).events,[{id:"read",status:"page_end",at:stamp+4}]);
  const revision=w.habitat.revision, failed=await perform("shelf",stamp+4.5,()=>stamp+16);
  assert.equal(failed.stage,"failed");
  assert.deepEqual(failed.execution,{action:"shelf",stage:"failed",at:stamp+16});
  assert.equal(w.habitat.revision,revision);
});

test("HD0 reports only the live lease; completion and cancellation belong to the original action",async t=>{
  const {body:w}=await open(t);
  function finished(key,status,at) {
    const {last}=w.dwelling;
    assert.deepEqual([last.key,last.status],[key,status]);
    assert.deepEqual(w.frame(at).events,[last]);
  }
  const house=(skill,key,now)=>w.execute({op:"activate",key,req:{skill,
    revision:w.habitat.revision,serial:w.dwelling.rev}},now);
  const started=await house("brew",1,stamp+.5);
  assert.deepEqual(started.execution,{action:"brew",stage:"started",start:stamp,until:w.dwelling.current.end});
  const rejected=await house("brew",2,stamp+1);
  assert(!rejected.ok && !rejected.execution);
  const stop=await house("break_activity",3,stamp+2);
  assert(stop.ok && !stop.execution);
  finished(1,"cancelled",stamp+2);
  const reply=await w.execute({op:"perform",key:4,serial:w.dwelling.rev,
    req:{action:"lamp_off",revision:w.habitat.revision}},stamp+3);
  assert.deepEqual(reply.execution,{action:"lamp_off",stage:"started",start:stamp+3,until:w.dwelling.current.end});
  assert.equal(w.dwelling.last.key,1);
  w.advance(reply.execution.until,0);
  finished(4,"completed",reply.execution.until);
});

test("conversation, scene edits and scheduled actions commit against one revision",async t=>{
  const home=fixtureHome();
  save(join(home,"resume.json"),{next:stamp+900,dwelling:d.initial(stamp)});
  let now=stamp,l=await fixture({home,now,clock:()=>now});
  const reopen=async at=>{
    await l.close();
    l=await fixture({home:l.home,now:now=stamp+at,clock:()=>now});
  };
  const view=t=>l.interact({op:"view"},stamp+t), choose=(req,t)=>l.interact({op:"select",selection:req},now=stamp+t);
  const inspect=(t,object)=>l.interact({op:"view",action:"inspect",object},stamp+t);
  const describe=t=>l.interact({op:"view",action:"describe"},stamp+t);
  try {
    const first=(await view(0));
    assert.ok(!("offers" in first));
    assert.ok((await inspect(0,"tea")).verbs.includes("brew"));
    assert.ok((await inspect(0,"desk")).verbs.includes("move"));
    assert.ok((await describe(0)).verbs.includes("read"));
    assert.ok(!(await inspect(0,"computer")).verbs.includes("bili"));
    assert.ok(!(await inspect(0,"tea")).verbs.includes("refill"));
    for (const invalid of ["refill","bili","hug","send"]) {
      assert.equal((await choose(select(first,invalid,1),1)).reason,"unavailable");
    }
    assert.equal((await choose(select(first,"brew",1,"lamp"),1)).reason,"unavailable");
    assert.equal((await choose(select(first,"drink",1),1)).reason,"unavailable");
    assert(!(await choose({...select(first,"brew",1),world:"other"},1)).ok);
    assert.equal((await choose(select(first,"brew",1),91)).reason,"expired");
    assert(!l.dwelling.current);
    const req=select(first,"brew",2,"tea");
    assert.equal((await choose(req,2)).stage,"started");
    assert((await choose(req,3)).duplicate);
    assert.equal((await choose(select(first,"move",2,"desk"),3)).reason,"conflict");
    assert.equal((await choose(select(first,"move",3,"desk"),3)).reason,"stale");
    assert.deepEqual((await describe(3)).verbs,["break_activity"]);
    assert.deepEqual((await inspect(3,"tea")).verbs,[]);
    assert.equal(d.project(l,now).active[0],"brew");
    assert.equal(l.question(now).home.nowDoing,"brew");
    assert.equal(d.cups(l.dwelling)[1],0);
    await reopen(4);
    assert((await choose(req,5)).duplicate);
    assert.equal(l.dwelling.current.start,stamp+2);
    l.advance_world(now=stamp+52,1);
    const finished=(await view(53));
    assert.equal(finished.last.status,"completed");
    assert((await inspect(53,"tea")).verbs.includes("drink"));
    assert.equal(l.question(now).home.myCupMl,150);
    assert.equal(finished.objects.find(o=>o.id==="tea").state,"自己的杯子：150毫升");
    now=stamp+54;
    const guest=pageFor(l);
    assert((await guest.page.use({skill:"lamp_off",revision:l.habitat.revision,serial:l.dwelling.rev})).ok);
    assert.equal((await choose(select(finished,"drink",4),55)).reason,"stale");
    assert.equal((await view(55)).objects.find(o=>o.id==="lamp").state,"关");
    assert.equal((await choose(select((await view(55)),"drink",5),56)).stage,"started");
    assert.equal((await choose(select((await view(57)),"break_activity",6),58)).stage,"cancelled");
    assert.equal((await view(59)).last.status,"cancelled");
    assert(!l.dwelling.current);
    l.advance_world(now=stamp+78,1);
    assert.deepEqual(d.cups(l.dwelling),[0,150]);
    const move=select(await view(79),"move",7,"desk");
    const snapshot=()=>structuredClone([l.habitat,l.since,l.history,l.lease.read()]);
    const saved=snapshot();
    t.mock.method(l.body,"checkpoint",()=>{throw Error("full")},{times:1});
    assert.equal((await choose(move,80)).reason,"failed");
    assert.deepEqual(snapshot(),saved);
    assert.equal((await choose(move,81)).stage,"completed");
    assert.equal((await choose(select((await view(82)),"read",8),83)).stage,"started");
    assert.equal((await view(84)).self.activity,"读书");
    assert.equal(l.next,stamp+900);
    assertNoVisitor(l,now);
    guest.disconnect();
    await reopen(85);
    assert.deepEqual([l.activity,l.habitat.at,l.next],["reading","desk",stamp+900]);
    assert.deepEqual(d.cups(l.dwelling),[0,150]);
    assert(!l.dwelling.current);
    assert.equal(l.energy.meter(now).calls,0);
  } finally { await l.close(); }
});

function medium(via,phase,token="a") {
  return {op:"medium",selection:{via,phase,token:token.repeat(64),route:"f".repeat(64),since:1}};
}

test("a device reserves the resident across Room, Studio and the timer, not the visitor's hands",async t=>{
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
  const studio=await openStudio(l);
  assert.equal((await studio.activate({skill:"shower",revision,serial})).reason,"busy");
  studio.close();
  const guest=pageFor(l);
  assert.equal((await guest.page.seat({id:randomUUID(),seat:"sofaInner",kind:"tea",revision})).reason,"busy");
  assert.equal((await l.command({op:"perform",serial,req:{action:"lamp_off",revision}},at)).reason,"unavailable");
  assert.equal((await l.command({op:"perform",serial,req:{action:"move",to:"desk",revision}},at)).reason,"unavailable");
  assert.equal((await l.interact({op:"select",selection:select(before,"brew",1)},at)).ok,false);
  assert.equal(l.habitat.revision,revision);
  assert.equal(l.dwelling.current,null);
  assert.ok(l.view.display.home.visitor.includes("brew"));
  assert.ok((await guest.page.use({skill:"brew",revision,serial})).ok);
  guest.disconnect();
  assert.ok((await l.interact(medium("phone","active"),at+2)).ok);
  assert.deepEqual(l.view.display.home.available,[]);
  assert.ok(l.body.frame(at+33).display.home.available.includes("shower"));

  // A bedside response is a bounded phone gesture, not a second lease.
  const bed=at+34;
  d.begin(l.body,"sleep",bed);
  assert.ok(gesture(l,randomUUID(),"begin",bed));
  const resumed=await openStudio(l);
  const stop={skill:"break_activity",revision:l.habitat.revision,serial:l.dwelling.rev};
  now=bed+1;
  assert.equal((await resumed.activate(stop)).reason,"busy");
  assert.equal(l.dwelling.current.id,"sleep");
  now=bed+26;
  assert.ok((await resumed.activate(stop)).ok);
});

test("the device handoff precedes display and does not survive a new action or restart",async t=>{
  let now=stamp,b;
  t.after(()=>b?.close());
  const l=await fixture({now,clock:()=>now}),frame=watch(l);
  const deviceStep=(via,phase,elapsed,token)=>l.interact(medium(via,phase,token),now=stamp+elapsed);
  try {
    l.next=stamp+900;
    const before=await l.interact({op:"view"},stamp+86);
    assert((await deviceStep("phone","opening",87)).ok);
    const held=await l.interact({op:"view"},stamp+88);
    assert.deepEqual((await l.interact({op:"view",action:"describe"},stamp+88)).verbs,[]);
    assert.match(JSON.stringify(held),/正在打开 QQ/);
    assert(!JSON.stringify(held).includes("private draft"));
    assert(!(await l.interact({op:"select",selection:select(before,"brew",87)},stamp+89)).ok);
    assert(!(await deviceStep("phone","opening",89)).ok);
    assert(!(await deviceStep("phone","active",88)).ok);
    assert.equal((await deviceStep("phone","active",92)).device.phase,"active");
    assert.equal((await deviceStep("phone","posted",93)).device.phase,"posted");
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
    l.start(assert.fail);
    assert.equal(l.alarm,device.until/1000);
    const receipt=frame();
    l.emit(++now);
    l.arm();
    assert.equal(frame(),receipt); // unchanged content does not refresh a receipt
    assert.equal(l.alarm,device.until/1000); // expire the projection without waking the model
    assert(!deviceView(l,(stamp+128)*1000));
    // The receipt is still on screen, but the actor can already use the lamp.
    const shown=await l.interact({op:"view"},now);
    assert.ok(shown.objects.some(o=>o.id==="communication"&&o.state==="QQ 已发送"));
    const req={action:"inspect",object:"lamp",revision:l.habitat.revision};
    assert.ok((await l.interact({op:"view",action:"inspect",object:"lamp"},now)).verbs.includes("lamp_dim"));
    assert.ok((await l.command({op:"room",serial:l.dwelling.rev,req},now)).verbs.includes("lamp_dim"));
    assert.ok(l.view.display.home.available.includes("lamp_dim"));
    const studio=await openStudio(l);
    assert.ok((await studio.activate({skill:"lamp_dim",
      revision:l.habitat.revision,serial:l.dwelling.rev})).ok);
    assert.equal(deviceView(l,now*1000),undefined);
    l.advance_world(now+=4,4);
    assert.equal(l.dwelling.lamp,1);
    assert((await deviceStep("phone","opening",130,"c")).ok);
    l.habitat.revision++;
    assert(!(await deviceStep("phone","active",132,"c")).ok);
    assertNoVisitor(l,now);
    assert.equal(l.next,stamp+900);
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
