import test from "node:test";
import assert from "node:assert/strict";
import { T, assertNoEffect, withRoom, usage } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";

for (const kind of ["quiet","glance","voice","unoffered","old-format","expired"]) {
  test("an arrival is an observation, not a request or an activity: "+kind,()=>withRoom(async r=>{
    const {l}=r, before=[l.habitat.revision,l.since,l.next,l.activity];
    let view, objects, visitor, action;
    l.respond=async q=>{
      view=q;
      objects=(await q.room(undefined,{},()=>{})).objects;
      const interact=verb=>q.room(verb,{object:"visitor"},()=>{});
      visitor=await interact("inspect");
      if(kind==="unoffered") action=await interact("hug");
      if(kind==="glance"||kind==="expired") action=await interact("glance");
      r.now+=kind==="expired"?30:1;
      if(kind==="voice") {
        action=await interact("listen");
        return {usage,note:"有点惦记那盏灯。",speech:"刚好想见你。"};
      }
      return {usage,speech:kind==="old-format"?'<Action intent="room.glance">你来啦。</Action>':""};
    };
    const out=await r.send(0,"visit",{cue:"arrival"});
    assert.equal(view.event,"arrival");
    assert.deepEqual(objects.filter(o=>o.id==="visitor"),[visitor]);
    assert.equal(visitor.id,"visitor");
    assert.equal(visitor.state,"arrival");
    assert.deepEqual(visitor.verbs,["glance","listen"]);
    if(kind==="unoffered") assert.equal(action.stage,"rejected");
    if(["glance","voice","expired"].includes(kind))
      assert.deepEqual(action,{id:kind==="voice"?"room.listen":"room.glance",stage:"queued"});
    assert.ok(!view.facts.visitor && !view.facts.review && !view.recipient);
    assert.deepEqual([l.habitat.revision,l.since,l.next,l.activity],before);
    assert.equal(out.remark,kind==="voice"?"刚好想见你。":undefined);
    if (out.ok) assert.equal(out.focus,kind==="glance"?"glance":kind==="voice"?"listen":"stay");
    assert.ok(!out.skill && !out.touch);
    assert.equal(l.energy.meter(T).calls,1);
    assert.ok(!JSON.stringify(r.rows()).includes("有点惦记"));
    assert.equal(out.ok,kind!=="expired");
    if(kind==="expired"){
      assert.equal(out.reason,"expired");
      await assertNoEffect(out,r);
    }
  }));
}
