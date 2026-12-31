import test from "node:test";
import assert from "node:assert/strict";
import { copies } from "@prism-shadow/ema-action/private-quote.js";
import {withRoom} from "./presence-fixture.mjs";
const {page}=await import("../resident/journal.mjs");
const r=await import("../resident/reflection.mjs");

const feeling="这点遗憾倒让我舍不得走";

test("schema recovery, bounded samples, copy rejection, and only unambiguous completed effects create anchors",()=>withRoom(async x=>{
  const now=1_800_000_000, {journal}=x.l;
  const l={journal,habitat:{at:"desk",revision:9,hand:0},retrospect:r.clean({},now),
    r:{spanText:"这里只是本次可见的书页片段"}};
  assert.ok(!r.record(l,{action:"cook",status:"started",at:now,source:"home"}));
  assert.ok(r.record(l,{action:"cook",status:"completed",at:now-1,source:"home",turn:1}));
  assert.ok(r.record(l,{action:"brew",status:"completed",at:now,source:"home",turn:2}));
  for(const action of ["read","next","next","next","rest","next"])r.record(l,{action,status:"applied",at:now,source:"hd0"});
  assert.equal(l.retrospect.events.length,6);
  const q={onMind:{},lines:["纸上写着第一片叶子"]};
  r.offer(l,q,now);
  assert.equal(q.review.events.length,4);
  assert.deepEqual(q.review.events.map(e=>e.action),["cook","brew","rest","next"]);
  assert.equal(q.review.events.at(-1).book,0);
  assert.ok(q.review.events.at(-1).title);
  journal.begin(x.l,now);
  for(const note of ["纸上写着第一片叶子"," 叶子 ","只是本次可见的书页片段","https://fixture",{refs:[2],feeling}]){
    const trial={...l};
    r.remember(trial,{q},now,{note});
    assert.deepEqual(trial.retrospect.memories,[]);
  }
  const expired={...l};
  r.remember(expired,{q},now+r.DAY-1,{note:feeling});
  assert.deepEqual(expired.retrospect.memories,[]);
  assert.ok(copies("前𠮷甲乙丙丁戊己庚后","另𠮷甲乙丙丁戊己庚一"));
  assert.ok(!copies("前𠮷甲乙丙丁戊己后","另𠮷甲乙丙丁戊己一"));
  q.review.events=q.review.events.filter(e=>e.action==="brew");
  r.remember(l,{q},now,{note:feeling});
  journal.finish(x.l,now,"ok");
  const info=page(x.l.home,now).rows[0].review;
  assert.equal(l.retrospect.memories[0].anchor,"tea");
  assert.equal(l.retrospect.memories[0].cue,"brew");
  assert.deepEqual(info.events.map(e=>e.used),[true]);
  assert.ok(!JSON.stringify(info).includes(feeling));
  const memory=l.retrospect.memories[0];
  const restored=r.clean({seq:0,memories:[{...memory,body:"discard",private:true},
      {id:99,at:now+1,feeling},{id:100,at:now,feeling:"<unsafe>"}],
    events:[{id:99,at:now,action:"brew",status:"applied",source:"life"}]},now);
  assert.equal(restored.seq,memory.id);
  assert.deepEqual(restored.events,[]);
  assert.equal(restored.memories.length,1);
  assert.ok(!Object.hasOwn(restored.memories[0],"body"));
  assert.deepEqual(r.clean(restored,now+3*r.DAY).memories,[]);
}));
