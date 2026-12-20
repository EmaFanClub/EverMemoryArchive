import {deliverTurn} from "../../../../packages/ema/src/turn-delivery.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { V, arm, rot } from "../rig/math.mjs";
import { sharedBook } from "../rig/shared-book.mjs";
import { roomGesture } from "../rig/room-gesture.mjs";
import { arrivals } from "../server/room-arrival.mjs";
import { signalPacket } from "../server/contact.mjs";
import { studioBridge } from "../server/studio.mjs";
import { stereo } from "../scene/stereo.mjs";
import { recordState } from "../scene/vinyl.mjs";
import { cleanView, cleanMotion } from "../scene/room-policy.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const stay = { x: 0, z: 0 };

function visit(at = "desk", reading = true) {
  const s = ai.initial();
  ai.liveStage(s);
  const f = {
    status: "ready",
    activity: "resting",
    age: 1,
    seq: 100,
    habitat: {
      v: 1,
      at,
      hand: null,
      revision: 1,
      layout: 0,
      vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] },
      version: null,
      page: null,
    },
  };
  assert(ai.mergeHome(s, f, ai.residentPose));
  const tick = (n, input = stay) => {
    for (let i = 0; i < n * 30; i++) ai.step(s, input, cfg, 1 / 30);
  };
  function submit(text) {
    ai.commitVisitor(s, text);
    return ai.offerTurn(s);
  }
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
test("only a fresh explicit invitation plus an independent response can move her", () => {
  const { s, submit, tick, book, me } = visit();
  for (const text of [
    "一起看电影吗？",
    "“一起看吗”",
    "先不要一起看",
    "好呀",
    "你说一起看吗是什么意思？",
  ]) {
    const t = submit(text);
    assert(!("offer" in t.view));
    assert(!ai.answerTurn(s, t, { pair: "join" }));
  }
  assert(ai.answerTurn(s, submit("一起看吗"), { skill:"tilt" }));
  tick(3);
  assert.equal(s.places.roles[1].seat, "desk");
  assert(!s.house.pair);
  const stale = submit("一起看吗");
  submit("等一下");
  assert(!ai.answerTurn(s, stale, { skill: "read_with" }));
  assert(ai.answerTurn(s, submit("你也在看书吗"), { skill:"invite" }));
  assert(!s.house.pair);
  const consent = submit("好呀");
  assert(consent.view.actions.includes("read_with"));
  assert(!ai.answerTurn(s,consent,{skill:"read_with"}));
  assert(!s.house.pair);assert(ai.confirmCompany(s,true));
  assert(!ai.answerTurn(s, consent, { pair: "join" }));
  tick(1);
  submit("停一下");
  tick(1);
  assert(!s.house.pair && !s.activities.shared && !s.house.arrival);
  assert.equal(me.book, book);
  const late = submit("一起读吗");
  tick(61);
  assert(!ai.answerTurn(s, late, { skill: "read_with" }));
});
test("movement, withdrawal and a changed room invalidate a joint visit", () => {
  const { s, f, submit, me, tick, book } = visit();
  assert(!ai.answerTurn(s,submit("一起看吗"),{skill:"read_with"}));assert(ai.confirmCompany(s,true));
  tick(1, { x: -1, z: 0 });
  assert(!s.house.pair && !s.house.arrival);
  assert.equal(book, me.book);
  const v = visit();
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
test("minimal visitor metadata and one-use server arrival witness", async () => {
  const { s, f, submit } = visit();
  const client = randomUUID(),
    id = randomUUID(),
    who = ai.surroundings(s);
  const packet = { op: "near", revision: 1, cue: "near", visitor: { ...who, draft: "x", page: 8 } };
  assert.deepEqual(signalPacket(client, packet).visitor, { seat: "sofa", activity: "read" });
  assert(!signalPacket(client, { ...packet, op: "call", cue: "voice", confirm: true }).visitor);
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
  let now = 0;
  const gate = arrivals(() => now),
    request = { ...x, revision: 1 };
  const arrival = { client, id, kind: "read", seat: "sofaWindow", revision: 1 };
  assert(!gate.consume(arrival, f));
  gate.remember(request, y, f);
  assert(!gate.consume({ ...arrival, kind: "tea" }, f));
  assert(!gate.consume({ ...arrival, client: randomUUID() }, f));
  assert.equal(gate.consume(arrival, f).op, "seated");
  assert(!gate.consume(arrival, f));
  gate.remember(request, y, f);
  now += 65000;
  assert(!gate.consume(arrival, f));
});

test("boot + duplex + Studio: typing only, no E or speech, no stale second invite", async () => {
  const { s, f, tick, me } = visit("bed", false);
  const boot = readFileSync(new URL("../client/boot.mjs", import.meta.url), "utf8");
  const code = boot.slice(
    boot.indexOf("const turns = new Map();"),
    boot.indexOf("async function submit()"),
  );
  const { conversation } = await import("../client/duplex.mjs");
  const client = randomUUID(),
    msg = { value: "", focus() {} };
  const packets = [],
    echo = [],
    queue = [];
  let delay;
  const bridge = studioBridge("offline", {
    exchange: async (text, room) => {
      const next = queue.shift();
      if (next?.late)
        await new Promise((resolve) => {
          delay = resolve;
        });
      return next;
    },
  });
  const gate = arrivals(),
    stub = () => {};
  const api = async (key, data) => {
    assert.equal(key, "studio-chat");
    const { revision, ...request } = { ...data, client };
    packets.push(request);
    const result = await bridge.send(request);
    gate.remember({ ...request, revision }, result, f);
    return result;
  };
  const offers = [];
  const args = {
    bar: { back: stub, invite(ask, label, choices) { offers.push({ask,label,choices}); } },
    s,
    api,
    active: { ai },
    mount:{},studioTurn:(api,payload)=>api("studio-chat",payload),interruptStudioView:()=>{},deliverTurn, conversation,
    sharedRoom: { synced: () => true },
    msg,
    residentLabel:"鱼鱼",hd0Labels:{read_with:"邀请共读"},waitingInvite:null,setTimeout:stub,outdated:false,
    document: { documentElement:{dataset:{}}, hidden: false, createElement: () => ({remove:stub,append:stub}) },
    output: {
      epoch: 0,
      stop: stub,
      play() {
        assert.fail("voice");
      },
    },
    chat: { hidden: false },
    resetSize: stub,
    notice: stub,
    now: () => s.now,
    clamp: (x) => x,
    $: () => ({}),
    log: (from, text) => {
      echo.push(from);
      return { append: stub, remove: stub };
    },
  };
  const send = Function(
    ...Object.keys(args),
    "let dialogue,lastSpeech;{" + code + ";return submitStudio;",
  )(...Object.values(args));
  const enter = async (value) => {
    msg.value = value;
    send();
    await new Promise((resolve) => setImmediate(resolve));
  };
  queue.push({ say: "收到。" });
  await enter("我想在沙发上看书。");
  tick(3);
  assert(!me.book);ai.perform(s,"activity:task:0:read");tick(4);
  assert(me.book);
  assert(!s.house.local);
  queue.push({ say: "等一下。", motion: {skill:"read_with"}, late: true }, { say: "好的。" });
  await enter("一起看吗？");
  await enter("先别过来");
  delay();
  await new Promise((resolve) => setImmediate(resolve));
  tick(3);
  assert(!s.house.pair);
  assert.equal(s.places.roles[1].seat, "bed");
  queue.push({ say: "好呀。", motion: {skill:"read_with"} });
  await enter("鱼鱼，要不要和我一起看呀？");
  assert(!s.house.pair&&s.house.ask);
  assert.equal(offers.length,1);
  assert.equal(offers[0].ask,s.house.ask);
  assert.equal(offers[0].label,"邀请共读");
  assert.deepEqual(offers[0].choices.map(([text])=>text),["一起","先不了"]);
  assert.equal(offers[0].choices[0][1](),"已接受");
  tick(24);
  assert.equal(packets.length, 4);
  assert.equal(echo.length, 8);
  assert.deepEqual(packets.at(-1).room, {
    seat: "sofa",
    activity: "read",
    fish: "bed",
    phase: "solo",
    v:2,actions:packets.at(-1).room.actions,
  });
  assert.equal(s.house.pair.phase, "joined");
  const arrival = { ...s.house.arrival, client };
  const ack = gate.consume(arrival, f);
  assert.equal(ack.op, "seated");
  assert.equal(ack.kind, "read");
  assert(!gate.consume(arrival, f));
  ai.perform(s, "release");
  tick(1);
  assert(!s.house.local && !s.house.pair && me.book);
  bridge.close();
});
