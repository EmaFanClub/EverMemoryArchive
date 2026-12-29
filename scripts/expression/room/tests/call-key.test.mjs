import test from "node:test";
import assert from "node:assert/strict";
import { adjacent, page } from "./page-fixture.mjs";
import { residentLabel } from "../scene/label.mjs";
import { createRoomControls } from "../client/room-controls.mjs";
import * as ai from "../scene/entry.mjs";

test("E without Studio permits one reply without announcing a visit, sharing a seat or moving her", t => {
  const lines = [];
  const p = adjacent(t, {
    flags: ["data-together"],
    remark(line) { lines.push(line.say); return true; },
  });
  const { s } = p;
  const chat = { hidden: true };
  createRoomControls({
    $: () => ({}), canvas: new EventTarget(), chat, studio: false,
    read: () => ({ s, active: { ai }, ready: true }), sharedRoom: { contact: p.view },
  }).bind();
  const press = options => p.window.dispatchEvent(Object.assign(
    new Event("keydown", { cancelable: true }), { code: "KeyE", key: "e" }, options,
  ));
  const before = structuredClone({ me: s.p, her: s.a, seats: s.places.roles });
  p.view.frame();
  assert.match(p.status.textContent, /仅观察.*按 E/);
  chat.hidden = false;
  press();
  chat.hidden = true;
  press({ isComposing: true });
  press({ ctrlKey: true });
  assert.deepEqual(p.wire, []);
  press();
  press({ repeat: true });
  const [{ id }] = p.wire;
  assert(id);
  assert.deepEqual(p.wire, [{ type: "call", id, text: residentLabel + "？" }]);
  assert.match(p.notes.at(-1), /已呼唤/);
  const answer = { type: "offer", kind: "say", id: "1", text: "我在这里。", replyTo: id };
  p.receive(answer);
  p.receive({ ...answer, id: "2", text: "还有一句。" });
  p.view.frame();
  assert.deepEqual(lines, [answer.text]);
  assert.deepEqual(p.wire.slice(1).map(x => [x.type, x.id, x.shown]),
    [["result", "1", true], ["result", "2", false]]);
  assert.deepEqual({ me: s.p, her: s.a, seats: s.places.roles }, before);
  assert(!s.house.attention && !s.house.pair && !s.house.affection);
});

test("a new call replaces only its unanswered invitation, not the room conversation", t => {
  const lines = [];
  const p = page(t, { remark: line => { lines.push(line.say); return true; } });
  p.open();
  const { chat } = p.latest;
  const first = p.view.call();
  const second = p.view.call();
  assert.notEqual(first, second);
  const say = (id, text, permission) => p.receive({ type: "offer", kind: "say", id, text, ...permission });
  say("1", "上一声。", { replyTo: first });
  say("2", "一起坐吗？", { chat });
  say("3", "我在呀。", { replyTo: second });
  say("4", "再来一次。", { replyTo: second });
  assert.deepEqual(lines, ["一起坐吗？", "我在呀。"]);
  assert.deepEqual(p.wire.filter(x => x.type === "result").map(x => x.shown), [false, true, true, false]);
  assert.equal(p.latest.chat, chat);
});

test("losing the connection never replays a call or accepts an answer through the old page", t => {
  const lines = [];
  const p = page(t, {
    flags: ["data-studio-chat", "data-together"],
    remark: line => { lines.push(line.say); return true; },
  });
  p.watch();
  const old = p.links[0];
  const previous = p.view.call();
  old.disconnected("lost");
  assert.match(p.status.textContent, /未连接/);
  p.button("重新连接").onclick();
  p.watch();
  assert.equal(p.links.length, 2);
  assert.equal(p.wire.length, 1);
  const answer = { type: "offer", kind: "say", id: "1", text: "原来的回答。", replyTo: previous };
  old.receive(answer);
  assert.equal(p.wire.length, 1);
  p.receive(answer);
  assert.equal(p.wire.at(-1).shown, false);
  const current = p.view.call();
  p.receive({ ...answer, replyTo: current, id: "2", text: "重新叫我吧。" });
  assert.deepEqual(lines, ["重新叫我吧。"]);
  assert.equal(p.wire.at(-1).shown, true);
});
