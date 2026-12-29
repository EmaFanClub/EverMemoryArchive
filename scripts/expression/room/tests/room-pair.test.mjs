import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { V, arm, rot } from "../rig/math.mjs";
import { sharedBook } from "../rig/shared-book.mjs";
import { roomGesture } from "../rig/room-gesture.mjs";
import { withRoom } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { pairedActor } from "./paired-fixture.mjs";
import { tick as advance, roomFrame, send, paint } from "./room-fixture.mjs";
import { studioBridge } from "../server/studio.mjs";
import { stereo } from "../scene/stereo.mjs";
import { recordState } from "../scene/vinyl.mjs";
import { cleanView, cleanMotion } from "../scene/room-policy.mjs";
function visit(at = "desk", reading = true) {
  const s = ai.initial();
  ai.liveStage(s);
  const f = roomFrame(at);
  assert(ai.mergeHome(s, f, ai.residentPose));
  const tick = (n, input) => advance(s, n*30, input);
  const submit = text => send(s, text);
  ai.perform(s,"mySofa");tick(22);
  if(reading)ai.perform(s,"activity:task:0:read");
  tick(23);
  assert(!s.house.local);
  assert.equal(ai.surroundings(s).seat, "sofa");
  assert.equal(ai.surroundings(s).activity, reading ? "read" : "sit");
  const [me, her] = s.activities.actors;
  const book = me.book;
  return { s, f, me, her, tick, submit, book };
}
for (const at of ["desk", "bed", "sofaInner", "sofaWindow", "table", "shelf", "night"])
  test("HD0 chat → one shared book from " + at, () => {
    const { s, f, tick, me, her, submit, book } = visit(at);
    const id = randomUUID(),
      initial = s.p.z,
      slot = s.places.roles[0].slot;
    const turn = submit("一起看吗？");
    assert(turn.view.actions.includes("read_with"));
    assert.equal(turn.view.phase, "solo");
    assert.deepEqual(cleanView(turn.view, "一起看吗？"), turn.view);
    assert(!ai.answerTurn(s,turn,{skill:"read_with"},id));
    assert(s.house.ask&&!s.house.pair);
    const clone=structuredClone(s);
    assert(!ai.confirmCompany(clone,true)&&!clone.house.ask);
    assert(ai.confirmCompany(s,true));
    assert(!s.house.arrival);
    tick(22);
    assert.equal(s.house.pair?.phase, "joined");
    assert.equal(s.activities.shared.blend, 1);
    assert.equal(me.book, book);
    assert(!her.book);
    assert(Math.abs(s.p.z - initial) < 0.08, "host should not be dragged");
    assert.equal(s.places.roles[0].slot, slot);
    assert.equal(s.house.arrival.id, id);
    assert.equal(s.places.roles[1].seat, "sofa");
    const gap = Math.abs(s.p.z - s.a.z);
    assert(gap > 0.16 && gap < 0.39, "hip separation " + gap);
    const poses = [s.p, s.a].map((w) => ({
      q: rot(0),
      head: rot(0),
      spine: rot(0),
      hip: V(w.x, 0, -w.z),
      arms: [1, -1].map((j) => arm(rot(0), j, V(0, 0, 0))),
    }));
    const start = poses[0].hip.clone(),
      obj = { position: start.clone(), quaternion: rot(0) };
    sharedBook(
      s,
      poses,
      poses.map((g) => g.arms.slice()),
      obj,
    );
    assert(Math.abs(obj.position.z - start.z) > 0.074);
    assert(Math.abs(obj.position.z + 0.5 * (s.a.z + s.p.z)) < 0.019);
    assert(poses.every((g) => g.low > 0.45));
    f.habitat.at = s.house.arrival.seat;
    f.habitat.revision++;
    assert(ai.mergeHome(s, f, ai.residentPose));
    tick(1);
    assert.equal(s.house.pair.phase, "joined");
    const before = book.page;
    ai.perform(s,"activity:next:0");
    tick(3);
    assert.equal(book.page, before + 1);
    assert(!s.house.local);
    assert(ai.answerTurn(s, submit("怎么样？"), { skill: "leave" }));
    tick(2);
    assert(!s.house.pair && !s.activities.shared);
    assert.equal(me.book, book);
    assert.equal(me.task, "read");
  });
