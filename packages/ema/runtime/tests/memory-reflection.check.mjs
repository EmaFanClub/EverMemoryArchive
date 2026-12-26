import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fixture} from "./fixture.mjs";

const {page,reflection:r,continuity}=await import("../actor/memory.mjs");
const {finish}=await import("../hd0/dwelling.mjs");
const {archive}=await import("../actor/review-store.mjs");
const {publicLine}=await import("../actor/contact.mjs");
const {loadLibrary}=await import("../hd0/reading.mjs");
const feeling="这点遗憾倒让我舍不得走",wish="哪天想在屋顶放一只风筝",later="还想给风筝画上两片云";

async function live(run){
  const x={now:1797696200,calls:0};
  const clock=()=>x.now;
  x.l=await fixture({now:x.now,clock});
  const home=x.l.home;
  x.reboot=async()=>{
    await x.l.close();
    x.l=await fixture({home,now:x.now,clock});
  };
  x.signal=(action,status="completed")=>x.l.signal({op:"outcome",action,status,at:x.now},x.now);
  x.step=async(make,{shown=true,action="rest"}={})=>{
    const l=x.l;
    x.now=Math.max(x.now+1,l.next);
    let sent;
    l.brain=q=>{
      sent=q;
      x.calls++;
      return {plan:{action,seconds:180,revision:q.habitat.revision,...make(q)},
        reviewShown:!!(shown&&q.review),usage:{cache_write:72,cache_read:12,output:25}};
    };
    await l.decide(x.now,clock);
    assert.equal(l.outcome,action);
    assert.equal(l.energy.meter(x.now).calls,x.calls);
    return {q:sent,row:page(home,x.now).rows[0]};
  };
  try {await run(x);}
  finally {await x.l.close();}
}

test("bounded receipts, adapter trimming, private feeling and wish survive restart until explicit release",()=>live(async x=>{
  const l=x.l,detail={phase:"prepare",cause:"withdrawn"};
  const req={op:"outcome",action:"hug",status:"cancelled",at:x.now,detail};
  const mark=()=>[l.next,structuredClone(l.habitat),l.energy.meter(x.now)];
  const before=mark();
  for(const bad of [{action:"cook"},{status:"started"},{action:"HUG"},{at:true},{at:x.now-121},
      {detail:{phase:"no"}},{detail:{...detail,comment:"untrusted"}},{at:x.now+1},{words:"test"},{client:"fake"},{action:["hug"]}]){
    assert.equal((await l.signal({...req,...bad},x.now)).ok,false);
  }
  assert.deepEqual(l.retrospect.events,[]);
  assert.ok((await l.signal(req,x.now)).ok);
  assert.equal((await l.signal(req,x.now)).reason,"stale");
  assert.deepEqual(mark(),before);
  assert.equal(l.question(x.now).review,undefined);
  await x.reboot();

  assert.deepEqual(archive(x.l.home,x.now).receipts,[{action:"hug",status:"cancelled",at:x.now,detail}]);
  const reflect=text=>q=>({review:{refs:[q.review.events.find(e=>e.action==="hug").id],feeling},
    wish:{text}});
  const trimmed=await x.step(reflect(wish),{shown:false});
  assert.equal(trimmed.q.review.events.length,1);
  assert.equal(trimmed.q.review.events[0].status,"cancelled");
  assert.ok(!Object.hasOwn(trimmed.q.review.events[0],"detail"));
  assert.ok(!trimmed.q.allowed.includes("fly_kite"));
  assert.ok(!trimmed.row.review);
  assert.deepEqual(x.l.retrospect.memories,[]);
  const {row}=await x.step(reflect(later));
  assert.ok(row.review.feeling&&row.review.wish&&row.review.events[0].used);
  assert.equal(row.review.events[0].status,"cancelled");
  assert.ok(!x.l.retrospect.memories[0].anchor);
  await x.reboot();
  assert.equal(x.l.next,x.now+180);
  assert.equal(x.l.retrospect.memories[0].at,x.now);
  const projected=()=>JSON.stringify(continuity.snapshot(x.l,x.now*1000,[]));
  assert.ok(projected().includes(feeling));
  const released=await x.step(q=>{
    const ref=Object.keys(q.onMind).find(k=>q.onMind[k].wish===later);
    return {review:{previous:{id:q.review.previous.id,effect:"release"}},wish:{ref,drop:true}};
  });
  assert.equal(released.q.review.previous.feeling,feeling);
  assert.equal(publicLine({...released.q,contact:"near"},{focus:"stay",publicLine:feeling}),null);
  assert.equal(released.row.review.prior,row.id);
  assert.equal(released.row.review.effect,"release");
  assert.ok(released.row.review.wishes.includes(row.id));
  assert.ok(!projected().includes(feeling));
  await x.reboot();
  assert.deepEqual(x.l.retrospect.memories,[]);
  assert.equal(x.l.activity,"resting");
  assert.equal(x.l.habitat.hand,null);
  const q=x.l.question(x.now);
  assert.ok(!q.review&&!q.retrospect);
  for(const text of [feeling,wish,later]){
    assert.ok(!JSON.stringify(page(x.l.home,x.now)).includes(text));
    assert.ok(!readFileSync(x.l.out,"utf8").includes(text));
    assert.ok(!readFileSync(x.l.journal.file).includes(Buffer.from(text)));
  }
  for(const review of [{refs:[true],feeling},{refs:[99999],feeling},{refs:["a"],feeling},null,
      {refs:[],feeling:"<prompt>"},{refs:[{}],feeling:"http://test"}]){
    assert.ok((await x.signal("nod")).ok);
    const attempt=await x.step(()=>({review}));
    assert.equal(attempt.row.review.feeling,false);
    assert.deepEqual(x.l.retrospect.memories,[]);
  }
}));

