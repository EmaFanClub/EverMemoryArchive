import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture } from "./fixture.mjs";
import { adapter } from "./presence-adapter.mjs";
const { page } = await import("../actor/journal.mjs");
const { begin, plates } = await import("../hd0/dwelling.mjs");
const { dispatch, idea } = await import("../actor/course.mjs");

// Real world, decision adapter, journal and writer. Both the model stream
// and outbound device transport terminate in this test.
export async function mediumScenario() {
  const t=Date.parse("2026-12-18T13:19:00+08:00")/1000;
  let now=t, plan, calls=0;
  const posts=[], events=[];
  const brain=adapter(q=>{
    calls++;
    return plan;
  });
  const open=home=>fixture({home,now,clock:()=>now,brain});
  let l=await open();
  const state=()=>JSON.parse(readFileSync(l.store,"utf8"));
  const opened=()=>{events.push("open");return true};
  const sink=(_text,_at,_invitation,proof)=>{
    assert.equal(state().course.last.phase,"submitting");
    assert.equal(state().course.last.opened,true);
    posts.push(proof);
    events.push("post");
    return true;
  };
  sink.open=opened;
  l.channel=sink;
  const decide=async(at,fields)=>{
    now=at;
    plan={action:"rest",seconds:600,...fields};
    await l.decide(now);
    assert.equal(l.errors,0);
    assert(!l.prevent);
  };
  const wish=async at=>{
    await decide(at,{reach:{kind:"share",theme:"钢琴课"}});
    assert(idea(l,at));
  };
  const attempt=async(at,changes)=>{
    l.departed=at-601;
    await decide(at,{reach:{id:idea(l,at),choose:"try"},outsideLine:"最近顺利吗？",...changes});
  };
  const restart=async at=>{
    await l.close();
    now=at;
    l=await open(l.home);
    l.channel=sink;
  };
  try {
    await wish(t);
    await attempt(t+600);
    await attempt(t+1200,{via:"unknown"});
    assert(!l.lineAttempt && !l.pendingLine && idea(l,t+1201));
    await attempt(t+1800,{action:"shower",via:"phone"});
    assert.equal(l.dwelling.current.id,"shower");
    assert(!l.pendingLine);
    l.advance_world(t+1900,0);
    assert(idea(l,t+1900) && !l.lineAttempt && !events.length);
    begin(l.body,"cook",t+2000,600);
    l.advance_world(t+2300,0);
    l.habitat.at="sofaWindow";
    const start=t+2400;
    await attempt(start,{action:"meal",via:"phone"});
    const due=l.next,job=structuredClone(l.dwelling.current);
    assert(l.pendingLine && !events.length);
    for(const dt of [1,2]) await l.tick(now=start+dt,1);
    assert.deepEqual(events,["open"]);
    assert.equal(l.habitat.at,"sofaWindow");
    assert.deepEqual(l.dwelling.current,job);
    await l.tick(now=start+3,1);
    await l.tick(now=start+4,1);
    assert.deepEqual(events,["open","post"]);
    assert.equal(l.course.last.result,"sent");
    assert.equal(posts[0].choice.attention,"alongside");
    assert.equal(job.id,"meal");
    assert.deepEqual(l.dwelling.current,job);
    assert.equal(l.next,due);
    assert.equal(calls,5);
    assert(!JSON.stringify(state()).includes("最近顺利"));
    l.advance_world(job.end,0);
    assert.deepEqual(plates(l.dwelling),[1,2]);
    assert.equal(l.next,due);

    let day=0;
    for(const mode of ["stale","failed_open","return","restart","delayed","lost","revoked"]) {
      const at=start+(++day)*86400+30;
      await wish(at-600);
      l.habitat.at="sofaWindow";
      sink.open=mode==="failed_open"?()=>false:opened;
      await attempt(at,{via:"computer"});
      assert(l.pendingLine && l.lineAttempt===start+3);
      if(mode==="stale") l.habitat.revision++;
      if(mode==="delayed") {
        await dispatch(l,now=at+28);
        assert(!l.pendingLine.opened);
      } else {
        await dispatch(l,now=at+3);
        if(mode==="lost") l.habitat.hand=0;
        await dispatch(l,now=at+4);
        if(mode==="lost") l.habitat.hand=null;
      }
      if(mode==="restart") {
        assert(l.pendingLine.opened && l.habitat.at==="desk");
        await restart(at+5);
      }
      if(mode==="return") l.departed=0;
      if(mode==="revoked") l.channel=null;
      await dispatch(l,now=at+(mode==="delayed"?31:9));
      assert(!l.pendingLine && posts.length===1 && l.course.last.result==="cancelled",mode);
      if(mode==="stale") assert.equal(l.habitat.at,"sofaWindow");
      l.channel=sink;
    }
    await decide(now+1800,{action:"sleep",seconds:29900});
    const snapshot=()=>[l.next,calls,l.lineAttempt,l.habitat,l.dwelling.current];
    const before=structuredClone(snapshot());
    await restart(now+4);
    await l.tick(++now,1);
    assert.deepEqual(snapshot(),before);
    const rows=[];
    for(;;) {
      const packet=page(l.home,now,rows.at(-1)?.id??0);
      rows.push(...packet.rows);
      if(!packet.more) break;
    }
    assert.equal(rows.length,calls);
    assert.doesNotMatch(JSON.stringify(rows),/最近顺利|钢琴课|outsideLine/);
    const one=t+10*86400;
    l.advance_world(now=one,0);
    l.departed=0;
    assert(!idea(l,one));
    const attemptPlan={action:"rest",seconds:600,reach:{choose:"try"},via:"phone",outsideLine:"最近顺利吗？"};
    sink.anytime=true;
    await decide(one,attemptPlan);
    for(const dt of [1,2,3,4]) await dispatch(l,now=one+dt);
    assert(posts.length===2 && l.course.last.result==="sent" && posts[1].choice.via==="phone");
    assert(!l.pendingLine && l.lineAttempt===one+3);
    const receipt=page(l.home,one+15).rows[0];
    assert.equal(receipt.trigger,"timer");
    assert.equal(receipt.course.delivery,"sent");
    assert(!JSON.stringify(receipt).includes("最近顺利"));
    return {proof:posts[0],start,rows};
  } finally { await l.close(); }
}
