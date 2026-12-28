import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as ai from "../scene/entry.mjs";
import { arrivalGate, chatState, visitStrip } from "../client/visit.mjs";
import { contactView } from "../client/contact.mjs";
import { speechFlow, speechBeats } from "../client/beats.mjs";
import { conversation } from "../client/duplex.mjs";
import { contactBridge, signalPacket, receipt } from "../server/contact.mjs";
import { cleanView } from "../scene/room-policy.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const f = {
  status: "ready",
  age: 0,
  seq: 1,
  activity: "resting",
  habitat: {
    v: 1,
    at: "sofaInner",
    hand: null,
    revision: 2,
    layout: 0,
    vase: false,
    bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] },
    version: null,
    page: null,
  },
};
const wait = () => new Promise((resolve) => setImmediate(resolve));
const tick = (s, n = 1) => {
  for (let i = 0; i < n * 30; i++) ai.step(s, { x: 0, z: 0 }, cfg, 1 / 30);
};
function fresh(frame = f) {
  const s = ai.initial();
  ai.liveStage(s);
  ai.setAffection(s, true);
  assert(ai.mergeHome(s, frame, ai.residentPose));
  tick(s, 1);
  return s;
}
function ask(s, words, skill = "hug") {
  ai.commitVisitor(s, words);
  const t = ai.offerTurn(s);
  assert.deepEqual(t.view, cleanView(t.view, words));
  const ok=ai.answerTurn(s,t,{skill},randomUUID());
  return skill==="read_with"?ai.confirmCompany(s,true):ok;
}
test("a staged lap is not evidence; explicit return takes the visitor's own book and page only", t => {
  globalThis.location = { hash:"#debug" }; t.after(()=>{delete globalThis.location;});
  const s = fresh();
  ai.perform(s,"mySofa");tick(s,22);ai.perform(s,"activity:task:0:read");
  tick(s, 25);
  ai.perform(s,"activity:next:0");
  tick(s, 2);
  ai.perform(s, "sofa:pillow:1");
  tick(s, 14);
  assert(s.house.local);
  assert.equal(s.sofa.pillow.k, 1);
  const me = s.activities.actors[0],
    book = me.book;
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
    const s = fresh({ ...f, habitat: { ...f.habitat, at } });
    ai.perform(s,"mySofa");tick(s,22);ai.perform(s,"activity:task:0:read");
    tick(s, 25);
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
test("one visible dwell, no position, no voice cue, no touch, no extras on re-sync, refresh or late receipt", async (t) => {
  const prev = globalThis.document;
  globalThis.document = { hidden: false, querySelector: () => null };
  t.after(() => {
    if (prev) globalThis.document = prev;
    else delete globalThis.document;
  });
  for (const mode of [
    "speak",
    "silence",
    "hidden",
    "message",
    "staged",
    "busy",
    "stale",
    "draft",
    "already",
    "disabled",
  ]) {
    let s = fresh(),
      clock = 0,
      last = 0,
      answer;
    const sent = [],
      spoken = [],
      id = randomUUID();
    const store = {
      getItem: () => last,
      setItem: (k, v) => {
        last = +v;
      },
    };
    const gate = () =>
      arrivalGate(
        () => mode === "draft",
        () => clock,
        () => store,
      );
    if (mode === "staged") s.house.local = true;
    if (mode === "already") ai.commitVisitor(s, "在吗");
    const api = async (k, x) => {
      assert.equal(k, "contact");
      if (x.op === "gone") return { ok: true };
      if (x.op === "spoken") {
        sent.push(x);
        assert.deepEqual(signalPacket(id, x), { op: "spoken", revision: 2, id: 19, client: id });
        return {ok:true};
      }
      sent.push(x);
      const p = signalPacket(id, x);
      return new Promise((ok) => {
        answer = () =>
          ok(
            mode === "busy"
              ? { ok: false, reason: "cooldown" }
              : receipt(
                  {
                    ok: true,
                    focus: mode === "silence" ? "stay" : "glance",
                    cue: "arrival",
                    remaining: 2000,
                    revision: 2,
                    id: 19,
                    touch: "hug",
                    ...(mode === "silence" ? {} : { remark: "我在看书。你也想听吗？" }),
                  },
                  p,
                ),
          );
      });
    };
    const build = () =>
      contactView(
        api,
        () => ({ s, ai }),
        () => 2,
        () => {},
        () => clock,
        () => "ready",
        null,
        (x) => spoken.push(x),
        mode === "disabled" ? null : gate(),
      );
    const c = build();
    c.tick();
    clock = 3500;
    c.tick();
    assert.equal(sent.length, 0);
    document.hidden = true;
    c.clear();
    document.hidden = false;
    clock = 8000;
    c.tick();
    clock += 5900;
    c.tick();
    assert.equal(sent.length, 0);
    clock += 100;
    c.tick();
    if (["staged", "draft", "already", "disabled"].includes(mode)) {
      assert.equal(sent.length, 0);
      continue;
    }
    assert.deepEqual(sent, [{ op: "visit", cue: "arrival", revision: 2, confirm: true }]);
    assert(!s.house.attention);
    if (mode === "hidden") {
      document.hidden = true;
      c.clear();
    }
    if (mode === "message") ai.commitVisitor(s, "我刚回来");
    if (mode === "stale") s.house.revision++;
    answer();
    await wait();
    document.hidden = false;
    assert.equal(spoken.length, mode === "speak" ? 1 : 0);
    assert(!s.house.affection);
    if (mode === "speak") {
      assert.equal(s.house.visit.id, 19);
      assert.equal(s.house.attention.kind, "glance");
      assert.match(chatState(s, true).label, /选择开口/);
      const line=spoken[0], callbacks=[];
      const flow=speechFlow({write:()=>{},schedule:f=>callbacks.push(f),cancel:()=>{}});
      flow.start("fixture",line.say,false,line.displayed);
      flow.cut();
      callbacks.shift()();
      await wait();
      assert.equal(sent.length,1);
      flow.start("fixture",line.say,true,line.displayed);
      assert.equal(sent.length,1);
      flow.start("fixture",line.say,false,line.displayed);
      callbacks.shift()();
      line.displayed();
      await wait();
      assert.deepEqual(sent.pop(),{op:"spoken",id:19,revision:2});
    }
    if (mode === "silence") assert.match(chatState(s, true).label, /没有开口/);
    s = fresh();
    clock += 9000;
    c.tick();
    clock += 7100;
    c.tick();
    await wait();
    const next = build();
    clock += 900;
    next.tick();
    clock += 7500;
    next.tick();
    await wait();
    assert.equal(sent.length, 1);
  }
});
test("a complete caption keeps its original revision across a new step, not a new visit", async t => {
  const prev=globalThis.document;
  globalThis.document={hidden:false,querySelector:()=>null};
  t.after(()=>{if(prev)globalThis.document=prev;else delete globalThis.document;});
  for(const mode of ["complete","refreshing","cut","cancel","hidden","switched","left"]){
    const complete=mode==="complete"||mode==="refreshing";
    const client=randomUUID(),wire=[],packets=[],jobs=[],shown=[];
    let s=fresh(),clock=0,line;
    Object.assign(s.p,{x:1,z:4.5});
    Object.assign(s.a,{x:1,z:4.3,yaw:Math.PI});
    s.places.roles=[0,1].map(slot=>({slot,seat:"sofa",phase:"idle",down:1}));
    const bridge=contactBridge("fixture",{exchange:async p=>{
      packets.push(p);
      if(p.op==="call")return {ok:true,id:19,revision:p.revision,cue:p.cue,focus:"stay",remaining:2000,
        remark:"我在看书。你也想听吗？"};
      if(p.op==="near")return {ok:true,id:20,revision:p.revision,cue:p.cue,focus:"stay",remaining:2000};
      return {ok:true};
    }});
    const flow=speechFlow({schedule:f=>jobs.push(f),cancel(){},write(_,text){
      if(mode==="cancel"&&shown.length)return false;
      shown.push(text);
    }});
    const view=contactView((_,x)=>{wire.push(x);return bridge.send(client,x);},()=>({s}),
      ()=>s.house.revision,()=>{},()=>clock,()=>"ready",null,x=>{
        line=x;
        flow.start("fixture",x.say,false,x.displayed);
      });
    await view.call();
    assert.deepEqual(shown,["我在看书。"]);
    view.tick();
    if(mode==="left"){
      s.house.present=false;view.tick();await wait();
      assert.equal(packets.at(-1).op,"gone");
      s.house.present=true;view.tick();clock=7000;view.tick();await wait();
      assert.equal(packets.at(-1).op,"near");
    }else if(mode==="switched")s=fresh();
    else if(mode==="hidden")document.hidden=true;
    else if(mode==="cut")flow.cut();
    else if(complete){
      s.house.revision=3;clock=800;view.tick();
      if(mode==="complete")await wait();
      assert.equal(packets.at(-1).op,"near");
      assert.equal(packets.at(-1).revision,3);
    }
    assert(!packets.some(p=>p.op==="spoken"));
    jobs.shift()();
    await wait();
    assert.equal(packets.filter(p=>p.op==="spoken").length,Number(complete),mode);
    document.hidden=false;
    if(complete)assert.equal(shown.join(""),line.say);
    if(complete||mode==="hidden")line.displayed();
    await wait();
    bridge.close();
    const expected=complete?[{op:"spoken",id:19,revision:2}]:[];
    assert.deepEqual(wire.filter(p=>p.op==="spoken"),expected,mode);
    assert.deepEqual(packets.filter(p=>p.op==="spoken"),expected.map(p=>({...p,client})),mode);
  }
});
test("entrance packet accepts nothing but a confirmed arrival and cannot smuggle a gesture", () => {
  const client = randomUUID(),
    input = { op: "visit", revision: 2, cue: "arrival", confirm: true };
  for (const extra of [
    { cue: "near" },
    { touch: "all" },
    { visitor: { seat: "desk" } },
    { confirm: false },
    { words: "ignored" },
    { op: "call" },
    { op: "near" },
  ])
    assert(!signalPacket(client, { ...input, ...extra }));
  const packet = signalPacket(client, input);
  assert.deepEqual(packet, { op: "visit", client, cue: "arrival", revision: 2 });
  const reply = receipt(
    {
      ok: true,
      id: 11,
      cue: "arrival",
      revision: 2,
      remaining: 3000,
      focus: "listen",
      touch: "hug",
      remark: "给你留了一页。".repeat(10),
    },
    packet,
  );
  assert(reply.ok && reply.remark && !reply.touch);
});
test("one reply, natural paragraphs, interrupt discards queued captions", () => {
  const events = [],
    jobs = [];
  const text = "刚刚想起一件事。路过的时候你也听见了吗？我还想再听一次。";
  const flow = speechFlow({
    write: (who, text) => events.push(text),
    schedule: (fn) => jobs.push(fn),
    cancel: () => {},
  });
  flow.start("鱼鱼", text);
  assert.deepEqual(events, ["刚刚想起一件事。"]);
  jobs.shift()();
  assert.equal(events.length, 2);
  flow.cut();
  jobs.shift()();
  assert.equal(events.length, 2);
  flow.start("鱼鱼", text);
  while (jobs.length) jobs.shift()();
  assert.equal(events.slice(2).join(""), text);
  assert.deepEqual(speechBeats("嗯。"), ["嗯。"]);
  assert.equal(speechBeats("想给你看这个\n刚才发现的").length, 2);
  assert.equal(speechBeats("她说「想看吗？那就坐下。」").length, 1);
});
test("multiple spoken beats do not mint a second voice, Studio message, motion or model request", async () => {
  let calls = 0,
    played = 0,
    actions = 0,
    written = 0;
  const noop = () => {};
  const d = conversation({
    send: async (words, id) => {
      calls++;
      return {
        ok: true,
        id,
        voice: true,
        say: "这本还没读完。你上次读到哪里了？",
        motion: { pair: "join" },
      };
    },
    reply: () => actions++,
    play: () => played++,
    speak: () => written++,
    interrupt: noop,
    pending: noop,
    failed: assert.fail,
  });
  d.submit("一起看吗");
  await wait();
  d.interruptSpeech();
  assert.deepEqual([calls, played, actions, written], [1, 1, 1, 1]);
});
