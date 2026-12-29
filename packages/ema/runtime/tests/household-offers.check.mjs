// One owner, an offline fixture and explicitly selected actions. A physical
// change is evidence for a decision, never a pre-authorised response.
import test from "node:test";
import assert from "node:assert/strict";
import { T, withRoom } from "./presence-fixture.mjs";
import { Book, node, habitat } from "../hd0/reading.mjs";
const d=await import("../hd0/dwelling.mjs");
const {inspect}=await import("../hd0/home.mjs");
const {can}=await import("../hd0/activity.mjs");

const perform=(l,action,extra={},now=T)=>l.perform({action,seconds:300,revision:l.habitat.revision,...extra},now);
const held=l=>[l.habitat.hand,l.habitat.mounted,l.r.book.edition,l.r.cursor.a,l.r.clock,l.r.end];
const local=(l,t,id)=>inspect(l.body,t,{action:"inspect",object:id},{local:true});
function probe(r,check) {
  r.l.respond=async view=>{
    const room=(object)=>view.room("inspect",object ? {object} : {},()=>{});
    await check(room,view);
    return r.observe(view);
  };
}

for (const action of ["meal","cook","lamp_bright","curtain_close"]) {
  test("an observed object offers a real but optional action: "+action,()=>withRoom(async r=>{
    const {l}=r, alarm=l.next;
    if (action==="cook") await r.serve(-1,"cook");
    await r.near(0);
    await r.serve(1,action==="cook"?"clear":action==="meal"?"cook":"curtain_open");
    await r.serve(2,"lamp_dim");
    const before=structuredClone(l.dwelling);
    assert.equal(before.current,null);
    assert.equal(r.calls.length,0);
    r.action=action;
    const target={meal:"dishes",cook:"stove",lamp_bright:"lamp",curtain_close:"curtain"}[action];
    probe(r,async(room,view)=>{
      const visible=await room();
      assert.ok(visible.objects.some(o=>o.id===target));
      assert.ok((await room(target)).verbs.includes(action));
      for (const id of ["sleep","game","refill","brew","water_desk","lamp_dim","attention"])
        assert.equal((await view.room(id,{},()=>{})).stage,"rejected");
    });
    await r.turn(5);
    const q=r.calls[0];
    assert.ok(!("allowed" in q) && !("offers" in q));
    const job=l.dwelling.current;
    assert.equal(job.origin,"ambient");
    assert.equal(job.id,action);
    assert.deepEqual([l.dwelling.kitchen,l.dwelling.lamp,l.dwelling.curtain],
      [before.kitchen,before.lamp,before.curtain]);
    assert(!l.advance_world(job.end-1,0));
    assert(l.advance_world(job.end,0));
    assert(!l.advance_world(job.end,0));
    if (action==="cook") assert.deepEqual(d.plates(l.dwelling),[1,1]);
    if (action==="meal") assert.deepEqual(d.plates(l.dwelling),[1,2]);
    if (action==="lamp_bright") assert.equal(l.dwelling.lamp,2);
    if (action==="curtain_close") assert.equal(l.dwelling.curtain,2);
    assert.equal(l.next,alarm);
    assert.equal(l.energy.meter(T).calls,1);
  }));
}

test("a physical action is independent of the next time the actor wants to think",()=>withRoom(async r=>{
  const {l}=r;
  await r.serve(-1,"cook");
  await r.near(0);
  await r.serve(1,"clear");
  await r.serve(2,"climate");
  l.next=T+59;
  r.action="cook";
  probe(r,async room=>{
    assert.ok((await room("stove")).verbs.includes("cook"));
    assert.ok((await room("cooler")).verbs.includes("climate_off"));
  });
  await r.turn(5);
  assert.equal(l.dwelling.current.id,"cook");
  assert.equal(l.next,T+59);
  assert.equal(r.rows()[0].status,"ok");
}));

test("a real book survives a one-hand lease; two-hand work needs a separate, reachable put",()=>withRoom(async r=>{
  let l=r.l;
  l.advance_world(T+3,3);
  const pos=held(l), saved=structuredClone(l.habitat.bins);
  assert(pos[4]>0);
  const ui=d.project(l,T+4).available;
  for (const [id,object] of [["lamp_dim","lamp"],["curtain_open","curtain"],["climate","cooler"],["check_living","plant.living"]]) {
    assert(ui.includes(id) && local(l,T+4,object).verbs.includes(id));
    assert(can(l.body,{action:id},T+4));
  }
  for (const id of ["cook","shower","sleep","game","brew","shelf","bili"]) {
    assert(!can(l.body,{action:id},T+4) && !can(l.body,{action:id},T+4,{local:true}));
  }
  await assert.rejects(perform(l,"cook"),/unavailable/);
  await assert.rejects(perform(l,"lamp_dim",{target:"curtain"}),/unavailable/);
  assert.equal(l.activity,"reading");
  await perform(l,"lamp_dim",{target:"lamp"},T+4);
  assert.deepEqual(held(l),pos);
  assert.deepEqual(l.habitat.bins,saved);
  await r.reopen(6);
  l=r.l;
  assert(l.advance_world(T+8,0));
  assert.deepEqual(held(l),pos);
  assert.deepEqual(l.habitat.bins,saved);
  await perform(l,"move",{to:"desk"},T+9);
  assert(!can(l.body,{action:"put"},T+9));
  await assert.rejects(perform(l,"cook",{},T+9));
  assert.deepEqual(held(l),pos);
  await perform(l,"move",{to:"night"},T+10);
  await perform(l,"put",{target:"book.0"},T+11);
  assert.equal(habitat.where(l.habitat,0),"night");
  assert.equal(l.dwelling.current,null);
  await perform(l,"cook",{target:"stove"},T+12);
  assert(l.advance_world(T+66,0));
  assert.equal(habitat.where(l.habitat,0),"night");
  await perform(l,"move",{to:"night"},T+67);
  await perform(l,"take",{index:0},T+68);
  assert.deepEqual(held(l),pos);
  assert.equal(l.energy.meter(T).calls,0);
},{reading:true}));

