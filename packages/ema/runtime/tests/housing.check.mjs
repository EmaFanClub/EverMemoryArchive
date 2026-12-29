import test from "node:test";
import assert from "node:assert/strict";
import { fixture,watch } from "./fixture.mjs";
import { pageFor } from "./presence-page.mjs";
import { openStudio } from "./studio-peer.mjs";
const {page}=await import("../actor/journal.mjs");
const {project,can,IDS}=await import("../hd0/dwelling.mjs");
const {reduceFrame}=await import("../hd0/frame.mjs");

test("thinking changes the resident's status, not the monitored World or the public audience",async()=>{
  const now=1797696200;
  let deciding;
  const l=await fixture({now,observe:async()=>{
    deciding=latest();
    return {usage:{cache_write:0,cache_read:20,output:18}};
  }});
  const latest=watch(l);
  try {
    const start=latest(), {spines,...pose}=start.habitat;
    assert.equal(spines,l.body.catalog.length);
    const ordinary=reduceFrame(start,false,now);
    assert.deepEqual(ordinary.habitat,pose);
    assert(!ordinary.home && !ordinary.timing);
    await l.decide(now);
    const live=reduceFrame(deciding,true,now);
    assert.equal(live.status,"deciding");
    assert.equal(live.activity,start.activity);
    assert.deepEqual(live.habitat,start.habitat);
    assert.deepEqual(live.home,start.home);
    const quiet=reduceFrame(deciding,false,now);
    assert.equal(quiet.status,"deciding");
    assert(!quiet.activity && !quiet.habitat && !quiet.home && !quiet.timing);
    const denied=reduceFrame({...deciding,attention:{mode:"deciding",fault:"auth"}},true,now);
    assert.deepEqual(denied.habitat,pose);
    assert(!denied.home);
  } finally { await l.close(); }
});

test("household effects are visible once, including interruption or a closed room",async()=>{
  const chosen=new Set();
  let now=Date.parse("2026-12-18T13:19:00+08:00")/1000;
  const open=home=>fixture({home,now,clock:()=>now});
  let l=await open(),frame=watch(l);
  const recent=()=>page(l.home,now).rows[0];
  async function choose(action,restart=false) {
    const q=l.question(now);
    assert(!q.call && !q.visitor && !q.nearbyChanges);
    assert(can(l.body,action,now),action);
    chosen.add(action);
    l.respond=async view=>{
      assert.equal((await view.room(action,{},()=>{})).stage,"started");
      return {usage:{cache_write:500,cache_read:20,output:18}};
    };
    await l.decide(++now);
    const job=structuredClone(l.dwelling.current),rev=l.dwelling.rev,alarm=l.next,before=l.energy.meter(now).calls;
    assert.equal(job?.id,action);
    assert.equal(alarm,Math.max(now+60,job.end));
    assert(!project(l,now).available.length);
    assert.equal(recent().execution.stage,"started");
    now+=2;
    if (restart) {
      await l.close();
      l=await open(l.home);
      frame=watch(l);
      assert.deepEqual(l.dwelling.current,job);
    }
    if (job.end===alarm) {
      now=job.end;
      assert(l.advance_world(now,0) && !l.advance_world(now,0));
      const prop={sleep:"rested",game:"played",music:"record"}[action];
      if (prop) assert.equal(l.dwelling[prop],job.end-job.start);
    } else {
      now=job.end+1;
      await l.tick(now,1);
      const after=project(l,now);
      assert.equal(after.rev,rev+1);
      assert(!after.active);
      await l.tick(now,1);
      assert.deepEqual(project(l,now),after);
    }
    assert.equal(recent().execution.stage,"completed");
    assert.equal(l.next,alarm);
    assert.equal(l.energy.meter(job.start).calls,before);
    l.emit(now);
    assert.deepEqual(reduceFrame(frame(),true,now).home,project(l,now));
    return project(l,now);
  }
  try {
    for(const op of ["tv","web","meal_with","contact","visit","message","qq","real_world"]) assert(!IDS.includes(op));
    assert(!can(l.body,"meal",now));
    assert.equal((await choose("cook",true)).state[0],1);
    assert(!can(l.body,"cook",now));
    const after=await choose("meal");
    assert.deepEqual(after.plates,[1,2]);
    assert(!after.available.includes("meal") && after.visitor.includes("meal"));
    assert.deepEqual((await choose("clear")).plates,[1,0]);
    const guest=pageFor(l);
    assert((await guest.page.use({skill:"meal",revision:l.habitat.revision,serial:l.dwelling.rev})).ok);
    guest.disconnect();
    assert.equal(project(l,now).state[0],2);
    assert.equal((await choose("clear")).state[0],0);
    assert.equal((await choose("brew")).state[1],1);
    assert.equal((await choose("drink")).state[1],0);
    assert.equal((await choose("laundry")).state[2],1);
    assert(!can(l.body,"collect",now));
    now+=5405;
    assert.equal((await choose("collect")).state[2],0);
    for (const id of ["wash","shower","water_break"]) await choose(id);
    assert(!can(l.body,"water_break",now));
    assert((await choose("night_on")).night);
    assert(!(await choose("night_off")).night);
    await choose("sleep",true);
    await choose("game");
    await choose("music");
    assert.equal((await choose("climate")).state[3],1);
    assert.equal((await choose("climate_off")).state[3],0);
    for (const id of ["lamp_dim","lamp_off","lamp_bright","curtain_open","curtain_close","curtain_auto"]) await choose(id);
    for (const plant of ["living","balcony","shelf","desk"]) {
      if (plant==="desk") now+=48*3600;
      for(const op of ["check","wipe","water"]) await choose(op+"_"+plant,op==="water");
      assert(!can(l.body,"water_"+plant,now));
    }
    assert.equal(l.dwelling.pots.living.dose,180);
    const budget=l.energy.meter(now),alarm=l.next=now+180;
    const studio=await openStudio(l);
    const choice=skill=>({skill,revision:l.habitat.revision,serial:l.dwelling.rev});
    const chooseHere=skill=>studio.activate(choice(skill));
    assert(!(await chooseHere("tv")).ok && !(await studio.activate({...choice("cook"),text:"x"})).ok);
    const req=choice("cook");
    const started=await studio.activate(req);
    assert(started.ok);
    const selected=l.dwelling.current.key;
    const count=studio.frames.length;
    await studio.onEvent({type:"activate",id:started.id,...req});
    assert(!(await studio.activate(req)).ok && !(await chooseHere("cook")).ok);
    assert.equal(studio.frames.length,count+2);
    assert.equal(l.dwelling.current.key,selected);
    now+=4;
    assert((await chooseHere("break_activity")).ok);
    assert.equal(page(l.home,now).rows.find(r=>r.id===selected).execution.stage,"cancelled");
    assert.equal(l.dwelling.kitchen,"clean");
    assert((await chooseHere("cook")).ok);
    assert.equal(recent().trigger,"studio");
    await l.tick(now+=65,1);
    assert.equal(recent().execution.stage,"completed");
    assert.equal(l.next,alarm);
    assert.deepEqual(l.energy.meter(now),budget);
    assert.equal(frame().home.state[0],1);
    assert.deepEqual(IDS.filter(i=>!chosen.has(i)),["refill"]);
  } finally { await l.close(); }
});
