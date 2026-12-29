import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {watch} from "./fixture.mjs";
import {openStudio} from "./studio-peer.mjs";
import {digest} from "../io.mjs";
import {copies} from "../../src/cognition/private-quote.ts";
import {T,usage,withRoom} from "./presence-fixture.mjs";

const {page,reflection:r}=await import("../actor/memory.mjs");
const {archive}=await import("../actor/review-store.mjs");
const {publicLine}=await import("../actor/contact.mjs");
const feeling="这点遗憾倒让我舍不得走",wish="哪天想在屋顶放一只风筝",later="还想给风筝画上两片云";

const completed=(studio,action,turn)=>studio.onEvent({
  type:"record",ticket:digest(action+":"+turn),action,status:"completed",
});
async function step(x,note,action="rest"){
  const {l}=x;
  x.now=Math.max(x.now+1,l.next);
  l.respond=async view=>{
    x.calls.push(view.facts);
    await view.room(action,{},()=>{});
    return {note,usage};
  };
  await l.decide(x.now);
  assert.equal(l.outcome,action);
  assert.equal(l.energy.meter(x.now).calls,x.calls.length);
  return {q:x.calls.at(-1),row:x.rows(x.now-T)[0]};
}

test("bounded receipts and a private impression survive restart without replaying the action",()=>withRoom(async x=>{
  const l=x.l,detail={phase:"prepare",cause:"withdrawn"};
  const studio=await openStudio(l);
  const missing={type:"record",action:"hug",status:"cancelled",detail};
  const req={...missing,ticket:digest("hug")};
  const mark=()=>[l.next,structuredClone(l.habitat),l.energy.meter(x.now)];
  const before=mark();
  await studio.onEvent(missing);
  for(const bad of [{action:"cook"},{status:"started"},{action:"HUG"},{at:true},{at:x.now-121},{at:x.now},
      {ticket:"A".repeat(64)},{ticket:undefined},
      {detail:{phase:"no"}},{detail:{...detail,comment:"untrusted"}},{at:x.now+1},{words:"test"},{client:"fake"},{action:["hug"]}]){
    await studio.onEvent({...req,...bad});
  }
  assert.deepEqual(l.retrospect.events,[]);
  assert.equal(archive(l.home,x.now).receipts,undefined);
  await studio.onEvent(req);
  await studio.onEvent(req);
  assert.equal(l.retrospect.events.length,1);
  assert.deepEqual(mark(),before);
  assert.equal(l.question(x.now).review,undefined);
  await x.reopen(1);
  const restarted=await openStudio(x.l);
  await restarted.onEvent(req);
  assert.deepEqual(archive(x.l.home,x.now).receipts,[{action:"hug",status:"cancelled",at:T,detail}]);
  const {q,row}=await step(x,feeling);
  assert.equal(q.review.events.length,1);
  assert.equal(q.review.events[0].status,"cancelled");
  assert.ok(row.review.feeling && row.review.events[0].used);
  assert.ok(!x.l.retrospect.memories[0].anchor);
  await x.reopen(x.now-T);
  assert.equal(x.l.retrospect.memories[0].at,x.now);
  const frame=watch(x.l);
  const again=await step(x);
  assert.equal(again.q.review.previous.feeling,feeling);
  assert.equal(publicLine(again.q,feeling),null);
  assert.equal(again.row.review.prior,row.id);
  assert.equal(again.row.review.effect,"offered");
  assert.equal(x.l.activity,"resting");
  for(const text of [feeling,wish,later]){
    assert.ok(!JSON.stringify(page(x.l.home,x.now)).includes(text));
    assert.ok(!JSON.stringify(frame()).includes(text));
    assert.ok(!readFileSync(x.l.journal.file).includes(Buffer.from(text)));
  }
  const resumed=await openStudio(x.l);
  for(const os of ["<prompt>","http://test",feeling]){
    await completed(resumed,"nod",x.now);
    const attempt=await step(x,os);
    assert.equal(attempt.q.review.events.filter(e=>e.action==="nod").length,1);
    assert.equal(attempt.row.review.feeling,false);
    assert.equal(x.l.retrospect.memories.length,1);
  }
}));

test("a Room completion during a timer belongs to the next review, not the active one",()=>withRoom(async x=>{
  const {l}=x;
  const studio=await openStudio(l);
  await completed(studio,"nod",x.now);
  const receipt={type:"record",ticket:digest("read"),action:"read_with",status:"completed"};
  l.respond=async ({facts})=>{
    x.calls.push(facts);
    await studio.onEvent(receipt);
    await studio.onEvent(receipt);
    return {usage};
  };
  await l.decide(x.now);
  assert.equal(archive(l.home,x.now).receipts.filter(e=>e.action==="read_with").length,1);
  assert.deepEqual(x.calls[0].review.events.map(e=>e.action),["nod"]);
  assert.equal(l.next,x.now+600);
  const {q}=await step(x);
  assert.deepEqual(q.review.events,[{action:"read_with",status:"completed",ago:600}]);
  assert.equal((await step(x)).q.review,undefined);
  assert.equal(x.calls.length,3);
}));

test("a household plan is not an experience; finish/cancel is recorded exactly once across reboot",()=>withRoom(async x=>{
  await step(x,undefined,"cook");
  assert.deepEqual(x.l.retrospect.events,[]);
  const stop=x.now-T+3;
  await x.reopen(stop);
  const studio=await openStudio(x.l);
  assert.ok((await studio.activate({skill:"break_activity",
    serial:x.l.dwelling.rev,revision:x.l.habitat.revision})).ok);
  assert.equal(x.l.retrospect.events.at(-1).status,"cancelled");
  // The next observation saw the cancellation, not a completion.
  const retry=await step(x,undefined,"cook");
  assert.equal(retry.q.review.events[0].status,"cancelled");
  x.now=x.l.dwelling.current.end;
  assert.ok(x.l.advance_world(x.now,0));
  assert.ok(!x.l.advance_world(x.now,0));
  await x.reopen(x.now-T);
  const events=x.l.retrospect.events;
  assert.deepEqual(events.map(e=>[e.status,e.turn]),[["completed",2]]);
  assert.deepEqual(r.clean(x.l.retrospect,x.now+r.DAY).events,[]);
  assert.deepEqual(page(x.l.home,x.now).rows.map(e=>e.execution.stage),["completed","cancelled"]);
}));

test("one subsequent association requires the original cue; a different action cannot revive it",()=>withRoom(async x=>{
  const turns=[];
  for(const action of ["hug",null,"nod","hug","hug"]){
    x.now+=1900;
    if(action)await completed(await openStudio(x.l),action,x.now);
    turns.push(await step(x,turns.length===0?feeling:undefined));
    await x.reopen(x.now-T);
  }
  assert.equal(turns[0].q.review.events[0].action,"hug");
  assert.equal(turns[1].row.review.effect,"offered");
  assert.equal(turns[2].q.review.previous,undefined);
  assert.equal(turns[3].q.review.previous.feeling,feeling);
  assert.equal(turns[3].row.review.prior,turns[0].row.id);
  assert.equal(turns[3].row.review.effect,"offered");
  assert.equal(turns[4].q.review.previous,undefined);
  assert.equal(x.calls.length,5);
}));

test("schema recovery, bounded samples, copy rejection, and only unambiguous completed effects create anchors",()=>withRoom(async x=>{
  const now=1_800_000_000, {journal}=x.l;
  const l={journal,habitat:{at:"desk",revision:9,hand:0},retrospect:r.clean({},now),
    r:{span:()=>"这里只是本次可见的书页片段"}};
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
