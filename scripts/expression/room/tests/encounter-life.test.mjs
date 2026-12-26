import test from "node:test";
import assert from "node:assert/strict";
import { adapter } from "../../../../packages/ema/runtime/tests/presence-adapter.mjs";
import { T, withRoom } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { HOLD } from "../../../../packages/ema/runtime/actor/energy.mjs";
const { idea } = await import("../../../../packages/ema/runtime/actor/course.mjs");

const topic = "雾中的芦苇", line = "来看看窗边吧。";
const cases = ["quiet","wait","drop","silent","voice","seat","interrupted","revoked",
  "sleep","occupied","busy","arrival-budget","pulse-budget","cooldown"];

for (const scenario of cases) test("An arrival permits but never supplies an intention: "+scenario, async () => {
  await withRoom(async r => {
    const {l} = r;
    const calls = [];
    let plan = {action:scenario === "sleep" ? "sleep" : "rest", seconds:1500};
    l.brain = adapter((q,wire,args) => {
      calls.push(q);
      assert.ok(wire.allowed.includes(plan.action));
      assert.ok(!wire.associationBook && !wire.courseFrame);
      assert.match(args.messages[0].content_items[0].text,/HD0 此刻可选/);
      if (wire.event === "arrival") assert.ok(!wire.review);
      if (wire.socialWindow) {
        assert.ok(wire.life?.thought && wire.window && !wire.touches);
        assert.deepEqual(wire.nearbySkills,["sofa"]);
        assert.doesNotMatch(args.messages[0].content_items[0].text,/courseFrame|outsideLine/);
      }
      return plan;
    });
    const near = (n,enabled = true,seat = true) => r.near(n,enabled,{
      visitor:{seat:"sofa",activity:"sit"}, touch:"all", ...(seat && {localV2:1}),
    });
    const visit = n => r.send(n,"visit",{cue:"arrival"});
    const snapshot = () => structuredClone([l.next,l.since,l.activity,l.last_call,l.last_attention,
      l.habitat,l.dwelling.current,l.r.cursor.a]);
    const quiet = reply => {
      assert.ok(reply.ok);
      for (const key of ["skill","touch","remark"]) assert.ok(!(key in reply));
    };
    await l.decide(T,() => T);
    assert.equal(l.errors,0);
    assert.equal(l.next,T+1500);
    assert.equal(idea(l,T),null);
    const before = snapshot();
    calls.length = 0;
    try {
      if (scenario === "arrival-budget") l.energy.cap = HOLD;
      if (scenario === "occupied") quiet(await near(6,false));
      const busy = ["occupied","sleep"].includes(scenario);
      plan = {action:"attention",focus:busy ? "listen" : "stay", ...(busy && {publicLine:line}),
        ...(scenario !== "quiet" && {reach:{kind:"share",theme:topic}})};
      const arrival = await visit(8);
      if (busy || scenario === "arrival-budget") {
        assert.deepEqual(arrival,{ok:false,reason:busy ? "busy" : "budget"});
        assert.equal(calls.length,0);
        assert.equal(idea(l,T+8),null);
        if (!busy) return;
        if (scenario === "sleep") assert.equal(l.dwelling.current.id,"sleep");
        else assert.ok(l.contact.occupied && l.contact.cue === "near");
        for (const n of [10,17,24]) quiet(await near(n,scenario !== "occupied"));
        assert.ok(!calls.length && !l.turn);
        return;
      }
      quiet(arrival);
      assert.equal(calls.length,1);
      const q = calls[0];
      assert.equal(q.event,"arrival");
      assert.equal(q.contact,"arrival");
      assert.deepEqual(q.allowed,["attention"]);
      for (const k of ["visitor","touches","nearbySkills","review"]) assert.ok(!(k in q));
      assert.equal((await visit(9)).reason,"cooldown");
      assert.equal(q.courseFrame.company,"present");
      const id = idea(l,T+9);
      if (scenario === "quiet") assert.equal(id,null);
      else {
        assert.equal(id,1);
        assert.equal(l.course.social.source,q.courseFrame.turn);
        assert.equal(l.course.social.born,T+8);
      }
      if (scenario === "pulse-budget") l.energy.cap = HOLD;
      if (scenario === "cooldown") l.pulseSlots = [T+8];
      plan = {action:"attention",focus:"stay"};
      if (["drop","wait"].includes(scenario)) plan.reach = {id,choose:scenario};
      else if (scenario !== "silent") {
        plan.reach = {id,choose:"try"};
        if (scenario === "voice") plan.publicLine = line;
        else Object.assign(plan,{focus:"glance",skill:"sofa"});
      }
      // Seeing the visitor is not a request for an inference. The actor
      // wakes on the deadline even without a third packet from the viewer.
      for (const n of [10,17]) {
        quiet(await near(n,scenario !== "busy"));
        await r.tick(n);
        assert.equal(calls.length,1);
      }
      if (["interrupted","revoked"].includes(scenario)) {
        const decide=l.brain;
        l.brain=async q=>{
          const result=await decide(q);
          quiet(await near(24,scenario!=="interrupted",scenario!=="revoked"));
          return result;
        };
      }
      await r.tick(23);
      if (["quiet","busy","pulse-budget","cooldown"].includes(scenario)) {
        assert.equal(l.turn,null);
        assert.equal(calls.length,1);
        if (scenario === "pulse-budget") assert.equal(r.rows(25)[0].status,"budget");
        if (scenario === "cooldown") assert.equal(l.attention.next(l,T+23).at,l.next);
        return;
      }
      assert.equal(calls.length,2);
      const frame = calls.at(-1);
      assert.ok(frame.event === "presence" && frame.socialWindow && frame.contact === "near");
      assert.equal(frame.courseFrame.company,"near");
      assert.equal(frame.courseFrame.prior.social.id,id);
      assert.deepEqual(frame.allowed,["attention"]);
      assert.deepEqual(frame.nearbySkills,["sofa"]);
      assert.ok(!frame.touches);
      const reply = await near(25,scenario !== "interrupted",scenario !== "revoked");
      assert.equal(l.turn,null);
      if (scenario === "voice" || scenario === "seat") {
        assert.equal(reply.remark,scenario === "voice" ? line : undefined);
        assert.equal(reply.skill,scenario === "seat" ? "sofa" : undefined);
        assert.ok(!reply.touch);
        assert.equal(l.course.last.result,"attempt");
      } else {
        quiet(reply);
        assert.ok(!("last" in l.course));
      }
      assert.equal(idea(l,T+25),["voice","seat","drop"].includes(scenario) ? null : id);
      for (let n=32; n<609; n+=7) {
        quiet(await near(n));
        assert.equal(l.attention.next(l,T+n).at,l.next);
        assert.equal(l.turn,null);
      }
      assert.equal(calls.length,2);
      const rows = r.rows(610);
      assert.ok(!JSON.stringify(rows).includes(topic));
      const expected = {wait:"wait",drop:"dropped",silent:"offered"}[scenario];
      if (expected) assert.equal(rows[0].course.change,expected);
    } finally {
      assert.deepEqual(snapshot(),before);
      assert.ok(!l.errors && !l.channel && !l.pendingLine);
    }
  });
});
