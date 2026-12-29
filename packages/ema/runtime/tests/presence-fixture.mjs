// Disposable homes with real journals, meters, reading and world state. Only
// clocks, books, visitor packets and model decisions are supplied by the test.
import assert from "node:assert/strict";
import { fixture,fixtureHome } from "./fixture.mjs";
import { digest } from "../io.mjs";
const { page } = await import("../actor/memory.mjs");

export const T = 1797696200;
export const CLIENT = "a".repeat(36);
// Public visit timing in seconds, independent of the implementation under test.
export const COOLDOWN = 45, LEASE = 25;
export const usage = {cache_read:3,cache_write:40,output:4};
const nearby=ambient=>({cue:"near",visitor:{seat:"away",activity:"free"},...(ambient!==null && {ambient})});

// No presentation on the wire, and knowing the journal id grants no receipt.
export async function assertNoEffect(reply,{l,now,client}) {
  for (const key of ["id","focus","remaining","remark","touch","skill"])
    assert.ok(!(key in reply),key);
  const [{id}]=page(l.home,now).rows;
  for (const op of ["shown","spoken"])
    assert.deepEqual(await l.signal({op,client,id,revision:l.habitat.revision},now),{ok:false,reason:"stale"},op);
  const [row]=page(l.home,now).rows;
  assert.ok(row.id===id && !row.shown && !row.displayed);
}

export async function attention(view,focus="stay",{action,object,touch,publicLine="",os}={}) {
  const id=touch||focus;
  const result = id!=="stay" ? await view.room(id,{object:"visitor"},()=>{}) :
    action ? await view.room(action,object ? {object} : {},()=>{}) : undefined;
  if (result?.reason==="unavailable") return {usage,error:"action"};
  return {usage,speech:publicLine,note:os};
}

export async function withRoom(run,{reading = false,start = T,bound = false} = {}) {
  const home=fixtureHome();
  const binding=bound ? {persona:"fixture",space:"studio:chat",source:digest(home)} : undefined;
  const open=now=>fixture({home,now,clock:()=>r.now,observe:r.observe,binding,active:bound?()=>true:undefined});
  let witness;
  const r = {
    client:CLIENT, calls:[], now:start,
    observe(view) {
      r.calls.push(structuredClone(r.l.turn.q));
      return attention(view,"stay",{action:r.action,object:r.object});
    },
    async send(n,op,fields = {}) {
      r.now = start+n;
      const reply=await r.l.signal({op,client:r.client,revision:r.l.habitat.revision,...fields},r.now,() => r.now);
      if (reply.ok && (op==="near" || op==="gone")) witness=reply.witness;
      return reply;
    },
    near(n,ambient = true,fields = {}) {
      return r.send(n,"near",{...nearby(ambient),...fields});
    },
    async serve(n,skill,ambient = true) {
      const scene=ambient!==null && {...nearby(ambient),...(witness && {witness})};
      const reply = await r.send(n,"serve",{serial:r.l.dwelling.rev,skill,...scene});
      assert.equal(reply.ok,true,skill+": "+reply.reason);
    },
    async tea(idle = true) {
      assert.ok((await r.near(0,idle)).ok);
      await r.serve(1,"brew",idle);
      await r.serve(2,"drink",idle);
      await r.serve(3,"drink",idle);
    },
    tick(n) {
      r.now=start+n;
      return r.l.tick(r.now,0,()=>r.now);
    },
    async turn(n) {
      const before=r.calls.length;
      await r.tick(n);
      assert.equal(r.calls.length,before+1,"one opportunity, without another near packet");
      assert.equal(r.l.turn,null);
    },
    async reopen(n) {
      await r.l.close();
      witness=undefined;
      r.now = start+n;
      r.l = await open(r.now);
    },
    batch(n = 4000) { return page(r.l.home,start+n); },
    rows(n) { return r.batch(n).rows; },
  };
  r.l = await open(reading ? start-183 : start);
  try {
    if (reading) {
      for (const [n,plan] of [[-122,{action:"move",to:"shelf"}],[-61,{action:"take",index:0}],
          [0,{action:"read",to:"sofaWindow"}]]) {
        r.now = start+n;
        await r.l.perform({seconds:180,revision:r.l.habitat.revision,...plan},r.now);
        r.l.persist();
        r.l.emit(r.now);
      }
    } else {
      r.l.next = start+1800;
      r.l.persist();
    }
    return await run(r);
  } finally { await r.l.close(); }
}

export async function sample() {
  return withRoom(async r => {
    await r.tea();
    await r.turn(6);
    return r.batch(20);
  });
}

export async function gift() {
  return withRoom(async r => {
    assert.ok((await r.send(0,"seated",{seat:"sofaInner",kind:"tea"})).ok);
    await r.reopen(1);
    await r.near(2);
    await r.serve(3,"drink");
    await r.near(4);
    assert.equal(r.calls.length,0);
    await r.turn(6);
    assert.deepEqual(r.calls[0].nearbyChanges[0].via,["delivery"]);
    assert.equal(r.l.next,T+1800);
    assert.equal(r.l.dwelling.current,null);
    await r.reopen(9);
    await r.near(220);
    await r.serve(221,"drink");
    await r.tick(225);
    assert.equal(r.calls.length,1);
    return r.batch(226);
  });
}
