import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import * as ai from "../scene/entry.mjs";
import { cleanView, cleanMotion } from "../scene/room-policy.mjs";
import { signalPacket, receipt } from "../server/contact.mjs";
import { contactView } from "../client/contact.mjs";
import { room, tick, until, send, reply } from "./room-fixture.mjs";

const controls = { hug: "抱抱我", pat: "摸摸我的头", kiss: "亲亲我的脸颊" };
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
    tick(s, 1, { x: 1, z: 0 });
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
  assert.equal(ai.scopeFor(s), "gentle");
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
  const changedInFlight = ["typing", "seat", "permission", "listen"];
  const noTurn = {
    stay: { touch: "hug" },
    expired: { touch: "hug", actionRemaining: 0 },
    hug: { touch: "hug", remaining: 0, actionRemaining: 2200 },
    stand: { skill: "stand", remaining: 0, actionRemaining: 2200 },
  };
  for (const mode of ["ok", "wait", "withdraw", "stale", ...Object.keys(noTurn), ...changedInFlight]) {
    const s = room("sofaInner");
    if (mode === "stand") ai.setWorldObjects(s, true);
    ai.perform(s, "mySofa");
    tick(s, 24 * 30);
    const id = randomUUID(), sent = [], lines = [], reply = Promise.withResolvers();
    let clock = 0;
    const api = async (_, data) => {
      const p = signalPacket(id, data);
      sent.push(p);
      // Later observations can finish before the first one. They have no second decision.
      if (sent.length > 1) return { ok: true };
      await reply.promise;
      if (mode === "wait") return { ok: true };
      return receipt({
        ok: true, id: 4, revision: 2, cue: p.cue,
        remaining: mode === "stale" ? 0 : 3400,
        remark: "在这边。",
        ...(noTurn[mode] ? { focus: "stay", ...noTurn[mode] } :
          { focus: "listen", touch: mode === "listen" ? undefined : "hug" }),
      }, p);
    };
    const v = contactView(
      api,
      () => ({ s, ai }),
      () => 2,
      () => {},
      () => clock,
      undefined, null, line => lines.push(line.say),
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
        receive: true,
        touch: "all",
        ...(mode === "stand" ? { localV2: ai.localMask(s) } : {}),
      },
    ]);
    assert(!s.house.affection);
    if (mode === "withdraw") ai.cancelAffection(s);
    // Restoring the same values cannot revive an interrupted offer.
    if (changedInFlight.includes(mode)) {
      for (const changed of [true, false]) {
        if (mode === "typing") s.house.chatPending = changed;
        if (mode === "seat" || mode === "listen") s.places.roles[0].seat = changed ? "desk" : "sofa";
        if (mode === "permission") ai.setAffection(s, !changed);
        v.tick();
      }
    }
    reply.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    if (noTurn[mode]) {
      assert(!s.house.attention, mode);
      await v.rendered(4);
      assert.deepEqual(sent.map(p => p.op), ["near"], mode);
      if (mode === "stand") {
        tick(s, 30 * 45);
        assert(!s.places.roles[1].seat);
      }
    }
    assert.equal(!!s.house.affection, mode === "ok" || mode === "hug", mode);
    if (mode === "ok" || mode === "hug") {
      assert.equal(s.house.affection.source, "resident");
      assert.deepEqual(lines, ["在这边。"]);
    }
    if (changedInFlight.includes(mode)) {
      // A revoked hug is not a glance. Only an independent listen follows the same visitor.
      assert.deepEqual(lines, mode === "typing" ? [] : ["在这边。"], mode);
      assert.equal(s.house.attention?.kind, mode === "listen" ? "listen" : undefined, mode);
      v.rendered(4);
      if (mode === "typing" || mode === "permission") {
        assert.deepEqual(sent.map(p => p.op), ["near", "near", "near"]);
        assert.deepEqual(sent.map(p => p.touch), ["all", undefined, "all"]);
        assert.equal(sent[1].receive, mode === "typing" ? undefined : true);
      } else assert.deepEqual(sent.map(p => p.op), mode === "listen" ? ["near", "shown"] : ["near"], mode);
    }
  }
});
test("voice has no touch grant and a bedside reply cannot widen the visitor's grant", () => {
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
  assert(!signalPacket(id, { ...input, cue: "beside" }).touch);
  const bedside = { ...input, cue: "beside", touch: "gentle" };
  const call = signalPacket(id, bedside);
  assert.equal(call.touch, "gentle");
  assert.deepEqual(call.visitor, { seat: "bed", activity: "read" });
  const x = {
    ok: true,
    id: 9,
    revision: 8,
    remaining: 2345,
    focus: "listen",
    cue: "beside",
    touch: "hug",
  };
  assert(!receipt(x, call).touch);
  const pat = { ...x, touch: "pat" };
  assert.equal(receipt(pat, call).touch, "pat");
  const busy = signalPacket(id, { ...bedside, op: "near", ambient: false });
  assert.deepEqual(busy, { ...call, op: "near", ambient: false });
  assert.equal(receipt(pat, busy).touch, undefined);
});