test("a chat answer belongs only to the open invitation and never acts twice", () => {
  for (const answer of ["accept", "decline"]) {
    const {s, submit, tick, me, book} = visit();
    const first = submit("一起看吗？");
    const invite = submit("有空一起读吗？"), id = randomUUID();
    assert(!ai.answerTurn(s, first, {skill:"read_with"}, randomUUID()));
    assert(!s.house.ask);
    assert(!ai.answerTurn(s, invite, {skill:"read_with"}, id));
    const text = submit(answer === "accept" ? "好呀。" : "我先自己看。");
    assert.equal(text.view.pending, "read_with");
    assert(!s.house.pair);
    assert.equal(ai.answerTurn(s, text, {answer}, randomUUID()), answer === "accept");
    assert(!ai.answerTurn(s, text, {answer:"accept"}, randomUUID()));
    assert(!ai.confirmCompany(s,true));
    tick(22);
    assert.equal(s.house.arrival?.id, answer === "accept" ? id : undefined);
    assert.equal(s.places.roles[1].seat, answer === "accept" ? "sofa" : "desk");
    ai.commitVisitor(s,"停一下");
    tick(1);
    assert(!s.house.pair && !s.activities.shared && !s.house.arrival);
    assert.equal(me.book,book);
  }
});
for(const waiting of ["reply","confirmation"])test("a page turn preserves the offer, a round trip to bed invalidates the "+waiting, () => {
  const {s, submit, tick, book, me} = visit();
  let turn=submit("一起读？");
  const invite={skill:"read_with"};
  if(waiting==="confirmation")assert(!ai.answerTurn(s,turn,invite,randomUUID()));
  const page = book.page;
  ai.perform(s,"activity:next:0");tick(3);
  assert.equal(book.page,page+1);
  if(waiting==="confirmation"){
    turn=submit("这页呢？");
    assert.equal(turn.view.pending,"read_with");
  }else assert(ai.currentTurn(s,turn));
  ai.perform(s,"myBedSeat");tick(22);
  assert.equal(ai.surroundings(s).seat,"bed");
  ai.perform(s,"mySofa");tick(22);
  assert.deepEqual(ai.surroundings(s),{seat:"sofa",activity:"read"});
  assert.equal(me.book.id,book.id);
  assert(!ai.answerTurn(s,turn,waiting==="reply"?invite:{answer:"accept"},randomUUID()));
  assert(!ai.confirmCompany(s,true));
  assert(!s.house.ask && !s.house.pair && !s.house.arrival);
});
test("answering a phone on the way to the sofa stops that trip, not the visitor's book",()=>{
  const {s,f,tick,submit,me,book}=visit(), at=1797696200;
  f.timing={at,seq:1};
  f.home={v:1,rev:1,active:null,available:[],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]};
  assert(ai.mergeHome(s,f,ai.residentPose));
  assert(!ai.answerTurn(s,submit("一起读？"),{skill:"read_with"},randomUUID()));
  assert(ai.confirmCompany(s,true));tick(.5);
  assert.equal(s.house.pair.phase,"joining");
  f.home.device={world:"qqbot",via:"phone",phase:"opening",begin:at*1000,until:(at+33)*1000};
  f.timing.seq++;assert(ai.mergeHome(s,f,ai.residentPose));tick(1/30);
  delete f.home.device;
  f.timing.seq++;assert(ai.mergeHome(s,f,ai.residentPose));tick(24);
  assert(!s.house.pair&&!s.house.arrival&&!s.activities.shared);
  assert.equal(me.book,book);
});
test("movement, withdrawal and a changed room invalidate a joint visit", () => {
  const { s, submit, me, tick, book } = visit();
  assert(!ai.answerTurn(s,submit("一起看吗"),{skill:"read_with"}));assert(ai.confirmCompany(s,true));
  tick(1, { x: -1, z: 0 });
  assert(!s.house.pair && !s.house.arrival);
  assert.equal(book, me.book);
  const v = visit(), f = v.f;
  assert(!ai.answerTurn(v.s,v.submit("一起看吗"),{skill:"read_with"}));assert(ai.confirmCompany(v.s,true));
  v.tick(21);
  f.habitat.revision++;
  f.habitat.layout++;
  f.habitat.bins.table.pop();
  f.habitat.bins.sofa = [v.book.id];
  assert(!ai.mergeHome(v.s, f, ai.residentPose));
  v.tick(1);
  assert(!v.s.house.pair && !v.s.house.arrival);
  assert(ai.mergeHome(v.s, f, ai.residentPose));
  assert(!v.me.book);
});
for (const [kind, phrase] of [
  ["sit", "你过来坐吧"],
  ["tea", "帮我泡杯茶好吗"],
  ["listen", "一起听歌吗"],
]) {
  test("accepted " + kind + " uses existing activity and not the visitor controls", (t) => {
    const { s, submit, tick, me, book } = visit("desk", kind === "tea");
    if (kind === "listen") {
      t.mock.method(stereo, "snapshot", () => ({ loaded: 0, playing: true, seconds: 20 }));
      Object.assign(recordState(s), { phase: "playing", where: "deck", power: true });
      me.listening = true;
    }
    const q = submit(phrase);
    const skill=kind==="tea"?"tea":kind+"_with";
    assert(q.view.actions.includes(skill));
    const acted=ai.answerTurn(s,q,{skill},randomUUID());
    if(kind==="sit")assert(acted);
    else {assert(!acted);assert(ai.confirmCompany(s,true));}
    tick(kind === "tea" ? 143 : 25);
    assert.equal(s.house.pair?.phase, "joined");
    assert.equal(s.house.arrival?.kind, kind);
    assert.equal(me.book, book);
    if (kind === "tea") assert(s.tea.cups.every((c) => c.drank === 0));
    if (kind === "listen") assert(s.activities.actors.every((a) => a.listening));
  });
}
test("changing record sides retires only the listening offer, not a nod from the same seat", t => {
  const {s, me, submit, tick} = visit("desk", false);
  const record = Object.assign(recordState(s), { selected: 0, side: 0, phase: "playing", where: "deck", power: true });
  t.mock.method(stereo, "snapshot", () => ({ loaded: record.side, playing: true, seconds: 20 }));
  me.listening = true;
  const flip = () => {
    record.side = 1 - record.side;
    tick(1/30);
    assert.deepEqual(ai.surroundings(s), { seat: "sofa", activity: "listen" });
  };

  const nod = submit("听到了吗？");
  flip();
  assert(ai.answerTurn(s, nod, {skill: "nod"}, randomUUID()));
  tick(.5); paint(s); tick(3);
  assert.equal(nod.port.receipt.stage, "completed");

  const late = submit("要一起听吗？");
  flip();
  assert(!ai.answerTurn(s, late, {skill: "listen_with"}, randomUUID()));
  assert(!s.house.ask);
  assert(!ai.answerTurn(s, submit("这面呢？"), {skill: "listen_with"}, randomUUID()));
  assert(s.house.ask);
  flip();
  assert(!s.house.ask && !ai.confirmCompany(s, true) && !s.house.pair);
});
test("gesture is additive, yields to a book and fades on interruption", () => {
  const { s, submit, tick } = visit();
  const pose = () => ({ hip: V(0, 0, 0), head: rot(0), q: rot(0), arms: [arm(rot(0), 1, V(0, 0, 0))] });
  for (const kind of ["nod", "tilt", "look", "wave", "smile"]) {
    const a = pose(),
      b = pose();
    a.hip.x = 0.4;
    assert(ai.answerTurn(s, submit("在吗？"), { skill:kind }));
    tick(0.47);
    roomGesture(s, a, b);
    assert(b.head.angleTo(rot(0)) > 0.04);
    if (kind === "smile") assert(b.smile > 0.5);
    if (kind === "wave") {
      assert(b.arms[0].p.length() > 0.1);
      const c = pose();
      s.activities.actors[1].book = {};
      roomGesture(s, a, c);
      assert.equal(c.arms[0].p.length(), 0);
      delete s.activities.actors[1].book;
    }
    ai.softenSpeech(s);
    tick(0.4);
    assert(!s.house.beat);
  }
});
test("Studio sends only the current activity, not a page number or arbitrary command", async () => {
  const { s, submit } = visit();
  const client = randomUUID(),
    id = randomUUID(),
    who = ai.surroundings(s);
  assert.deepEqual(who, { seat: "sofa", activity: "read" });
  const room = submit("一起看吗").view;
  assert(!cleanView({ ...room, page: 17 }, "一起看吗"));
  assert.deepEqual(cleanView(room,"我想自己看"),room);
  assert(!cleanMotion(room, { action: "teleport" }));
  const bridge = studioBridge("offline", {
    exchange: async (text, data) => {
      assert.deepEqual(data, room);
      return { say: "愿意。", motion: {skill:"read_with",script:"no"} };
    },
  });
  const x = { client, id, words: "一起看吗", room, confirm: true };
  const y = await bridge.send(x);
  assert.deepEqual(y.motion, {skill:"read_with"});
  assert.equal((await bridge.send(x)).reason, "duplicate");
  bridge.close();
});

