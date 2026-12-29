import test from "node:test";
import assert from "node:assert/strict";
import { T, gift, withRoom, usage } from "./presence-fixture.mjs";
const d = await import("../hd0/dwelling.mjs");
const { reflection } = await import("../actor/memory.mjs");
const { effect } = await import("../actor/association.mjs");

for (const [intent,change,reason] of [
  ["lamp_dim","lamp_bright","concern"],
  ["refill","drink","delivery"],
]) test("one ordinary tool call and one real change, not a scripted response: "+intent,()=>withRoom(async r=>{
  const views=[], note="想知道她会不会喜欢这样。";
  if (intent==="refill") {
    await r.serve(0,"brew");
    await r.serve(1,"drink");
  }
  r.l.respond=async view=>{
    views.push(view);
    if (views.length===1) assert.equal((await view.room(intent,{},()=>{})).stage,"started");
    return {usage,note:views.length===1 ? note : undefined};
  };
  r.l.next=T+2;
  await r.tick(2);
  assert.equal(r.l.dwelling.current.id,intent);
  assert.ok(!("offers" in views[0] || "allowed" in views[0].facts));
  const end=r.l.dwelling.current.end-T;
  assert.equal(r.l.dwelling.handoffs?.tea,undefined);
  await r.tick(end);
  assert.equal(r.l.dwelling.current,null);
  const next=r.l.next;
  await r.near(end+1);
  await r.serve(end+2,change);
  assert.equal(views.length,1);
  await r.tick(end+4);
  assert.equal(views.length,2);
  assert.ok(views[1].facts.nearbyChanges[0].via.includes(reason));
  assert.ok(views[1].facts.onMind.some(x=>x.wish===note));
  assert.equal(r.l.next,next);
  assert.equal(r.l.dwelling.current,null);
  assert.equal(r.rows()[0].plan,null);
  assert.ok(!JSON.stringify(r.rows()).includes(note));
}));

test("a merged observation isn't hidden by the availability of a private device",()=>withRoom(async r=>{
  await r.tea();
  r.l.next=T+5;
  r.l.channel={offers:()=>[{via:"phone",label:"用手机联系"}]};
  const views=[];
  let visitor;
  r.l.respond=async view=>{
    views.push(view);
    visitor=await view.room("inspect",{object:"visitor"},()=>{});
    return {usage};
  };
  await r.tick(5);
  assert.equal(views.length,1);
  assert.ok(views[0].facts?.nearbyChanges?.length);
  assert.equal(views[0].contact,"near");
  assert.ok(visitor.verbs.includes("glance"));
  assert.equal(views[0].recipient.targets[0].label,"用手机联系");
  assert.equal(r.l.attention.sample(r.l,T+5).rows.length,0);
}));

test("Only the consumed handoff survives restart as a single reason, not a receipt id", async () => {
  const {rows} = await gift();
  assert.deepEqual(rows[0].sense.ambient,[{object:"tea",count:1,via:["delivery"]}]);
  assert.equal(effect("cook"),"dishes");
  assert.equal(effect("check_balcony"),"plant.balcony");
  for (const value of ["water_break","water_balcony_other","toString","private",{},null])
    assert.equal(effect(value),null);
});

test("A shared tea set does not make both cups a delivery",()=>withRoom(async r=>{
  const {l}=r;
  assert.ok((await r.send(0,"seated",{seat:"sofaInner",kind:"tea"})).ok);
  await l.perform({action:"drink"},T+1);
  await r.tick(13);
  await r.near(14); await r.serve(15,"drink"); await r.serve(16,"refill");
  let cue;
  l.respond=view=>{ cue=view.association; return r.observe(view); };
  await r.turn(18);
  assert.deepEqual(r.calls[0].nearbyChanges.map(x=>[x.field,x.via]),
    [["otherCupMl",["delivery"]],["myCupMl",undefined]]);
  assert.match(cue,/对方杯中/);
  assert.doesNotMatch(cue,/自己杯中/);
}));

for (const reason of ["plain","cancelled","lost","rebuilt","away","quota","sleep","chat","expired"])
  test("A sip alone is not an opportunity: "+reason, () => withRoom(async r => {
    const {l} = r;
    if (["plain","cancelled"].includes(reason)) await r.serve(0,"brew");
    else assert.ok((await r.send(0,"seated",{seat:"sofaInner",kind:"tea"})).ok);
    if (reason === "cancelled") {
      await r.serve(1,"drink");
      d.begin(l.body,"refill",T+2,9);
      d.finish(l.body,T+3,true);
    }
    if (reason === "lost") await r.serve(1,"drink");
    if (reason === "rebuilt") {
      for (const n of [1,2,3]) await r.serve(n,"drink");
      await r.serve(4,"brew");
    }
    if (reason === "sleep") d.begin(l.body,"sleep",T+1,120);
    if (reason === "quota") l.pulseSlots = [T-40,T-30,T-20,T-10];
    const n = reason === "expired" ? 7250 : 6;
    l.next = T+n+120;
    await r.near(n); await r.serve(n+1,"drink");
    if (reason === "chat") await r.near(n+2,false);
    if (reason === "away") await r.send(n+2,"gone");
    await r.tick(n+5);
    assert.ok(!l.turn && !r.calls.length);
  }));