test("a household plan is not an experience; finish/cancel is recorded exactly once across reboot",()=>live(async x=>{
  await x.step(()=>({}),{action:"cook"});
  assert.deepEqual(x.l.retrospect.events,[]);
  x.now+=3;
  await x.reboot();
  assert.ok(finish(x.l.body,x.now,true));
  x.l.receive(x.l.body.frame(x.now),x.now);
  assert.equal(x.l.retrospect.events.at(-1).status,"cancelled");
  // Trimming leaves the cancellation available alongside a later completion.
  await x.step(()=>({}),{action:"cook",shown:false});
  x.now=x.l.dwelling.current.end;
  assert.ok(x.l.advance_world(x.now,0));
  assert.ok(!x.l.advance_world(x.now,0));
  await x.reboot();
  const events=x.l.retrospect.events;
  assert.deepEqual(events.map(e=>e.status),["cancelled","completed"]);
  assert.deepEqual(events.map(e=>e.turn),[1,2]);
  assert.deepEqual(r.clean(x.l.retrospect,x.now+r.DAY).events,[]);
  assert.deepEqual(page(x.l.home,x.now).rows.map(e=>e.execution.stage),["completed","cancelled"]);
}));

test("one subsequent association requires the original cue; a different action cannot revive it",()=>live(async x=>{
  const turns=[];
  for(const action of ["hug",null,"nod","hug","hug"]){
    x.now+=1900;
    if(action)assert.ok((await x.signal(action)).ok);
    const i=turns.length;
    const turn=await x.step(q=>{
      if(i===0)return {review:{refs:[q.review.events[0].id],feeling}};
      if(i===3)return {review:{previous:{id:q.review.previous.id,effect:"echo"}}};
      return {};
    });
    turns.push(turn);
    await x.reboot();
  }
  assert.equal(turns[0].q.review.events[0].action,"hug");
  assert.equal(turns[1].row.review.effect,"offered");
  assert.equal(turns[2].q.review.previous,undefined);
  assert.equal(turns[3].q.review.previous.feeling,feeling);
  assert.equal(turns[3].row.review.prior,turns[0].row.id);
  assert.equal(turns[3].row.review.effect,"echo");
  assert.equal(turns[4].q.review.previous,undefined);
  assert.equal(x.calls,5);
}));

test("schema recovery, bounded samples, copy rejection, and only cited completed effects create anchors",()=>{
  loadLibrary();
  const now=1_800_000_000;
  const l={habitat:{at:"desk",revision:9,hand:0},retrospect:r.clean({},now),
    r:{span:()=>"这里只是本次可见的书页片段"},lingering:{},persist(){}};
  assert.ok(!r.record(l,"cook","started",now,"home"));
  assert.ok(r.record(l,"cook","completed",now-1,"home",1));
  assert.ok(r.record(l,"brew","completed",now,"home",2));
  for(const action of ["read","next","next","next","rest","next"])r.record(l,action,"applied",now,"life");
  assert.equal(l.retrospect.events.length,6);
  const q={onMind:{},lines:["纸上写着第一片叶子"]};
  r.offer(l,q,now);
  assert.equal(q.review.events.length,4);
  assert.deepEqual(q.review.events.map(e=>e.action),["cook","brew","rest","next"]);
  assert.equal(q.review.events.at(-1).book,0);
  assert.ok(q.review.events.at(-1).title);
  const accept=(refs,text,publicLine)=>r.accept(l,q,{reviewShown:true,
    plan:{review:{refs,feeling:text},publicLine}},3);
  for(const p of [accept([2,2],feeling),accept([true],feeling),accept([2],"纸上写着第一片叶子"),
    accept([2],"只是本次可见的书页片段"),accept([2],feeling,feeling),accept([2],"https://fixture")]){
    assert.equal(p.text,null);
  }
  assert.ok(r.copies("前𠮷甲乙丙丁戊己庚后","另𠮷甲乙丙丁戊己庚一"));
  assert.ok(!r.copies("前𠮷甲乙丙丁戊己后","另𠮷甲乙丙丁戊己一"));
  const info=r.commit(l,accept([2],feeling),null,now,q);
  assert.equal(l.retrospect.memories[0].anchor,"tea");
  assert.equal(l.retrospect.memories[0].cue,"brew");
  assert.deepEqual(info.events.map(e=>e.used),[false,true,false,false]);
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
});
