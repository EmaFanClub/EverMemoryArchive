import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as wait } from "node:timers/promises";
import * as ai from "../scene/entry.mjs";
import { chatState, visitStrip } from "../client/visit.mjs";
import { speechFlow, speechBeats } from "../client/beats.mjs";
import { conversation } from "../client/duplex.mjs";
import { room, tick as advanceFrames, send, reply } from "./room-fixture.mjs";
import { adjacent, page } from "./page-fixture.mjs";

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

test("Studio and visit settings alone cannot open an interaction on a standalone viewer", t => {
  const p = page(t, { flags: ["data-studio-chat", "data-visit"] });
  assert.equal(p.view, null);
  assert.deepEqual(p.links, []);
  assert.deepEqual(p.wire, []);
});

for (const reason of ["blur", "hidden"]) {
  test("watching never starts a visit; " + reason + " interrupts but does not say goodbye", t => {
    const lines = [];
    const p = page(t, { remark: line => { lines.push(line.say); return true; } });
    const visible = on => reason === "blur" ? p.focus(on) : p.hide(!on);
    p.watch();
    p.view.frame();
    assert.match(p.status.textContent, /仅观察/);
    assert.deepEqual(p.wire, []);
    p.button("开始来访").onclick();
    const [first] = p.wire;
    assert(first.chat);
    assert.deepEqual(first, { type: "view", at: "room", chat: first.chat });
    assert.match(p.status.textContent, /同室.*未共享/);
    assert.equal(p.inspector.textContent, p.status.textContent);
    p.view.frame();
    p.view.frame();
    const old = p.links[0];
    visible(false);
    assert(!old.stream);
    assert.match(p.status.textContent, /未连接/);
    visible(true);
    p.watch();
    assert.match(p.status.textContent, /仅观察/);
    assert.deepEqual(p.wire, [first]);
    p.button("开始来访").onclick();
    assert.equal(p.links.length, 2);
    const now = p.latest;
    assert(now.chat && now.chat !== first.chat);
    const late = { type: "offer", id: "1", kind: "say", chat: first.chat, text: "之前那句话。" };
    old.receive(late);
    assert.deepEqual(p.wire, [first, now]);
    p.receive(late);
    p.receive({ ...late, id: "2", chat: now.chat, text: "这句可以。" });
    assert.deepEqual(lines, ["这句可以。"]);
    assert(!p.s.house.affection && !p.s.house.attention);
  });
}

test("a new movement starts a visit; holding the same direction cannot undo a deliberate departure", t => {
  const p = page(t);
  p.watch();
  const walking = { x: 1, z: 0 };
  const start = p.s.p.x;
  advanceFrames(p.s, 5, walking);
  assert.notEqual(p.s.p.x, start);
  assert.deepEqual(p.wire, []);
  p.view.frame();
  const [first] = p.wire;
  assert(first.chat);
  p.button("离开").onclick();
  advanceFrames(p.s, 5, walking);
  p.view.frame();
  assert.deepEqual(p.wire, [first, { type: "leave" }]);
  advanceFrames(p.s);
  p.view.frame();
  advanceFrames(p.s, 5, walking);
  p.view.frame();
  assert(p.latest.chat && p.latest.chat !== first.chat);
  assert.deepEqual(p.wire.map(frame => frame.type), ["view", "leave", "view"]);
});

test("explicit departure cancels a pending line and switches to observation until a deliberate return", async t => {
  const done = Promise.withResolvers();
  let caption;
  const p = adjacent(t, { remark(line) { caption = line; return done.promise; } });
  assert.match(p.status.textContent, /相邻座位.*正在共享/);
  const first = p.latest;
  p.receive({ type: "offer", id: "1", kind: "say", chat: first.chat, text: "还在吗？" });
  p.button("离开").onclick();
  assert(caption.signal.aborted && !caption.current());
  done.resolve(true);
  await wait();
  assert.match(p.status.textContent, /仅观察/);
  assert.equal(p.inspector.textContent, p.status.textContent);
  p.view.frame();
  p.hide(true);
  p.hide(false);
  p.watch();
  assert.deepEqual(p.wire, [first, { type: "leave" }]);
  assert.match(p.status.textContent, /仅观察/);
  p.button("开始来访").onclick();
  assert.match(p.status.textContent, /相邻座位/);
  assert.notEqual(p.latest.share, first.share);
  assert.notEqual(p.latest.chat, first.chat);
  assert.notEqual(p.latest.actions.hug, first.actions.hug);
});

test("the visitor can stop sharing without silencing speech; busy hides chat and actions without sending the draft", t => {
  let draft = "";
  const p = adjacent(t, { busy: () => !!draft });
  const first = p.latest;
  assert(first.share && first.actions.glance && first.chat);
  p.toggle("共享现场");
  assert.match(p.status.textContent, /未共享/);
  assert(!p.latest.share && !p.latest.activity);
  assert.equal(p.latest.chat, first.chat);
  assert.deepEqual(p.latest.actions, first.actions);
  p.toggle("共享现场");
  const share = p.latest.share;
  assert(share && share !== first.share);
  draft = "还没写完的私信";
  p.view.sample();
  assert.equal(p.latest.busy, true);
  assert.equal(p.latest.share, share);
  assert(!p.latest.actions && !p.latest.chat);
  p.toggle("暂时忙");
  draft = "";
  p.view.sample();
  assert.match(p.status.textContent, /座位.*忙/);
  assert.equal(p.latest.busy, true);
  p.toggle("暂时忙");
  assert.match(p.status.textContent, /空闲/);
  assert(p.latest.chat && p.latest.chat !== first.chat);
  assert(p.latest.actions.glance && p.latest.actions.glance !== first.actions.glance);
  assert.doesNotMatch(JSON.stringify(p.wire), /还没写完|draft|camera|image|book/);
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