for (const kind of ["related","dropped","unrelated","text","old","unknown"])
  test("Only a live, explicitly anchored wish may lower the threshold: "+kind, () => withRoom(async r => {
    const {l} = r, wish = {text:"我还惦记那盏灯"};
    if (kind !== "text") wish.target = {unrelated:"curtain",unknown:"hidden"}[kind] ?? "lamp";
    await l.perform({action:"rest",wish,seconds:1800},T);
    if (kind === "unknown") assert.deepEqual(Object.keys(l.lingering),[]);
    if (kind === "dropped") {
      const [ref] = Object.keys(l.lingering);
      assert.ok(ref);
      delete l.lingering[ref];
      assert.deepEqual(Object.keys(l.lingering),[]);
    }
    if (kind === "old") Object.values(l.lingering)[0].born -= 86401;
    l.persist();
    await r.reopen(3);
    await r.near(5); await r.serve(6,"lamp_dim");
    if (kind === "related") {
      await r.turn(9);
      assert.deepEqual(r.calls[0].nearbyChanges[0].via,["concern"]);
      assert.equal(Object.values(r.calls[0].onMind)[0].target,"lamp");
      assert.ok(!JSON.stringify(r.rows()).includes(wish.text));
      await r.reopen(15); await r.near(220); await r.serve(222,"lamp_bright"); await r.tick(225);
      assert.equal(r.calls.length,1);
      assert.ok(!r.l.turn);
    } else {
      await r.tick(9);
      assert.ok(!r.l.turn && !r.calls.length);
    }
  }));

for (const kind of ["completed","cancelled","released"])
  test("An association requires a cited, completed, unreleased experience: "+kind, () => withRoom(async r => {
    const {l} = r;
    l.memory.record({action:"curtain_close",status:kind === "cancelled" ? "cancelled" : "completed",at:T,source:"home"});
    const q = {onMind:{}};
    l.journal.begin(l,T+2);
    reflection.offer(l,q,T+2);
    reflection.remember(l,{q},T+2,{note:"这件小事我记下了"});
    l.journal.finish(l,T+2,"ok");
    if (kind === "released") {
      l.retrospect.memories=[];
    }
    l.persist();
    await r.reopen(4); await r.near(6); await r.serve(7,"curtain_open");
    if (kind === "completed") {
      await r.turn(10);
      assert.deepEqual(r.rows()[0].sense.ambient[0].via,["experience"]);
      assert.ok(!JSON.stringify(r.rows()).includes("记下"));
    } else {
      await r.tick(10);
      assert.ok(!r.l.turn && !r.calls.length);
    }
  }));

for (const order of ["host","guest","both"])
  test("Eating and clearing preserve the other serving: "+order, () => withRoom(async r => {
    let {l} = r;
    d.begin(l.body,"cook",T,60);
    assert.ok(!(await r.send(2,"serve",{skill:"meal",serial:l.dwelling.rev})).ok);
    assert.ok(l.advance_world(T+55,0));
    assert.deepEqual(d.plates(l.dwelling),[1,1]);
    if (order === "guest") await r.serve(56,"meal");
    assert.ok(d.can(l.body,"meal",T+57));
    d.begin(l.body,"meal",T+57,60);
    if (order === "both") await r.serve(58,"meal");
    assert.ok(l.advance_world(T+96,0));
    if (order === "host") {
      d.begin(l.body,"clear",T+97,60);
      assert.ok(l.advance_world(T+141,0));
      await r.reopen(142);
      l = r.l;
      assert.deepEqual(d.plates(l.dwelling),[1,0]);
      assert.ok(!d.can(l.body,"meal",T+143));
      await r.near(144); await r.serve(145,"meal"); await r.turn(148);
      assert.deepEqual(r.rows()[0].sense.ambient[0].via,["delivery"]);
    }
    assert.equal(d.plates(l.dwelling)[0],2);
    assert.ok(!d.plates(l.dwelling).includes(1));
    assert.ok(!(await r.send(151,"serve",{skill:"meal",serial:l.dwelling.rev})).ok);
    await r.serve(152,"clear");
    assert.deepEqual(d.plates(l.dwelling),[0,0]);
    assert.ok(d.can(l.body,"cook",T+153));
    assert.deepEqual(d.plates({kitchen:"served"}),[1,1]);
    assert.ok(!d.plates({kitchen:"dirty"}).includes(1));
  }));
