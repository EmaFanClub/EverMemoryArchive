import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { proximity } from "../client/contact.mjs";
import { V, rot } from "../rig/math.mjs";
import { attend } from "../rig/attention.mjs";
import { setWorldObjects } from "../scene/entry.mjs";
import { adjacent } from "./page-fixture.mjs";
import { tick, until } from "./room-fixture.mjs";

test("she can finish standing up when moving changes the menu and the visitor mutes speech", async t => {
  const speech = Promise.withResolvers();
  let pending;
  const p = adjacent(t, { remark(line) { pending = line; return speech.promise; } });
  const { s } = p;
  setWorldObjects(s, true);
  p.view.frame();
  const { chat, actions } = p.latest;
  assert.equal(proximity(s), "beside");
  assert.equal(p.latest.at, "seat");
  assert.equal(p.latest.seat, "sofaInner");
  p.receive({ type: "offer", id: "1", kind: "say", chat, text: "在这儿。" });
  assert(actions.stand);
  p.receive({ type: "offer", id: "2", kind: "stand", permit: actions.stand });
  const resident = () => s.places.roles[1];
  until(s, () => resident().phase === "out", 20, p.paint);
  assert(!p.latest.actions?.stand);
  p.toggle("允许主动搭话");
  assert(pending.signal.aborted && !pending.current());
  speech.resolve(true);
  await flush();
  const results = () => p.wire.filter(frame => frame.type === "result").map(x => [x.id, x.shown]);
  assert.deepEqual(results(), [["1", false]]);
  until(s, () => !resident().seat && resident().phase === "idle", 20, p.paint);
  p.paint();
  await flush();
  assert.deepEqual(results(), [["1", false], ["2", true]]);
  assert.equal(s.places.roles[0].seat, "sofa");
  assert.notEqual(p.latest.at, "seat");
  assert.equal(s.house.local, false);
});

test("standing up entirely between visible frames is not a witnessed movement", async t => {
  const p = adjacent(t);
  setWorldObjects(p.s, true);
  p.view.frame();
  const permit = p.latest.actions.stand;
  assert(permit);
  p.receive({ type: "offer", id: "1", kind: "stand", permit });
  const resident = () => p.s.places.roles[1];
  until(p.s, () => !resident().seat && resident().phase === "idle");
  p.paint(); // The later idle pose cannot establish what happened between frames.
  await flush();
  assert.deepEqual(p.wire.filter(x => x.type === "result").map(x => x.shown), [false]);
});

test("disabling actions stops an approach without losing the still-welcome sentence", async t => {
  const speech = Promise.withResolvers();
  let line;
  const p = adjacent(t, { remark(value) { line = value; return speech.promise; } });
  const hug = { type: "offer", kind: "hug", id: "1", permit: p.latest.actions.hug };
  p.receive(hug);
  assert(p.s.house.affection && !p.s.house.affection.contact);
  p.receive({ type: "offer", id: "2", kind: "say", text: "那就坐一会儿。", chat: p.latest.chat });
  p.toggle("允许主动动作");
  assert(line.current() && !line.signal.aborted);
  speech.resolve(true);
  tick(p.s, 120);
  assert(!p.s.house.affection);
  p.toggle("允许主动动作");
  p.receive({ ...hug, id: "3" });
  await flush();
  assert(!p.s.house.affection);
  assert.deepEqual(p.wire.filter(x => x.type === "result").map(x => [x.id, x.shown]).sort(),
    [["1", false], ["2", true], ["3", false]]);
});

test('walls, behind, distant: no nearby sight; gaze tracks left and right with no snap or lingering offset',()=>{
  const s={a:{x:1,z:4.3,yaw:Math.PI},p:{x:1,z:4.7}};
  assert.equal(proximity(s),null);
  s.a={x:2.25,z:2,yaw:-Math.PI/2};s.p={x:3.25,z:2};
  assert.equal(proximity(s),null);
  s.p.x=1.9;assert.equal(proximity(s),'near');
  s.p.x=.48;assert.equal(proximity(s),null);
  s.house={revision:7,attention:{id:31,kind:'glance',start:0,duration:3}};
  for(const sign of [1,-1]){
    let prev=rot(.34),peak=0,ack=false;
    for(let f=0;f<200;f++){
      s.now=f/60;
      const g={q:rot(0),head:rot(.34),hip:V(0,.48,0)};
      if(attend(s,{hip:V(sign*.6,.48,0)},g))ack=true;
      assert(prev.angleTo(g.head)<.115);
      prev=g.head;peak=Math.max(peak,V(0,0,1).applyQuaternion(g.head).x*sign);
    }
    assert(peak>.74&&ack);assert(prev.angleTo(rot(.34))<.001);
  }
  s.now=.5;s.house.local=true;
  assert.equal(attend(s,{},{}),null);
});
