import test from "node:test";
import assert from "node:assert/strict";
import { T, withRoom, usage } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";

for (const kind of ["quiet","glance","voice","unoffered","old-format","expired"]) {
  test("an arrival is an observation, not a request or an activity: "+kind,()=>withRoom(async r=>{
    const {l}=r, before=[l.habitat.revision,l.since,l.next,l.activity];
    let view;
    l.respond=async q=>{
      view=q;
      if(kind==="unoffered") assert.equal((await q.act("room.hug")).stage,"rejected");
      if(kind==="glance"||kind==="expired") assert.equal((await q.act("room.glance")).stage,"queued");
      r.now+=kind==="expired"?30:1;
      if(kind==="voice") {
        await q.act("room.listen");
        return {usage,note:"有点惦记那盏灯。",speech:"刚好想见你。"};
      }
      return {usage,speech:kind==="old-format"?'<Action intent="room.glance">你来啦。</Action>':""};
    };
    const out=await r.send(0,"visit",{cue:"arrival"});
    assert.equal(view.event,"arrival");
    assert.deepEqual(view.offers.map(o=>o.id),["room.glance","room.listen"]);
    assert.ok(!view.facts.visitor && !view.facts.review && !view.recipient);
    assert.deepEqual([l.habitat.revision,l.since,l.next,l.activity],before);
    assert.equal(out.remark,kind==="voice"?"刚好想见你。":undefined);
    if (kind==="glance") assert.equal(out.focus,"glance");
    assert.ok(!out.skill && !out.touch);
    assert.equal(l.energy.meter(T).calls,1);
    assert.ok(!JSON.stringify(r.rows()).includes("有点惦记"));
    assert.equal(out.ok,kind!=="expired");
    if(kind==="expired"){
      assert.equal(out.reason,"expired");
      assert.ok(!l.contact.effect);
    }
  }));
}
