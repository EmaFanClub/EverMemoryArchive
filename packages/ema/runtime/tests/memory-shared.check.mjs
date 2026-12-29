// The same disposable resident exercises room-originated object edits and
// self-selected household jobs. No browser, installed actor or real request.
import test from "node:test";
import assert from "node:assert/strict";
import {fixture,watch} from "./fixture.mjs";
import {pageFor} from "./presence-page.mjs";

test("shared cups and household effects survive two restores without a guest scheduling a turn",async()=>{
  const d=await import("../hd0/dwelling.mjs");
  let now=1797696200;
  let l=await fixture({now,clock:()=>now});
  const home=l.home,frame=watch(l);
  let guest=pageFor(l);
  const change=async(skill,extra={})=>(await guest.page.use({skill,
    revision:l.habitat.revision,serial:l.dwelling.rev,...extra})).ok;
  const reboot=async()=>{
    guest.disconnect();
    await l.close();
    l=await fixture({home,now,clock:()=>now});
    guest=pageFor(l);
  };
  async function step(action){
    now++;
    assert.ok(d.can(l.body,action,now),action);
    l.respond=async view=>{
      assert.equal((await view.room(action,{},()=>{})).stage,"started");
      return {usage:{cache_write:500,cache_read:20,output:18}};
    };
    await l.decide(now,()=>now);
    assert.equal(l.outcome,action);
  }
  try {
    const mark=()=>[l.next,l.habitat.revision,l.energy.meter(now).calls];
    const before=mark();
    const legacy=d.initial(now);
    legacy.tea=1;
    assert.deepEqual(d.cups(legacy),[0,150]);
    assert.ok(!Object.hasOwn(legacy,"cups"));
    assert.deepEqual(await l.body.execute({op:"use",req:{skill:"brew",actor:"resident",
      revision:l.habitat.revision,serial:l.dwelling.rev}},now),{ok:false,reason:"invalid"});
    assert.ok(!await change("sleep"));
    assert.ok(!await change("refill"));
    assert.ok(await change("brew"));
    assert.ok(!d.can(l.body,"refill",now));
    assert.ok(!await change("drink",{serial:0}));
    assert.ok(await change("drink"));
    assert.deepEqual(frame().home.cups,[100,0]);
    assert.deepEqual(mark(),before);
    assert.equal(l.question(now).visitor,undefined);
    assert.equal(l.question(now).nearbyChanges,undefined);
    assert.ok(!l.dwelling.current&&d.can(l.body,"refill",now));
    now+=1201;
    await reboot();
    assert.deepEqual(d.cups(l.dwelling),[100,0]);
    await step("refill");
    assert.ok(!await change("drink"));
    assert.deepEqual(d.cups(l.dwelling),[100,0]);
    assert.ok(d.finish(l.body,now,true));
    assert.deepEqual(d.cups(l.dwelling),[100,0]);
    await step("refill");
    now=l.dwelling.current.end;
    assert.ok(l.advance_world(now,0));
    assert.deepEqual(d.cups(l.dwelling),[150,0]);
    assert.ok(!d.can(l.body,"refill",now));

    await step("brew");
    now=l.dwelling.current.end;
    assert.ok(l.advance_world(now,0));
    await step("drink");
    const end=l.dwelling.current.end;
    assert.ok(await change("refill"));
    assert.ok(!await change("refill"));
    assert.equal(l.dwelling.current.end,end);
    now=end;
    assert.ok(l.advance_world(now,0));
    assert.deepEqual(d.cups(l.dwelling),[150,150]);
    assert.ok(!await change("refill"));
    for(let i=0;i<3;i++)assert.ok(await change("drink"));
    assert.ok(d.can(l.body,"refill",now));
    assert.ok(await change("brew"));
    assert.ok(!d.can(l.body,"refill",now));
    assert.ok(await change("cook"));
    assert.ok(d.can(l.body,"meal",now));
    assert.ok(await change("clear"));
    assert.ok(await change("water_living"));
    assert.ok(!await change("water_living"));
    for(const skill of ["lamp_dim","curtain_open","climate","laundry"])assert.ok(await change(skill),skill);
    assert.ok(!await change("collect"));

    await reboot();
    assert.deepEqual(d.cups(l.dwelling),[150,150]);
    assert.ok(!d.can(l.body,"refill",now));
    assert.equal(l.dwelling.lamp,1);
    assert.equal(l.dwelling.kitchen,"clean");
    assert.equal(l.dwelling.linen,"hanging");
  } finally {await l.close();}
});
