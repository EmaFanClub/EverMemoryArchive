import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { conversation } from "../client/duplex.mjs";
import { mergeHome, residentPose } from "../scene/entry.mjs";
import { pose, roomFrame, tick } from "./room-fixture.mjs";
import { adjacent } from "./page-fixture.mjs";

const results = p => p.wire.filter(x => x.type === "result");

test("a call's answer and a glance finish independently, once, and only after each is visible", async t => {
  const words = "我在看书。你也想听吗？";
  const visible = [], clips = [];
  const chat = conversation({
    reply() {}, interrupt() {}, send: assert.fail,
    speak: (_, text) => visible.push(text),
    play: (_, sync) => { clips.push(sync); return true; },
  });
  const p = adjacent(t, { remark: chat.remark });
  const replyTo = p.view.call();
  p.receive({ type: "offer", kind: "say", id: "1", text: words, replyTo, voice: true });
  const look = { type: "offer", kind: "glance", id: "2", permit: p.latest.actions.glance };
  p.receive(look);
  assert.deepEqual(visible, ["我在看书。"]);
  assert.equal(pose(p.s).attention, null);
  p.view.rendered(1);
  await flush();
  assert.deepEqual(results(p), []);
  tick(p.s, 15);
  const hit = pose(p.s).attention;
  assert.equal(hit, 2);
  await flush();
  assert.deepEqual(results(p), [], "solving a pose does not present it");
  p.view.rendered(hit);
  p.view.rendered(hit);
  p.receive(look);
  await flush();
  assert.deepEqual(results(p), [{ type: "result", id: "2", shown: true }]);
  assert.equal(clips.length, 1);
  clips[0].ended();
  clips[0].ended();
  await flush();
  assert.equal(visible.join(""), words);
  assert.deepEqual(results(p).map(x => [x.id, x.shown]), [["2", true], ["1", true]]);
});

for (const moved of [false,true]) {
  test("a listening pose follows the actual place, not a revision: moved=" + moved, async t => {
    const p = adjacent(t);
    const permit = p.latest.actions.listen;
    p.receive({ type: "offer", kind: "listen", id: "1", permit });
    tick(p.s, 21);
    const pending = pose(p.s).attention;
    assert.equal(pending, 1);
    const update = roomFrame(moved ? "desk" : "sofaWindow");
    update.habitat.revision = p.s.house.revision + 1;
    assert(mergeHome(p.s, update, residentPose));
    p.view.frame();
    if (moved) {
      assert(!p.s.house.attention);
      p.view.rendered(pending);
    } else {
      assert.equal(p.latest.actions.listen, permit);
      assert.equal(p.paint().attention, 1);
    }
    await flush();
    assert.deepEqual(results(p).map(x => [x.id, x.shown]), [["1", !moved]]);
  });
}

test("a pose prepared before a visitor switches off actions is not a visible turn", async t => {
  const p = adjacent(t);
  p.receive({ type: "offer", kind: "listen", id: "1", permit: p.latest.actions.listen });
  assert.equal(p.s.house.attention.kind, "listen");
  tick(p.s, 21);
  const late = pose(p.s).attention;
  assert.equal(late, 1);
  p.toggle("允许主动动作");
  assert(!p.s.house.attention);
  assert.equal(pose(p.s).attention, null);
  p.toggle("允许主动动作");
  p.view.rendered(late);
  await flush();
  assert.deepEqual(results(p).map(x => [x.id, x.shown]), [["1", false]]);
});

for (const cut of ["called again", "hidden", "write refused"]) {
  test("an unfinished answer never acquires a caption receipt from late playback: " + cut, async t => {
    let audio;
    const visible = [];
    const chat = conversation({
      reply() {}, interrupt() {}, send: assert.fail,
      play(_, sync) { audio = sync; return true; },
      speak(_, text) {
        if (cut === "write refused" && visible.length) return false;
        visible.push(text);
      },
    });
    const p = adjacent(t, { remark: chat.remark });
    const replyTo = p.view.call();
    p.receive({ type: "offer", kind: "say", id: "1", text: "我在看书。你也想听吗？", replyTo, voice: true });
    assert.deepEqual(visible, ["我在看书。"]);
    const next = cut === "called again" ? p.view.call() : undefined;
    if (cut === "hidden") p.hide(true);
    audio.ended();
    await flush();
    assert.deepEqual(visible, ["我在看书。"]);
    assert.deepEqual(results(p).map(x => x.shown), cut === "hidden" ? [] : [false]);
    if (cut === "called again") {
      assert(next && next !== replyTo);
      p.receive({ type: "offer", kind: "say", id: "2", text: "怎么啦？", replyTo: next });
      await flush();
      assert.deepEqual(visible, ["我在看书。", "怎么啦？"]);
      assert.deepEqual(results(p).map(x => [x.id, x.shown]), [["1", false], ["2", true]]);
    }
  });
}
