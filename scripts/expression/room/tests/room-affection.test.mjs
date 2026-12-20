import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { cleanView, cleanMotion } from "../scene/room-policy.mjs";
import { signalPacket, receipt } from "../server/contact.mjs";
import { contactView } from "../client/contact.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const controls = { hug: "抱抱我", pat: "摸摸我的头", kiss: "亲亲我的脸颊" };
function tick(s, n = 1) {
  for (let i = 0; i < n; i++) ai.step(s, { x: 0, z: 0 }, cfg, 1 / 30);
}
function until(s, p, seconds = 40) {
  for (let i = 0; i <= seconds * 30; i++) {
    if (p()) return;
    tick(s);
  }
  assert.fail(
    JSON.stringify({
      seconds,
      phase: s.house.affection?.phase,
      mode: s.mode,
      pat: s.pat?.phase,
      hug: s.hug?.phase,
    }),
  );
}
function room(at = "desk", enabled = true) {
  const s = ai.initial();
  ai.liveStage(s);
  const frame = {
    status: "ready",
    age: 0,
    seq: 1,
    activity: "resting",
    habitat: {
      v: 1,
      at,
      hand: null,
      revision: 2,
      layout: 0,
      vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] },
      version: null,
      page: null,
    },
  };
  assert(ai.mergeHome(s, frame, ai.residentPose));
  ai.setAffection(s, enabled);
  tick(s, 45);
  return s;
}
function send(s, words) {
  ai.commitVisitor(s, words);
  const t = ai.offerTurn(s);
  assert.deepEqual(cleanView(t.view, words), t.view);
  return t;
}
const reply = (s, turn, pair) => ai.answerTurn(s, turn, { skill: pair }, randomUUID());
for (const [kind, words] of Object.entries(controls)) {
  test("Studio: explicit " + kind + " needs a decision, one return then release", () => {
    const s = room("bed"),
      { x, z } = s.p;
    const decline = send(s, words);
    assert(decline.view.actions.includes(kind));
    assert(!s.house.affection);
    reply(s, decline, "decline");
    assert(!s.house.affection);
    assert(!reply(s, decline, kind));
    const t = send(s, words);
    assert(reply(s, t, kind));
    assert.equal(s.house.affection.kind, kind);
    assert(!reply(s, t, kind));
    until(s, () => s.house.affection?.contact);
    if (kind === "hug") assert(s.hug.response > 0.9);
    else assert.equal(s.pat.command, kind === "pat" ? "patMe" : "kissMe");
    until(s, () => !s.house.affection, 15);
    assert(!s.hug && !s.pat && !s.house.local);
    assert.equal(Math.round(100 * Math.hypot(s.p.x - x, s.p.z - z)), 0);
    assert(!ai.scopeFor(s));
    tick(s, 96 * 30);
    assert.equal(ai.scopeFor(s), "all");
  });
  test("Studio: voluntary " + kind + ", interrupt during contact, suppress offers", () => {
    const s = room(),
      t = send(s, "今天回来了");
    assert(!("offer" in t.view));
    assert(reply(s, t, kind));
    until(s, () => s.house.affection?.contact);
    ai.commitVisitor(s, "停");
    assert(s.house.touchStopped);
    until(s, () => !s.house.affection, 3);
    assert(!s.pat && !s.hug);
    tick(s, 105 * 30);
    assert(!send(s, "今天回来了").view.actions.includes(kind));
    const allowed = send(s, words);
    assert(!allowed.view.actions.includes(kind));
    reply(s, allowed, "decline");
    assert(!ai.scopeFor(s));
    send(s, "可以靠近了");
    assert.equal(ai.scopeFor(s), "all");
  });
  test("movement cancels the " + kind + " approach without a deferred replay", () => {
    const s = room();
    assert(reply(s, send(s, words), kind));
    tick(s, 4);
    ai.step(s, { x: 1, z: 0 }, cfg, 1 / 30);
    for (let i = 0; i < 30 * 24; i++) {
      tick(s);
      assert(!s.house.affection?.contact && !s.hug && !s.pat);
    }
    assert(!s.house.affection);
  });
}
test("no escalation, disabled, no dialogue-as-action or stale invitation", () => {
  for (const words of [
    "别抱我",
    "不要亲我",
    "「摸摸我的头」",
    "她说抱抱我",
    "我不想你过来",
    "不要摸我的头",
    "停",
    "她刚才亲我了",
  ]) {
    const s = room(),
      t = send(s, words);
    if(ai.stopWords(words))assert(!t.view.actions.includes("hug"));
    assert(!("offer" in t.view));
    assert(!reply(s, t, "join"));
    assert(!reply(s, t, "kiss"));
    assert(!s.house.affection);
  }
  const off = room("desk", false);
  assert(!send(off, "抱抱我").view.actions.includes("hug"));
  assert(!ai.beginAffection(off, "kiss"));
  const s = room(),
    t = send(s, "鱼鱼，你能抱抱我吗？");
  assert(t.view.actions.includes("hug"));
  assert(!cleanView({ ...t.view, offer: "kiss" }, "抱抱我"));
  assert(!cleanMotion(t.view, { pair: "kiss" }));
  ai.cancelAffection(s);
  assert(!reply(s, t, "hug"));
  assert(!s.house.affection);
});
test("sofa side hug: the guest responds after the approach, stays seated and may leave", () => {
  const s = room("sofaWindow");
  ai.perform(s, "mySofa");
  tick(s, 30 * 24);
  const seat = s.places.roles[0].slot;
  assert(reply(s, send(s, "抱抱我"), "hug"));
  until(s, () => s.house.affection?.weight > 0.2);
  assert.equal(s.house.affection.response, 0);
  until(s, () => s.house.affection?.contact);
  assert.equal(s.house.affection.response, 1);
  ai.cancelAffection(s);
  until(s, () => !s.house.affection, 2);
  assert.equal(s.places.roles[0].seat, "sofa");
  assert.equal(s.places.roles[0].slot, seat);
  assert(!s.house.local);
});
test("reading: the granted side hug preserves a book and cannot be triggered by speech", () => {
  const s = room();
  ai.perform(s,"mySofa");tick(s,22*30);ai.perform(s,"activity:task:0:read");
  tick(s, 30 * 26);
  const book = s.activities.actors[0].book;
  assert(book);
  const offer = send(s, "抱抱我");
  assert(offer.view.actions.includes("hug"));
  assert(!cleanView({...offer.view, seat:"bed"}, "抱抱我"));
  assert(!cleanMotion(offer.view, {pair:"kiss"}));
  assert(reply(s, offer, "hug"));
  until(s,()=>s.house.affection?.contact);
  assert(s.house.affection.side && !s.hug);
  assert.equal(s.activities.actors[0].book,book);
  assert.equal(s.places.roles[0].seat,"sofa");
  until(s,()=>!s.house.affection);
  tick(s,96*30);
  const silent=send(s,"你好");assert(silent.view.actions.includes("hug"));assert(!reply(s,silent,undefined));
  assert(reply(s, send(s, "摸摸我的头"), "pat"));
  until(s, () => s.house.affection?.contact);
  ai.commitVisitor(s, "先松开");
  until(s, () => !s.house.affection, 3);
  assert.equal(s.activities.actors[0].book, book);
});
test("scheduled near decision, not proximity itself; stop in flight or stale receipt wins", async (t) => {
  const previous = globalThis.document;
  globalThis.document = { hidden: false, querySelector: () => null };
  t.after(() => {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
  });
  for (const mode of ["ok", "wait", "withdraw", "stale", "stay"]) {
    const s = room("sofaInner");
    ai.perform(s, "mySofa");
    tick(s, 24 * 30);
    const id = randomUUID(),
      sent = [];
    let clock = 0,
      finish;
    const api = (_, data) => {
      const p = signalPacket(id, data);
      sent.push(p);
      return new Promise((res) => {
        finish = () =>
          res(
            mode === "wait"
              ? { ok: true }
              : receipt(
                  {
                    ok: true,
                    id: 4,
                    revision: 2,
                    remaining: mode === "stale" ? 0 : 3400,
                    cue: p.cue,
                    focus: mode === "stay" ? "stay" : "listen",
                    touch: "hug",
                  },
                  p,
                ),
          );
      });
    };
    const v = contactView(
      api,
      () => ({ s, ai }),
      () => 2,
      () => {},
      () => clock,
    );
    v.tick();
    clock = 1000;
    v.tick();
    assert.deepEqual(sent, [
      {
        op: "near",
        client: id,
        cue: "beside",
        revision: 2,
        visitor: { seat: "sofa", activity: "sit" },
        touch: "all",
      },
    ]);
    assert(!s.house.affection);
    if (mode === "withdraw") ai.cancelAffection(s);
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(!!s.house.affection, mode === "ok");
    if (mode === "ok") assert.equal(s.house.affection.source, "resident");
  }
});
test("voice only, busy reading and unrelated callers cannot widen the grant", () => {
  const id = randomUUID(),
    input = {
      op: "call",
      cue: "voice",
      revision: 8,
      confirm: true,
      visitor: { seat: "bed", activity: "read", text: "ignored" },
      touch: "all",
    };
  const packet = signalPacket(id, input);
  assert(!packet.touch && !packet.visitor);
  const near = signalPacket(id, { ...input, cue: "beside" });
  assert(!near.touch);
  assert.deepEqual(near.visitor, { seat: "bed", activity: "read" });
  const x = {
    ok: true,
    id: 9,
    revision: 8,
    remaining: 2345,
    focus: "listen",
    cue: "beside",
    touch: "hug",
  };
  assert(!receipt(x, { ...near, touch: "gentle" }).touch);
  assert.equal(receipt({ ...x, touch: "pat" }, { ...near, touch: "gentle" }).touch, "pat");
});
