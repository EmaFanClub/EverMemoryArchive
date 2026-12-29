import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import * as ai from "../scene/entry.mjs";
import { cleanView, cleanMotion } from "../scene/room-policy.mjs";
import { page } from "./page-fixture.mjs";
import { checkEmbrace, paint, pose, room, tick, until, send, reply } from "./room-fixture.mjs";

const controls = { hug: "抱抱我", pat: "摸摸我的头", kiss: "亲亲我的脸颊" };
for (const [kind, words] of Object.entries(controls)) {
  test("Studio: explicit " + kind + " needs a decision, one return then release", () => {
    const s = room("bed"),
      { x, z } = s.p;
    const decline = send(s, words);
    assert(decline.view.actions.includes(kind));
    assert(!s.house.affection);
    assert(!ai.answerTurn(s, decline, undefined));
    assert.equal(decline.port.receipt.stage, "skipped");
    assert(!s.house.affection);
    assert(!reply(s, decline, kind));
    const t = send(s, words);
    assert(reply(s, t, kind));
    assert.equal(s.house.affection.kind, kind);
    assert(!reply(s, t, kind));
    until(s, () => s.house.affection?.contact);
    assert.equal(t.port.receipt.stage, "contact");
    const shot = paint(s);
    assert.equal(shot.touch, s.house.affection);
    if (kind === "hug") {
      assert(s.hug.response > 0.9);
      checkEmbrace(s, 2);
    } else {
      assert.equal(s.pat.command, kind === "pat" ? "patMe" : "kissMe");
      if (kind === "pat") assert(shot.contact.hand > .95 && shot.contact.j === 1);
      else assert(shot.kiss.lip.distanceTo(shot.kiss.mark) < .005 && shot.kiss.j === 1);
    }
    until(s, () => !s.house.affection, 15);
    assert.equal(t.port.receipt.stage, "completed");
    assert(!s.hug && !s.pat && !s.house.local);
    assert.equal(Math.round(100 * Math.hypot(s.p.x - x, s.p.z - z)), 0);
    assert(ai.residentActions(s).includes(kind), "release frees the body, not a timer");
    assert(!reply(s, t, kind), "a fresh action still needs a new choice");
  });
  test("Studio: voluntary " + kind + ", interrupt during contact, suppress offers", () => {
    const s = room(),
      t = send(s, "今天回来了");
    assert(!("offer" in t.view));
    assert(reply(s, t, kind));
    until(s, () => s.house.affection?.contact);
    assert.equal(paint(s).touch, s.house.affection);
    ai.commitVisitor(s, "停");
    assert(s.house.touchStopped);
    until(s, () => !s.house.affection, 3);
    assert.equal(t.port.receipt.stage, "cancelled");
    assert(!s.pat && !s.hug);
    assert(!send(s, "今天回来了").view.actions.includes(kind));
    const blocked = send(s, words);
    assert(!blocked.view.actions.includes(kind));
    assert(!reply(s, blocked, kind));
    assert(send(s, "可以靠近了").view.actions.includes(kind));
    assert(!s.house.affection, "restoring permission is not another action");
  });
  test("movement cancels the " + kind + " approach without a deferred replay", () => {
    const s = room(), t = send(s, words);
    assert(reply(s, t, kind));
    tick(s, 4);
    tick(s, 1, { x: 1, z: 0 });
    for (let i = 0; i < 30 * 24; i++) {
      tick(s);
      assert(!s.house.affection?.contact && !s.hug && !s.pat);
    }
    assert(!s.house.affection);
    assert.equal(t.port.receipt.stage, "cancelled");
  });
}
test("no escalation, disabled, no dialogue-as-action or stale invitation", () => {
  for (const words of [
    "别抱我", "不要亲我", "我不想你过来", "不要摸我的头", "我不想被碰", "请不要抱我", "先停", "停",
  ]) {
    const s = room(), t = send(s, words);
    assert(!Object.keys(controls).some(kind => t.view.actions.includes(kind)));
    assert(!reply(s, t, "kiss"));
    assert(!s.house.affection);
  }
  const open = room(), paused = room();
  ai.commitVisitor(paused, "停");
  for (const words of [
    "「摸摸我的头」", "她说抱抱我", "她刚才亲我了", "她说「别抱我」", "要不要过来？", "你能不能抱我？", "可不可以抱我",
  ]) {
    const t = send(open, words);
    assert(!("offer" in t.view));
    assert(t.view.actions.includes("hug"), "a question or quotation is not a refusal: " + words);
    assert(!ai.answerTurn(open, t, undefined));
    assert(!send(paused, words).view.actions.includes("hug"), "only an explicit restoration reopens touch");
    assert(!open.house.affection && !paused.house.affection);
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
  const t = send(s, "抱抱我");
  assert(reply(s, t, "hug"));
  until(s, () => s.house.affection?.weight > 0.2);
  assert.equal(s.house.affection.response, 0);
  assert(!paint(s).touch);
  until(s, () => s.house.affection?.contact);
  assert.equal(s.house.affection.response, 1);
  assert.equal(paint(s).touch, s.house.affection);
  checkEmbrace(s, 1);
  ai.cancelAffection(s);
  until(s, () => !s.house.affection, 2);
  assert.equal(t.port.receipt.stage, "cancelled");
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
  assert.equal(paint(s).touch, s.house.affection);
  assert.equal(s.activities.actors[0].book,book);
  assert.equal(s.places.roles[0].seat,"sofa");
  until(s,()=>!s.house.affection);
  assert.equal(offer.port.receipt.stage, "completed");
  const silent = send(s, "你好");
  assert(silent.view.actions.includes("hug"));
  assert(!ai.answerTurn(s, silent, undefined));
  assert(reply(s, send(s, "摸摸我的头"), "pat"));
  until(s, () => s.house.affection?.contact);
  assert.equal(paint(s).touch, s.house.affection);
  ai.commitVisitor(s, "先松开");
  until(s, () => !s.house.affection, 3);
  assert.equal(s.activities.actors[0].book, book);
});
for (const mode of ["shown", "unpainted", "withdraw", "blur"]) {
  test("shared sofa: contact then " + mode, async t => {
    const s = room("sofaInner");
    ai.perform(s, "mySofa");
    tick(s, 24 * 30);
    const p = page(t, { s });
    p.open();
    const seat = s.places.roles[0].slot;
    const results = () => p.wire.filter(event => event.type === "result");
    const offer = { type: "offer", kind: "hug", id: "1", permit: p.latest.actions.hug };
    assert.equal(p.latest.at, "seat");
    assert(offer.permit);
    assert(!s.house.affection, "an adjacent seat is not a decision");
    p.receive(offer);
    assert.equal(s.house.affection?.source, "resident");
    assert(!p.paint().touch, "the approach is not the hug");
    until(s, () => s.house.affection?.contact, 20, p.view.frame);
    const shot = mode === "unpainted" ? pose(s) : p.paint();
    assert.equal(shot.touch, s.house.affection, "the rig solved the same embrace");
    checkEmbrace(s, 1);
    await setImmediate();
    assert.deepEqual(results(), [], "touch is not completion");
    if (mode === "withdraw") ai.commitVisitor(s, "停");
    if (mode === "blur") p.focus(false);
    until(s, () => !s.house.affection, 15, p.view.frame);
    if (mode === "blur") {
      p.focus(true);
      p.open();
    }
    p.paint();
    ai.presentedSkill(s, shot); // A late frame cannot confirm the old action.
    await setImmediate();
    const expected = mode === "blur" ? [] : [["1", mode === "shown"]];
    assert.deepEqual(results().map(r => [r.id, r.shown]), expected);
    if (mode === "withdraw") assert.equal(results()[0].reason, "cancelled");
    if (mode === "unpainted") assert.equal(results()[0].reason, "failed");
    if (mode !== "blur") p.receive(offer);
    tick(s, 45);
    p.paint();
    await setImmediate();
    assert(!s.house.affection && !s.hug);
    assert.equal(s.places.roles[0].slot, seat);
    assert.equal(results().length, expected.length);
  });
}

test("sitting on the bed withdraws a standing hug, not the visitor's chat", async t => {
  const s = room("bed"), lines = [];
  const p = page(t, { s, remark: line => { lines.push(line.say); return true; } });
  p.open();
  const standing = p.latest;
  assert(standing.actions.hug);
  ai.perform(s, "myBedSeat");
  tick(s, 24 * 30);
  p.view.frame();
  assert.equal(s.places.roles[0].seat, "bed");
  assert.equal(ai.scopeFor(s), "gentle");
  assert(p.latest.actions.pat && !p.latest.actions.hug);
  assert.equal(p.latest.chat, standing.chat);
  p.receive({ type: "offer", kind: "hug", id: "1", permit: standing.actions.hug });
  p.receive({ type: "offer", kind: "hug", id: "2", permit: p.latest.actions.pat });
  p.receive({ type: "offer", kind: "say", id: "3", text: "在这里。", chat: standing.chat });
  await setImmediate();
  assert.deepEqual(lines, ["在这里。"]);
  assert.deepEqual(p.wire.filter(e => e.type === "result").map(e => [e.id, e.shown]),
    [["1", false], ["2", false], ["3", true]]);
  assert(!s.house.affection && !s.pat && !s.hug);
});

test("revoking and restoring physical permission does not revive an earlier decision", async t => {
  const s = room("bed"), p = page(t, { s });
  p.open();
  const { hug } = p.latest.actions;
  assert(hug);
  ai.setAffection(s, false);
  p.view.frame();
  assert(!p.latest.actions.hug);
  ai.setAffection(s, true);
  p.view.frame();
  assert(p.latest.actions.hug && p.latest.actions.hug !== hug);
  p.receive({ type: "offer", kind: "hug", id: "1", permit: hug });
  await setImmediate();
  assert(!s.house.affection);
  assert.deepEqual(p.wire.at(-1), { type: "result", id: "1", shown: false, reason: "rejected" });
});
