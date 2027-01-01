import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";
const { lingering }=await import("../resident/reading-awareness.mjs");
const reflection=await import("../resident/reflection.mjs");
const { habitat }=await import("../runtime/reading.mjs");

test("restored residents resolve the same spine against their own edition, not the last shelf loaded",async t=>{
  const now=1797696200;
  const residents=[];
  t.after(()=>Promise.all(residents.map(l=>l.close())));
  async function resident(key,title) {
    const library={key,catalog:[{id:0,version:key,title,paper:[["纸页"],["续页","短句"]]}],retired:["旧"+title]};
    const l=await fixture({library,now});
    residents.push(l);
    // The real installation verifier accepts only the published edition.
    // Inject a synthetic, already-bound shelf at the restore boundary.
    l.library=library;
    Object.assign(l.habitat,{at:"night",catalog:key});
    l.habitat.bins.table=[];
    l.restore({next:now,sight:{night:{night:[0]},recognized:[0,8]},
      lingering:{w1:{kind:"wish",text:"下次再读一页",book:0,version:key,born:now},
        p2:{kind:"pause",paused:"reading",book:0,version:key,born:now,
          edition:habitat.printed(0,library.catalog).edition,page:2,row:2}},
      retrospect:{events:[{id:1,at:now,source:"hd0",action:"read",status:"applied",book:0},
        {id:2,at:now,source:"hd0",action:"put",status:"applied",retiredBook:0}]}},now);
    l.memory.restore(now);
    return l;
  }
  const a=await resident(777,"甲"), b=await resident(888,"乙");
  for (const [l,key,title] of [[a,777,"甲"],[b,888,"乙"]]) {
    const q=l.question(now);
    reflection.offer(l,q,now);
    assert.deepEqual(l.sight.recognized,[0]);
    assert.equal(q.habitat.changes[0].title,title);
    assert.equal(q.onMind.w1.title,title);
    assert.deepEqual(q.review.events.map(e=>e.title),[title,"旧"+title]);
    l.journal.begin(l,now,null,q);
    assert.equal(l.journal.data.sense.catalog,key);
    l.journal.finish(l,now,"ok");
    l.habitat.at="shelf";
    assert.deepEqual(lingering.scene(l).close,[0]);
    assert.deepEqual(lingering.question(l,now).p2,{paused:"reading",book:0,title,page:2,row:2});
    assert.equal(lingering.before(l,{text:"再看最后一页",book:0},now).concern.version,key);
  }
  assert.equal(habitat.CATALOG[0].title,"测试册0");
});
