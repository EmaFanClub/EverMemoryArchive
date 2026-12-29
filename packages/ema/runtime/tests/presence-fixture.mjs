// A disposable Actor and its actual World. Drive the production page directly;
// the clock, bookshelf, model choices and presentation outcome are test inputs.
import assert from "node:assert/strict";
import { fixture, fixtureHome } from "./fixture.mjs";
import { pageFor, visitorView } from "./presence-page.mjs";
import { digest } from "../io.mjs";
const { page } = await import("../actor/memory.mjs");

export { CLIENT, pageFor } from "./presence-page.mjs";
export const T = 1797696200;
export const usage = {cache_read:3,cache_write:40,output:4};

export async function withRoom(run, {reading=false,start=T,bound=false,memory}={}) {
  const home = fixtureHome();
  const binding = bound ? {persona:"fixture",space:"studio:chat",source:digest(home)} : undefined;
  const open = now => fixture({home,now,clock:()=>r.now,observe:r.observe,binding,memory,active:bound?()=>true:undefined});
  const r = {
    calls:[], now:start, view:visitorView(),
    async observe(view) {
      r.calls.push(structuredClone({event:view.event,...view.facts}));
      if (r.action) {
        const result=await view.room(r.action,r.object ? {object:r.object} : {},()=>{});
        if (result.reason==="unavailable") return {usage,error:"action"};
      }
      return {usage};
    },
    at(n) { return r.now=start+n; },
    connect(options) {
      Object.assign(r,pageFor(r.l,{view:r.view,...options}));
      return r.page;
    },
    use(n,skill) {
      r.at(n);
      return r.page.use({skill,serial:r.l.dwelling.rev,revision:r.l.habitat.revision});
    },
    seat(n,seat,kind) {
      r.at(n);
      return r.page.seat({id:digest([seat,kind,r.now].join(":")),revision:r.l.habitat.revision,seat,kind});
    },
    // Enter mid-draft so the next observation is about the room, not a greeting.
    async enterWhileTyping(during) {
      r.view.busy=true;
      r.page.enter();
      if (during) await during();
      r.view.busy=false;
      r.page.sample();
    },
    async tea() {
      r.connect();
      await r.enterWhileTyping(async()=>{
        for (const [n,skill] of [[1,"brew"],[2,"drink"],[3,"drink"]])
          assert.ok((await r.use(n,skill)).ok,skill);
      });
    },
    tick(n) { return r.l.step(r.at(n),()=>r.now); },
    async turn(n) {
      const before=r.calls.length;
      await r.tick(n);
      assert.equal(r.calls.length,before+1,"one model observation");
      assert.equal(r.l.turn,null);
    },
    async reopen(n) {
      await r.disconnect?.();
      await r.l.close();
      r.l = await open(r.at(n));
    },
    batch(n) { return page(home,n===undefined ? Math.max(r.now,r.l.emitted??0) : start+n); },
    rows(n) { return r.batch(n).rows; },
  };
  r.l = await open(reading ? start-183 : start);
  try {
    if (reading) {
      for (const [n,plan] of [[-122,{action:"move",to:"shelf"}],[-61,{action:"take",index:0}],
          [0,{action:"read",to:"sofaWindow"}]]) {
        await r.l.perform({seconds:180,revision:r.l.habitat.revision,...plan},r.at(n));
        r.l.persist();
        r.l.emit(r.now);
      }
    } else {
      r.l.next = start+1800;
      r.l.persist();
    }
    return await run(r);
  } finally {
    await r.disconnect?.();
    await r.l.close();
  }
}

// Inspector samples come from the same resident journals as normal tests.
export function sample() {
  return withRoom(async r => {
    await r.tea();
    await r.turn(6);
    return r.batch(20);
  });
}

export function gift() {
  return withRoom(async r => {
    r.connect();
    assert.ok((await r.seat(0,"sofaInner","tea")).ok);
    await r.reopen(1);
    r.connect();
    await r.enterWhileTyping(async()=>assert.ok((await r.use(3,"drink")).ok));
    await r.turn(6);
    assert.deepEqual(r.calls[0].nearbyChanges[0].via,["delivery"]);
    return r.batch(9);
  });
}
