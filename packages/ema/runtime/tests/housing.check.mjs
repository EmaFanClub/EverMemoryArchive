import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture,watch } from "./fixture.mjs";
const {page}=await import("../actor/journal.mjs");
const {project,finish,IDS}=await import("../hd0/dwelling.mjs");
const {reduceFrame}=await import("../hd0/frame.mjs");

test("household effects are visible once, including interruption or a closed room",async()=>{
  const client=randomUUID(),chosen=new Set();
  let now=Date.parse("2026-12-18T13:19:00+08:00")/1000;
  const open=home=>fixture({home,now,clock:()=>now});
  let l=await open(),frame=watch(l);
  const signal=(skill,op="house",extra)=>l.signal({client,op,skill,revision:l.habitat.revision,serial:l.dwelling.rev,...extra},now);
  const recent=()=>page(l.home,now).rows[0];
  async function choose(action,restart=false) {
    const q=l.question(now);
    assert(!q.contact && !q.visitor && !q.nearbySkills);
    assert(q.allowed.includes(action),action);
    chosen.add(action);
    l.respond=async view=>{
      await view.act(action);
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
    assert(!l.actions(now).includes("meal"));
    assert.equal((await choose("cook",true)).state[0],1);
    assert(!l.actions(now).includes("cook"));
    const after=await choose("meal");
    assert.deepEqual(after.plates,[1,2]);
    assert(!after.available.includes("meal") && after.visitor.includes("meal"));
    assert.deepEqual((await choose("clear")).plates,[1,0]);
    assert((await signal("meal","serve")).ok);
    assert.equal(project(l,now).state[0],2);
    assert.equal((await choose("clear")).state[0],0);
    assert.equal((await choose("brew")).state[1],1);
    assert.equal((await choose("drink")).state[1],0);
    assert.equal((await choose("laundry")).state[2],1);
    assert(!l.actions(now).includes("collect"));
    now+=5405;
    assert.equal((await choose("collect")).state[2],0);
    for (const id of ["wash","shower","water_break"]) await choose(id);
    assert(!l.actions(now).includes("water_break"));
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
      assert(!l.actions(now).includes("water_"+plant));
    }
    assert.equal(l.dwelling.pots.living.dose,180);
    const budget=l.energy.meter(now),alarm=l.next=now+180;
    assert(!(await signal("tv")).ok && !(await signal("cook","house",{text:"x"})).ok);
    const req={op:"house",skill:"cook",client,revision:l.habitat.revision,serial:l.dwelling.rev};
    assert((await l.signal(req,now)).ok);
    const selected=l.dwelling.current.key;
    assert(!(await l.signal(req,now)).ok && !(await signal("cook")).ok);
    now+=4;
    assert((await signal("break_activity")).ok);
    assert.equal(page(l.home,now).rows.find(r=>r.id===selected).execution.stage,"cancelled");
    assert.equal(l.dwelling.kitchen,"clean");
    assert((await signal("cook")).ok);
    assert.equal(recent().trigger,"studio");
    await l.tick(now+=65,1);
    assert.equal(recent().execution.stage,"completed");
    assert.equal(l.next,alarm);
    assert.deepEqual(l.energy.meter(now),budget);
    assert.equal(frame().home.state[0],1);
    assert.deepEqual(IDS.filter(i=>!chosen.has(i)),["refill"]);
  } finally { await l.close(); }
});