test("nearby changes cannot take over a reader, move the book or replace the alarm",()=>withRoom(async r=>{
  const {l}=r, before=held(l), alarm=l.next;
  await r.near(0); await r.serve(1,"lamp_dim"); await r.serve(2,"curtain_open");
  probe(r,async room=>{
    assert.deepEqual((await room("lamp")).verbs,[]);
    assert.deepEqual((await room("curtain")).verbs,[]);
  });
  await r.turn(5);
  assert.equal(l.activity,"reading");
  assert.deepEqual(held(l).slice(0,3),before.slice(0,3));
  assert.ok(l.r.clock>before[4],"reading continues while noticing the change");
  assert.equal(l.next,alarm);
  assert.equal(l.dwelling.current,null);
},{reading:true}));

test("a held book permits a chosen control, not a visitor's cup or a compulsory pause",()=>withRoom(async r=>{
  const {l}=r;
  await perform(l,"rest");
  const before=held(l), alarm=l.next;
  await r.tea();
  await r.serve(4,"lamp_dim");
  r.action="lamp_off";
  probe(r,async room=>{
    assert.deepEqual((await room("lamp")).verbs.sort(),["lamp_bright","lamp_off"]);
    assert.deepEqual((await room("tea")).verbs,[]);
  });
  await r.turn(7);
  assert.equal(l.dwelling.current.id,"lamp_off");
  assert(l.advance_world(T+12,0));
  assert.deepEqual(held(l),before);
  assert.deepEqual(d.cups(l.dwelling),[50,0]);
  assert.equal(l.next,alarm);
  await perform(l,"put",{},T+13);
  assert(d.can(l,"refill",T+13));
  assert(!local(l,T+13,"tea").verbs.includes("refill"));
},{reading:true}));

test("studio still rejects stale observations but never clips the physical lease to an alarm",()=>withRoom(async r=>{
  const {l}=r;
  const choose=(skill,extra={})=>r.send(1.5,"house",{skill,serial:l.dwelling.rev,...extra});
  l.next=T+2;
  assert.equal((await choose("game",{serial:99})).reason,"stale");
  assert((await choose("game")).ok);
  assert.deepEqual([l.dwelling.current.start,l.dwelling.current.end],[T+1,T+1+d.DURATION.game]);
  assert((await choose("break_activity")).ok);
  assert.equal((await choose("break_activity")).reason,"stale");
  assert.equal(l.dwelling.last.status,"cancelled");
}));

test("inspection never fetches or grants unavailable media, and carries no budget",()=>withRoom(async r=>{
  const {l}=r;
  l.habitat.at="desk";
  l.r.origin=new Book("","","","",""," ");
  l.r.mount(l.r.origin);
  l.r.fetch=null;
  l.r.tab=node("old","offline",Array(8).fill({op:"chapter",label:"inaccessible",by:""}));
  {
    const q=l.question(T);
    assert(!("budgetCNY" in q));
    assert.equal(q.book,null);
    assert.deepEqual(q.items,[]);
    assert.equal(q.desk,null);
    for (const id of ["reader","read","next","open","later","shelf","bili"]) {
      assert(!can(l.body,{action:id},T));
      await assert.rejects(perform(l,id),/unavailable/);
    }
    assert(d.can(l,"cook",T));
    l.r.fetch=()=>assert.fail("an offer cannot fetch");
    l.r.tab.links[0]={op:"text",label:"heading",by:""};
    const inspectLink=i=>inspect(l.body,T,{action:"inspect",object:"link."+i});
    assert.equal(inspectLink(0),null); // a visible heading isn't a link
    assert.deepEqual(inspect(l.body,T,{action:"inspect",object:"text.0"}).verbs,[]);
    assert.deepEqual(inspectLink(1).verbs,["open"]);
    assert.equal(inspectLink(5),null);
    l.r.tab.offset=5;
    l.r.tab.links.fill(l.r.tab.links[0],5);
    assert.equal(inspectLink(1),null); // only off-screen links remain
  }
}));