test("sharing a book writes the actual seat to the World once, only after accepting the right invitation", t => withRoom(async r => {
  const p = await pairedActor(t, r, { objects: true });
  const s = ai.initial(), read = p.session.observer.read;
  const progress = () => [r.l.next, r.l.r.cursor.number, r.l.r.clock];
  const initial = progress(), before = read().habitat.revision;
  assert(!(await p.page.seat({id:randomUUID(), revision:before, seat:"sofaInner", kind:"read"})).ok);
  ai.liveStage(s);
  ai.setWorldObjects(s, true);
  assert(ai.mergeHome(s, read(), ai.residentPose));
  ai.perform(s, "mySofa");
  advance(s, 22 * 30);
  ai.perform(s, "activity:task:0:read");
  advance(s, 23 * 30);
  const words = "一起看吗？";
  const turn = send(s, words);
  const reply = await p.chat(turn.view, async () => ({ say: "好呀。", motion: { skill: "read_with" } }), words);
  assert(!ai.answerTurn(s, turn, reply.motion, reply.id));
  const nod = randomUUID(), outcomes = [];
  assert(ai.residentSkill(s, ai.residentActions(s), "nod", nod,
    (status, _, shown) => outcomes.push([status, shown])));
  advance(s, 12);
  paint(s);
  advance(s, 120);
  assert.deepEqual(outcomes, [["completed", true]]);
  assert(!s.house.arrival && !s.house.pair);
  const yes = "好，一起来。", follow = send(s, yes);
  const answer = await p.chat(follow.view, async (_, view) => {
    assert.equal(view.pending, "read_with");
    return { say: "我过来了。", motion: { answer: "accept" } };
  }, yes);
  assert(ai.answerTurn(s, follow, answer.motion, answer.id));
  assert(!ai.confirmCompany(s, true));
  advance(s, 22 * 30);
  const arrival = s.house.arrival;
  assert.equal(arrival.kind, "read");
  assert.equal(arrival.id, reply.id);
  for (const wrong of [{kind:"tea"}, {id:nod}, {id:answer.id}, {revision:before+1}])
    assert(!(await p.page.seat({ ...arrival, ...wrong })).ok);
  assert.equal(read().habitat.revision, before);
  assert((await p.page.seat(arrival)).ok);
  assert.equal(read().habitat.at, arrival.seat);
  assert(!(await p.page.seat(arrival)).ok);
  assert.equal(read().habitat.revision, before + 1);
  await r.tick(1);
  assert.equal(r.l.habitat.hand, null);
  assert.notEqual(r.l.activity, "reading");
  assert.deepEqual(progress(), initial);
  assert.equal(r.l.energy.meter(r.now).calls, 0);
  assert.deepEqual([r.rows(), p.offers], [[], []]);
}));
