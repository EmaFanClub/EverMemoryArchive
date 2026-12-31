import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as wait } from "node:timers/promises";
import * as ai from "../scene/entry.mjs";
import { chatState, visitStrip } from "../client/visit.mjs";
import { speechFlow, speechBeats } from "../client/beats.mjs";
import { conversation } from "../client/duplex.mjs";
import { room, tick as advanceFrames, send, reply } from "./room-fixture.mjs";

const fresh = () => room("sofaInner");
const tick = (s, seconds = 1) => advanceFrames(s, seconds * 30);
function seatedReader(at = "sofaInner") {
  const s = room(at);
  ai.perform(s,"mySofa");
  tick(s,22);
  ai.perform(s,"activity:task:0:read");
  tick(s,25);
  return s;
}
function ask(s, words, skill = "hug") {
  const ok = reply(s, send(s, words), skill);
  return skill==="read_with"?ai.confirmCompany(s,true):ok;
}
test("a staged lap is not evidence; explicit return takes the visitor's own book and page only", t => {
  globalThis.location = { hash:"#debug" }; t.after(()=>{delete globalThis.location;});
  const s = seatedReader();
  ai.perform(s,"activity:next:0");
  tick(s, 2);
  ai.perform(s, "sofa:pillow:1");
  tick(s, 14);
  assert(s.house.local);
  assert.equal(s.sofa.pillow.k, 1);
  const book = s.activities.actors[0].book;
  assert(book);
  assert.equal(chatState(s, false).restore, true);
  assert(!ai.offerTurn(s, "抱抱我"));
  const real = fresh(),
    task = real.activities.actors[1].task;
  assert(ai.carryReader(s, real));
  tick(real, 4);
  assert.equal(real.sofa.pillow, null);
  assert(!real.house.local && !real.house.pair && !real.house.affection);
  assert.equal(real.places.roles[1].slot, 1);
  const r = real.activities.actors[0].book;
  assert.equal(r.id, book.id);
  assert.equal(r.page, book.page);
  assert.notEqual(task, "nap");
  assert.equal(real.activities.actors[1].task, task);
  assert(ask(real, "鱼鱼，抱抱我"));
  tick(real, 3);
  assert(real.house.affection.side && real.house.affection.contact);
  ai.commitVisitor(real, "停");
  tick(real, 3);
  assert(!real.house.affection && real.activities.actors[0].book === r);
  const moved = fresh();
  moved.library.bins.table = moved.library.bins.table.filter((id) => id !== book.id);
  assert(!ai.carryReader(s, moved));
  assert(!moved.activities.actors[0].book);
});
for (const at of ["sofaInner", "sofaWindow", "desk"]) {
  test("shared reading accepts seated hug only after agreement from " + at, () => {
    const s = seatedReader(at);
    const b = s.activities.actors[0].book,
      slot = s.places.roles[0].slot;
    assert(ask(s, "一起看吗","read_with"));
    tick(s, 25);
    assert.equal(s.house.pair.phase, "joined");
    const joint = s.activities.shared;
    ask(s, "鱼鱼，抱抱我", "decline");
    assert(!s.house.affection);
    assert(ask(s, "鱼鱼，抱抱我"));
    tick(s, 3);
    assert(s.house.affection?.side && s.house.affection.contact);
    tick(s, 8);
    assert.equal(s.places.roles[0].slot, slot);
    assert(!s.house.affection && !s.house.local && !s.hug);
    assert.equal(s.activities.shared, joint);
    assert.equal(s.activities.actors[0].book, b);
    assert.equal(s.house.pair.phase, "joined");
  });
}
test("live chat strip: no silent downgrade in a rehearsal or a stale shell", () => {
  const s = fresh();
  assert.equal(chatState(s, true), null);
  assert.match(chatState(s, false).label, /只能聊天/);
  assert.match(chatState(s, true, true).label, /刷新/);
  const elems = [],
    doc = {
      createElement: () => {
        const e = { append() {}, classList: { toggle() {} }, setAttribute() {} };
        elems.push(e);
        return e;
      },
      querySelector: () => ({ before() {} }),
    };
  let n = 0;
  const update = visitStrip(doc, () => n++);
  s.house.local = true;
  update(chatState(s, false));
  assert.equal(n, 0);
  assert(!elems[0].hidden && !elems[2].hidden);
  elems[2].onclick();
  assert.equal(n, 1);
  s.house.local = false;
  update(chatState(s, true));
  assert(elems[0].hidden);
});

// A cancelled job may still wake up: let the real flow reject the stale callback.
function captions(write) {
  const jobs=[];
  const flow=speechFlow({write, schedule:f=>jobs.push(f), cancel(){}});
  return {flow, next:()=>jobs.shift()(), flush(){while(jobs.length) jobs.shift()();}};
}

test("one reply, natural paragraphs, interrupt discards queued captions", () => {
  const events = [];
  const text = "刚刚想起一件事。路过的时候你也听见了吗？我还想再听一次。";
  const {flow,next,flush}=captions((_,text)=>events.push(text));
  flow.start("鱼鱼", text);
  assert.deepEqual(events, ["刚刚想起一件事。"]);
  next();
  assert.equal(events.length, 2);
  flow.cut();
  next();
  assert.equal(events.length, 2);
  flow.start("鱼鱼", text);
  flush();
  assert.equal(events.slice(2).join(""), text);
  assert.deepEqual(speechBeats("嗯。"), ["嗯。"]);
  assert.equal(speechBeats("想给你看这个\n刚才发现的").length, 2);
  assert.equal(speechBeats("她说「想看吗？那就坐下。」").length, 1);
});
test("multiple spoken beats do not mint a second voice, Studio message, motion or model request", async t => {
  const effects = {
    send: t.mock.fn(async (_,id) => ({
      ok:true, id, voice:true, say:"这本还没读完。你上次读到哪里了？", motion:{skill:"read_with"},
    })),
    reply:t.mock.fn(),
    play:t.mock.fn(),
    speak:t.mock.fn(),
  };
  const d=conversation({...effects,interrupt(){},pending(){},failed:assert.fail});
  d.submit("一起看吗");
  await wait();
  d.interruptSpeech();
  for(const [name,effect] of Object.entries(effects)) assert.equal(effect.mock.callCount(),1,name);
});
