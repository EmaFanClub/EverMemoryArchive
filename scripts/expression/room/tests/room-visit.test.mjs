import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as wait } from "node:timers/promises";
import * as ai from "../scene/entry.mjs";
import { chatState, visitStrip } from "../client/visit.mjs";
import { contactView } from "../client/contact.mjs";
import { speechFlow, speechBeats } from "../client/beats.mjs";
import { conversation } from "../client/duplex.mjs";
import { contactBridge, signalPacket, receipt } from "../server/contact.mjs";
import { tick as advanceFrames, send, reply } from "./room-fixture.mjs";
import { V, rot } from "../rig/math.mjs";
import { attend } from "../rig/attention.mjs";
import { withRoom } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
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
const tick = (s, seconds = 1) => advanceFrames(s, seconds * 30);
function fresh(frame = f) {
  const s = ai.initial();
  ai.liveStage(s);
  ai.setAffection(s, true);
  assert(ai.mergeHome(s, frame, ai.residentPose));
  tick(s, 1);
  return s;
}
function seatedReader(at=f.habitat.at) {
  const s=fresh({...f,habitat:{...f.habitat,at}});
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
const remark = "我在看书。你也想听吗？";
const visit = { op: "visit", cue: "arrival", revision: 2, confirm: true };
const spoken = { op: "spoken", id: 19, revision: 2 };
const welcome = {ok:true, cue:"arrival", revision:2, remaining:2000, id:19, touch:"hug"};

function visibleRoom(t) {
  const prev = globalThis.document;
  globalThis.document = { hidden: false, querySelector: () => null };
  t.after(() => {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  });
}

// A cancelled job may still wake up: let the real flow reject the stale callback.
function captions(write) {
  const jobs=[];
  const flow=speechFlow({write, schedule:f=>jobs.push(f), cancel(){}});
  return {flow, next:()=>jobs.shift()(), flush(){while(jobs.length) jobs.shift()();}};
}

test("one visible dwell, no position, no voice cue, no touch, no extras on re-sync or late receipt", async t => {
  visibleRoom(t);
  const skipped=["staged","rehearsal","draft","already","disabled","absent"];
  for (const mode of ["speak","silence","video","hidden","message","typing","busy","stale",...skipped]) {
    let s=fresh(), clock=0, withdrawals=0, typing=mode==="draft";
    const sent=[], lines=[], client=randomUUID(), reply=Promise.withResolvers();
    if (mode === "staged") s.house.local = true;
    if (mode === "rehearsal") s.rehearsal = {};
    if (mode === "video") s.daily = { id: "tv", phase: "doing" };
    if (mode === "already") ai.commitVisitor(s, "在吗");
    const api = async (name, request) => {
      assert.equal(name, "contact");
      if (request.op === "gone") { withdrawals++;return { ok: true }; }
      sent.push(request);
      if (request.op === "spoken") return {ok:true};
      const packet=signalPacket(client,request);
      await reply.promise;
      if (mode==="busy") return {ok:false,reason:"cooldown"};
      const choice=mode==="silence"?{focus:"stay"}:{focus:"glance",remark};
      return receipt({...welcome,...choice},packet);
    };
    const now=()=>clock;
    const entry = mode === "absent" ? null : { visit: mode !== "disabled", busy: () => typing };
    const c = contactView(api,()=>({s,ai}),()=>2,()=>{},now,()=>"ready",null,
      line=>lines.push(line),entry);
    const sample=(view,...times)=>{
      for(const at of times){clock=at;view.tick();}
    };
    sample(c,0,3500);
    assert.deepEqual(sent,[],mode);
    document.hidden = true;
    c.clear();
    document.hidden = false;
    sample(c,8000,13900);
    assert.deepEqual(sent,[],mode);
    sample(c,14000);
    assert.deepEqual(sent,skipped.includes(mode)?[]:[visit],mode);
    if (skipped.includes(mode)) continue;
    assert(!s.house.attention);
    if (mode === "hidden") {
      document.hidden = true;
      c.clear();
      await wait();
      assert.equal(withdrawals,1,"the visit is still pending");
    }
    if (mode === "message") ai.commitVisitor(s, "我刚回来");
    if (mode === "typing") typing = true;
    if (mode === "stale") s.house.revision++;
    reply.resolve();
    await wait();
    document.hidden = false;
    assert.equal(lines.length, mode === "speak" || mode === "video" ? 1 : 0,mode);
    if (mode === "typing" || mode === "message") {
      assert(!s.house.attention && !s.house.visit);
      typing = false;
    }
    assert(!s.house.affection);
    if (mode === "speak") {
      assert.equal(s.house.visit.id, 19);
      assert.equal(s.house.attention.kind, "glance");
      assert.match(chatState(s, true).label, /选择开口/);
      const [line]=lines, {flow,next}=captions(()=>{});
      const play=history=>flow.start("fixture",line.say,history,line.displayed);
      play(false);
      flow.cut();
      next();
      await wait();
      assert.equal(sent.length,1);
      play(true);
      assert.equal(sent.length,1);
      play(false);
      next();
      line.displayed();
      await wait();
      const ack=sent.pop();
      assert.deepEqual(ack,spoken);
      assert.deepEqual(signalPacket(client,ack),{...spoken,client});
    }
    if (mode === "silence") assert.match(chatState(s, true).label, /没有开口/);
    s = fresh();
    sample(c,23000,30100);
    await wait();
    c.clear({reconnect:true});
    sample(c,31000,38500);
    await wait();
    assert.deepEqual(sent,[visit],mode);
  }
});
test("refresh invokes the same resident's model only once; a second resident in this tab can greet independently", async t => {
  visibleRoom(t);
  await withRoom(async a => withRoom(async b => {
    const lines = [];
    async function dwell(room, name) {
      const client = randomUUID(), revision = room.l.habitat.revision;
      const s = fresh({ ...f, habitat: { ...f.habitat, revision } });
      room.l.respond = async view => ({ ...(await room.observe(view)), speech: remark });
      const bridge = contactBridge(null, { exchange: p => room.l.signal(p, room.now, () => room.now) });
      let clock = 0, pending;
      const view = contactView((_, p) => pending = bridge.send(client, p),
        () => ({ s, ai }), () => revision, () => {}, () => clock, () => "ready", null,
        line => lines.push([name, line.say]), { visit: true, busy: () => false });
      try {
        view.tick();
        clock = 6000;
        room.now += 6;
        view.tick();
        const reply = await pending;
        await wait();
        assert.equal(s.house.present, true);
        return reply;
      } finally {
        view.clear();
        await pending;
        bridge.close();
      }
    }
    assert.equal((await dwell(a, "A")).ok, true);
    assert.equal((await dwell(a, "A")).reason, "cooldown");
    await a.reopen(15);
    assert.equal((await dwell(a, "A")).reason, "cooldown");
    b.now = a.now;
    assert.equal((await dwell(b, "B")).ok, true);
    assert.deepEqual([a.calls.length, b.calls.length], [1, 1]);
    assert.deepEqual(lines, [["A", remark], ["B", remark]]);
  }));
});
test("a complete caption keeps its original revision across a new step, not a new visit", async t => {
  visibleRoom(t);
  for(const mode of ["complete","refreshing","cut","cancel","hidden","switched","left","pending"]){
    const complete=mode==="complete"||mode==="refreshing";
    const client=randomUUID(),wire=[],packets=[],shown=[];
    const pending=mode==="pending"&&Promise.withResolvers();
    let s=fresh(),clock=0,line;
    Object.assign(s.p,{x:1,z:4.5});
    Object.assign(s.a,{x:1,z:4.3,yaw:Math.PI});
    s.places.roles=[0,1].map(slot=>({slot,seat:"sofa",phase:"idle",down:1}));
    const bridge=contactBridge("fixture",{exchange:async p=>{
      packets.push(p);
      const base={ok:true,revision:p.revision,cue:p.cue,focus:"stay",remaining:2000};
      if(p.op==="call"){
        if(pending)await pending.promise;
        return {...base,id:19,remark};
      }
      if(p.op==="near")return {...base,id:20};
      return {ok:true};
    }});
    const {flow,next}=captions((_,text)=>{
      if(mode==="cancel"&&shown.length)return false;
      shown.push(text);
    });
    const view=contactView((_,x)=>{wire.push(x);return bridge.send(client,x);},()=>({s}),
      ()=>s.house.revision,()=>{},()=>clock,()=>"ready",null,x=>{
        line=x;
        flow.start("fixture",x.say,false,x.displayed);
      });
    const call=view.call();
    if(pending){
      document.hidden=true;view.clear();await wait();
      assert.deepEqual(packets.map(p=>p.op),["call","gone"]);
      pending.resolve();await call;
      assert.deepEqual(shown,[]);
      document.hidden=false;bridge.close();
      continue;
    }
    await call;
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
    next();
    await wait();
    assert.equal(packets.filter(p=>p.op==="spoken").length,Number(complete),mode);
    document.hidden=false;
    if(complete)assert.equal(shown.join(""),line.say);
    if(complete||mode==="hidden")line.displayed();
    await wait();
    bridge.close();
    const expected=complete?[spoken]:[];
    assert.deepEqual(wire.filter(p=>p.op==="spoken"),expected,mode);
    assert.deepEqual(packets.filter(p=>p.op==="spoken"),expected.map(p=>({...p,client})),mode);
  }
});
test("a displayed answer is acknowledged before an earlier observation returns",async t=>{
  visibleRoom(t);
  const s=fresh(),client=randomUUID(),old=Promise.withResolvers(),packets=[],shown=[];
  ai.perform(s,"mySofa");tick(s,22);
  const bridge=contactBridge(null,{exchange:async p=>{
    packets.push(p);
    if(p.op!=="near")return {ok:true};
    if(packets.length===1)return old.promise;
    return {ok:true,id:88,revision:p.revision,cue:p.cue,focus:"listen",remark,remaining:3200};
  }});
  let line;
  const {flow,flush}=captions((_,text)=>shown.push(text));
  const view=contactView((_,p)=>bridge.send(client,p),()=>({s,ai}),
    ()=>s.house.revision,()=>{},()=>s.now*1000,()=>"ready",null,x=>{
      line=x;flow.start("fixture",x.say,false,x.displayed);
    });
  view.tick();tick(s,.8);view.tick();
  ai.perform(s,"activity:task:0:read");tick(s,.2);view.tick();await wait();
  assert.deepEqual(packets.map(p=>p.touch),["all","gentle"]);
  tick(s,.5);
  const pose={q:rot(0,-Math.PI/2),head:rot(.32,-Math.PI/2),hip:V(s.a.x,.46,-s.a.z)};
  const hit=attend(s,{hip:V(s.p.x,.46,-s.p.z)},pose);
  assert.equal(hit,88);
  view.rendered(hit);flush();await wait();
  assert.equal(shown.join(""),remark);
  const receipts=["shown","spoken"].map(op=>({op,id:88,revision:2,client}));
  assert.deepEqual(packets.slice(2),receipts);
  view.rendered(hit);line.displayed();old.resolve({ok:true});await wait();bridge.close();
  assert.deepEqual(packets.slice(2),receipts);
});
test("entrance packet accepts nothing but a confirmed arrival and cannot smuggle a gesture", () => {
  const client = randomUUID();
  for (const extra of [
    { cue: "near" },
    { touch: "all" },
    { visitor: { seat: "desk" } },
    { confirm: false },
    { words: "ignored" },
    { op: "call" },
    { op: "near" },
  ])
    assert(!signalPacket(client, { ...visit, ...extra }));
  const packet = signalPacket(client, visit);
  assert.deepEqual(packet, { op: "visit", client, cue: "arrival", revision: 2 });
  const reply=receipt({...welcome,id:11,remaining:3000,focus:"listen",remark:"给你留了一页。".repeat(10)},packet);
  assert(reply.ok && reply.remark && !reply.touch);
});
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
      ok:true, id, voice:true, say:"这本还没读完。你上次读到哪里了？", motion:{pair:"join"},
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
