import test from "node:test";
import assert from "node:assert/strict";
import { T, CLIENT, assertNoEffect, attention, withRoom } from "./presence-fixture.mjs";
import { watch } from "./fixture.mjs";

// Simulate one physical frame arriving from World during a foreground call.
async function duringCall(l) {
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  l.respond=async q=>{
    started.resolve(await q.room("inspect",{object:"visitor"},()=>{}));
    await release.promise;
    return attention(q,"listen");
  };
  const turn=l.signal({op:"call",client:CLIENT,revision:l.habitat.revision,cue:"near"},T,()=>T+.5);
  const visitor=await Promise.race([started.promise,turn]);
  try {
    assert.deepEqual(visitor.verbs,["glance","listen"]);
    l.advance_world(T+.5,.5);
  } finally { release.resolve(); }
  return {reply:await turn,elapsed:.5};
}

test("Reader advances during a slow call, then the owner's next tick deducts that exact time once", () =>
  withRoom(async r => {
    const {l} = r;
    const wake = l.next;
    const frame=watch(l),seq=frame().seq,before=l.r.clock;
    const {reply,elapsed} = await duringCall(l);
    assert.ok(reply.ok && reply.focus === "listen");
    assert.ok(l.r.clock-before >= .38);
    assert.ok(frame().seq>seq);
    assert.equal(frame().activity,"reading");
    await l.tick(T+elapsed,elapsed);
    assert.ok(Math.abs(l.r.clock-before-elapsed) < .08);
    assert.equal(l.energy.meter(T).calls,1);
    assert.equal(l.next,wake);
    assert.equal(r.rows()[0].status,"ok");
  },{reading:true}));

test("World completion wins over a late gaze and both decisions remain accounted", () =>
  withRoom(async r => {
    const {l} = r;
    l.respond = q => attention(q,"stay",{action:"cook"});
    await l.decide(T,() => T);
    assert.equal(l.dwelling.current.id,"cook");
    l.dwelling.current.end = T+.27;
    const {reply,elapsed} = await duringCall(l);
    assert.deepEqual(reply,{ok:false,reason:"expired"});
    assert.equal(l.dwelling.last.status,"completed");
    assert.ok(!l.dwelling.current);
    await assertNoEffect(reply,{l,now:T+elapsed,client:CLIENT});
    assert.equal(l.energy.meter(T).calls,2);
  }));

test("Only three coarse observations survive for 18 seconds; no extra wake, transcript or persistence", () =>
  withRoom(async r => {
    const {l} = r;
    const frame=watch(l);
    const move = async (n,cue,seat,activity) => {
      assert.ok((await r.send(n,"near",{cue,visitor:{seat,activity}})).ok);
    };
    await move(1,"near","away","free");
    await move(2,"beside","sofa","sit");
    await move(3,"beside","sofa","read");
    await move(4,"beside","sofa","read");
    assert.deepEqual(l.question(T+4).recentNearby,["beside","sit","read"]);
    assert.ok(!(await r.send(4,"near",{cue:"beside",visitor:{seat:"sofa",activity:"read",draft:"private"}})).ok);
    assert.equal(l.energy.meter(T).calls,0);
    l.persist();
    for (const value of [r.rows(),l.lease.read(),frame()])
      assert.doesNotMatch(JSON.stringify(value),/recentNearby|private/);
    const old = l.question(T+22);
    assert.equal(old.contact,"beside");
    assert.ok(!old.recentNearby);
    await move(23,"near","away","free");
    assert.ok((await r.send(23,"gone")).ok);
    assert.ok(!l.question(T+23).recentNearby);
    await move(23,"beside","sofa","sit");
    assert.deepEqual(l.question(T+23).recentNearby,["beside"]);
  },{reading:true}));

test("End of page is a valid standalone wake, not a fallback for malformed intervals", () =>
  withRoom(async r => {
    r.l.respond=async view=>{
      assert.equal((await view.room("next",{},()=>{})).stage,"started");
      return {usage:{cache_read:1,cache_write:1,output:1}};
    };
    await r.l.decide(T,()=>T);
    assert.ok(r.l.until && r.l.next >= T+60);
  },{reading:true}));
