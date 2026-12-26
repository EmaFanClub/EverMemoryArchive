import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fixture } from "./fixture.mjs";
import { digest, read, save } from "../io.mjs";
import { WorldOwner } from "../../src/world-state.ts";
const d=await import("../hd0/dwelling.mjs");
const devices=await import("../hd0/device.mjs");
const {deviceView}=await import("../actor/course.mjs");

const stamp=1797696200;
function select({world,at,revision},id,n) {
  return {world,at,revision,id,turn:digest(String(n))};
}
test("world receipts are atomic, bounded and scoped to one store",()=>{
  const open=()=>new WorldOwner("garden",{rows:{}});
  let g=open();
  const view=at=>g.frame(at,g.parts.rows,{place:"path",activity:"walk"},[],{seed:"plant"});
  const prepare=id=>{
    assert.equal(id,"seed");
    g.parts.rows.a=(g.parts.rows.a??0)+1;
    return {stage:"completed",undo(){}};
  };
  let saved;
  const commit=()=>{saved=structuredClone(g.fields())};
  const run=(q,write=commit)=>g.select(q,2,view,prepare,write);
  const cmd=select(view(1),"seed",0);
  assert.equal(run({...cmd,get id(){throw Error("not a value")}}).reason,"invalid");
  assert.equal(g.select(cmd,NaN,view,prepare,commit).reason,"invalid");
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

test("conversation, scene edits and scheduled actions commit against one revision",async()=>{
  let now=stamp,l=await fixture({now,clock:()=>now});
  const reopen=async at=>{
    await l.close();
    l=await fixture({home:l.home,now:now=stamp+at,clock:()=>now});
  };
  const view=t=>l.interact({op:"view"},stamp+t), choose=(req,t)=>l.interact({op:"select",selection:req},now=stamp+t);
  const offered=x=>x.offers.map(o=>o.id);
  try {
    l.next=stamp+900;
    await l.close();
    const legacy=read(l.store);
    delete legacy.worldState;
    save(l.store,legacy);
    await reopen(0);
    const first=(await view(0));
    for (const id of ["brew","move.desk","read"]) assert(offered(first).includes(id));
    for (const id of ["refill","bili","hug","drink","send"]) assert(!offered(first).includes(id));
    assert.equal((await choose(select(first,"drink",1),1)).reason,"unavailable");
    assert(!(await choose({...select(first,"brew",1),world:"other"},1)).ok);
    assert.equal((await choose(select(first,"brew",1),91)).reason,"expired");
    assert(!l.dwelling.current);
    const req=select(first,"brew",2);
    assert.equal((await choose(req,2)).stage,"started");
    assert((await choose(req,3)).duplicate);
    assert.equal((await choose(select(first,"move.desk",2),3)).reason,"conflict");
    assert.equal((await choose(select(first,"move.desk",3),3)).reason,"stale");
    assert.deepEqual(offered((await view(3))),["break_activity"]);
    assert.equal(d.project(l,now).active[0],"brew");
    assert.equal(l.question(now).home.nowDoing,"brew");
    assert.equal(d.cups(l.dwelling)[1],0);
    await reopen(4);
    assert((await choose(req,5)).duplicate);
    assert.equal(l.dwelling.current.start,stamp+2);
    l.advance_world(now=stamp+52,1);
    const finished=(await view(53));
    assert.equal(finished.last.status,"completed");
    assert(offered(finished).includes("drink"));
    assert.equal(l.question(now).home.myCupMl,150);
    assert.equal(finished.objects.find(o=>o.id==="cup").state,"150毫升");
    const scene={op:"serve",skill:"lamp_off",client:randomUUID(),revision:l.habitat.revision,serial:l.dwelling.rev};
    assert((await l.signal(scene,now=stamp+54)).ok);
    assert.equal((await choose(select(finished,"drink",4),55)).reason,"stale");
    assert.equal((await view(55)).objects.find(o=>o.id==="lamp").state,"关");
    assert.equal((await choose(select((await view(55)),"drink",5),56)).stage,"started");
    assert.equal((await choose(select((await view(57)),"break_activity",6),58)).stage,"cancelled");
    assert.equal((await view(59)).last.status,"cancelled");
    assert(!l.dwelling.current);
    l.advance_world(now=stamp+78,1);
    assert.deepEqual(d.cups(l.dwelling),[0,150]);
    const move=select((await view(79)),"move.desk",7),checkpoint=l.body.checkpoint;
    const snapshot=()=>structuredClone([l.habitat,l.since,l.history,readFileSync(l.store)]);
    const saved=snapshot();
    l.body.checkpoint=()=>{l.body.checkpoint=checkpoint;throw Error("full")};
    try { assert.equal((await choose(move,80)).reason,"failed"); }
    finally { l.body.checkpoint=checkpoint; }
    assert.deepEqual(snapshot(),saved);
    assert.equal((await choose(move,81)).stage,"completed");
    assert.equal((await choose(select((await view(82)),"read",8),83)).stage,"started");
    assert.equal((await view(84)).self.activity,"读书");
    assert.equal(l.next,stamp+900);
    assert(!l.contact.client);
    await reopen(85);
    assert.deepEqual([l.activity,l.habitat.at,l.next],["reading","desk",stamp+900]);
    assert.deepEqual(d.cups(l.dwelling),[0,150]);
    assert(!l.dwelling.current);
    assert.equal(l.energy.meter(now).calls,0);
  } finally { await l.close(); }
});

test("the device handoff precedes display and does not survive a new action or restart",async()=>{
  let now=stamp;
  const l=await fixture({now,clock:()=>now});
  const phone=(via,phase,t,token="a")=>l.interact({op:"medium",selection:{via,phase,token:token.repeat(64),
    route:"f".repeat(64),since:1}},now=stamp+t);
  try {
    l.publish=()=>true;
    l.next=stamp+900;
    const before=await l.interact({op:"view"},stamp+86);
    l.pendingLine={via:"phone",started:stamp+87,line:"private draft"};
    const held=await l.interact({op:"view"},stamp+88);
    assert.deepEqual(held.offers,[]);
    assert.match(JSON.stringify(held),/正在打开 QQ/);
    assert(!JSON.stringify(held).includes("private draft"));
    assert(!(await l.interact({op:"select",selection:select(before,"brew",87)},stamp+89)).ok);
    assert(!(await phone("phone","opening",89)).ok);
    l.pendingLine=null;
    assert((await phone("phone","opening",90)).ok);
    assert(!(await phone("phone","active",90)).ok);
    assert.equal((await phone("phone","active",92)).device.phase,"active");
    assert.equal((await phone("phone","posted",93)).device.phase,"posted");
    assert.equal(l.habitat.at,"sofaWindow");
    assert.equal((await phone("computer","opening",95,"b")).delay,3000);
    assert(!(await phone("computer","active",96,"b")).ok);
    assert((await phone("computer","active",99,"b")).ok && l.habitat.at==="desk");
    assert(!(await phone("computer","posted",100)).ok);
    assert((await phone("computer","posted",101,"b")).ok);
    const device=read(l.out).home.device;
    assert.deepEqual(Object.keys(device).sort(),["begin","phase","until","via","world"]);
    assert.equal(device.via,"computer");
    l.start(assert.fail);
    assert.equal(l.alarm,device.until/1000); // expire the projection without waking the model
    assert(!deviceView(l,(stamp+128)*1000));
    assert((await phone("phone","opening",130,"c")).ok);
    l.habitat.revision++;
    assert(!(await phone("phone","active",132,"c")).ok);
    assert(!l.contact.client && l.next===stamp+900);
  } finally { await l.close(); }
  const b=await fixture({home:l.home,now:stamp+134});
  try {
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
  } finally { await b.close(); }
});
