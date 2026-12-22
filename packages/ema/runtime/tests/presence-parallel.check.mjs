import test from "node:test";
import assert from "node:assert/strict";
import { T, CLIENT, attention, withRoom } from "./presence-fixture.mjs";
import { read } from "../life/io.mjs";

// Release the fake model only after the real owner has pumped time. No
// second scheduler, model, browser or live room is involved in the wait.
async function duringCall(l) {
  const gate = Promise.withResolvers(), start = performance.now();
  const clock = () => T+(performance.now()-start)/1000;
  const timer = setTimeout(() => gate.reject(Error("owner did not advance")),5000);
  l.clock = clock;
  l.pump_calls = true;
  const advance = l.advance_world.bind(l);
  l.advance_world = (now,elapsed) => {
    const result = advance(now,elapsed);
    if (l.pumped >= .38) gate.resolve();
    return result;
  };
  l.brain = async q => {
    assert.deepEqual(q.allowed,["attention"]);
    await gate.promise;
    return attention("listen",{hold:6});
  };
  try {
    const reply = await l.signal({op:"call",client:CLIENT,revision:l.habitat.revision,cue:"near"},T,clock);
    return {reply,elapsed:clock()-T};
  } finally {
    clearTimeout(timer);
    l.advance_world = advance;
  }
}

test("Reader advances during a slow call, then the owner's next tick deducts that exact time once", () =>
  withRoom(async r => {
    const {l} = r;
    const wake = l.next = T+900;
    l.last_call = T;
    l.emit(T);
    const before = l.r.clock;
    const {reply,elapsed} = await duringCall(l);
    assert.ok(reply.ok && reply.focus === "listen");
    assert.ok(l.pumped >= .38 && l.r.clock-before >= .38 && read(l.out).clock > before);
    await l.tick(T+elapsed,elapsed);
    assert.equal(l.pumped,0);
    assert.ok(Math.abs(l.r.clock-before-elapsed) < .08);
    assert.equal(l.energy.meter(T).calls,1);
    assert.equal(l.next,wake);
    assert.ok(!l.contact.freeze && r.rows()[0].status === "ok");
  },{reading:true}));

test("World completion wins over a late gaze and both decisions remain accounted", () =>
  withRoom(async r => {
    const {l} = r;
    l.brain = () => attention("stay",{action:"cook",seconds:180});
    await l.decide(T,() => T);
    assert.equal(l.dwelling.current.id,"cook");
    l.dwelling.current.end = T+.27;
    const {reply} = await duringCall(l);
    assert.deepEqual(reply,{ok:false,reason:"expired"});
    assert.equal(l.dwelling.last.status,"completed");
    assert.ok(!l.dwelling.current && !l.contact.effect);
    assert.equal(l.energy.meter(T).calls,2);
  }));

test("Only three coarse observations survive for 18 seconds; no extra wake, transcript or persistence", () =>
  withRoom(async r => {
    const {l} = r;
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
    for (const value of [r.rows(),read(l.store),read(l.out)])
      assert.doesNotMatch(JSON.stringify(value),/recentNearby|private/);
    const old = l.question(T+22);
    assert.equal(old.contact,"beside");
    assert.ok(!old.recentNearby);
    await move(23,"near","away","free");
    assert.ok((await r.send(23,"gone")).ok && !l.contact.changes.length);
    assert.ok(!l.question(T+23).recentNearby);
  },{reading:true}));

test("End of page is a valid standalone wake, not a fallback for malformed intervals", () =>
  withRoom(async r => {
    for (const plan of [{action:"rest"},{action:"next",untilEnd:false},{action:"next",untilEnd:true,seconds:0},
        {action:"read",untilEnd:1},{action:"read",untilEnd:true,seconds:null}])
      await assert.rejects(r.l.run_plan(plan,T));
    await r.l.run_plan({action:"next",untilEnd:true},T);
    assert.ok(r.l.until && r.l.next >= T+60);
  },{reading:true}));
