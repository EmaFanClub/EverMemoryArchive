import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as flush } from "node:timers/promises";
import { withRoom, usage } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { watch } from "../../../../packages/ema/runtime/tests/fixture.mjs";
import { reduceFrame } from "../../../../packages/ema/runtime/hd0/frame.mjs";
import { readFrame } from "../server/resident.mjs";
import { residentIdentity } from "../server/identity.mjs";
import { dispatchStudio, studioBridge } from "../server/studio.mjs";
import { readTrajectory } from "../server/trajectory.mjs";
import { explain } from "../client/trajectory.mjs";
import { contactView } from "../client/contact.mjs";
import { conversation } from "../client/duplex.mjs";
import * as ai from "../scene/entry.mjs";
import { pose, tick } from "./room-fixture.mjs";
import { adjacent, browser } from "./page-fixture.mjs";
import { encounterPages } from "./encounter-pages.mjs";

test("from the actual sofa to the inspector: speech and a glance leave independent evidence", t =>
  withRoom(async r => {
    const latest = watch(r.l);
    const frame = readFrame(reduceFrame(latest(), true, r.now), true).value;
    const s = ai.initial();
    ai.liveStage(s);
    assert(ai.mergeHome(s, frame, ai.residentPose));
    const before = [r.l.activity, r.l.next, r.l.habitat.revision];
    const text = "给你留了位置。", privateNote = "不公开的小秘密。";
    const events = [], lines = [], offers = [];
    r.l.respond = async view => {
      events.push(view.event);
      await view.room("glance", { object: "visitor" }, () => {});
      return { usage, speech: text, note: privateNote };
    };
    const tab = browser(t, ["data-together", "data-studio-chat", "data-visit", "data-attune"]);
    const chat = conversation({ reply() {}, speak: (_, line) => lines.push(line), send: assert.fail });
    let open;
    const page = contactView({
      client: randomUUID(), current: () => ({ s, ai }), synced: () => s.house.revision === frame.habitat.revision,
      remark: chat.remark,
      connect({ client, connected, receive, disconnected }) {
        const peer = r.l.open({
          client, close: disconnected,
          send(message) { offers.push(message); receive(message); return true; },
        });
        open = connected;
        return { stream: randomUUID(), send(message) { peer.onEvent(message); return true; }, close: peer.close };
      },
    });
    open();
    page.frame();
    assert.deepEqual(events, []);
    assert.match(tab.status.textContent, /仅观察/);
    ai.perform(s, "mySofa");
    tick(s, 22 * 30);
    page.frame();
    await r.tick(0);
    await flush();
    assert.deepEqual(events, ["arrival"]);
    assert.deepEqual(lines, [text]);
    assert.deepEqual(offers.map(x => x.kind).sort(), ["glance", "say"]);
    function inspect() {
      const batch = r.batch();
      batch.rows[0].sense.name = privateNote;
      batch.rows[0].plan.note = privateNote;
      const projection = readTrajectory(batch);
      assert(!JSON.stringify(projection).includes(privateNote));
      return explain(projection.rows[0]);
    }
    assert.match(inspect().sense.join(), /邻座/);
    assert.match(inspect().attention.join(), /没有动作回执.*文字已完整显示/);
    tick(s, 15);
    const hit = pose(s).attention;
    assert.equal(String(hit), offers.find(x => x.kind === "glance").id);
    page.rendered(hit);
    await flush();
    assert.match(inspect().attention.join(), /已确认动作.*文字已完整显示/);
    assert.equal(r.rows().length, 1);
    assert.deepEqual([r.l.activity, r.l.next, r.l.habitat.revision], before);
    assert(!s.house.affection && !s.house.pair);
    assert(!JSON.stringify({ offers, lines, rows: r.rows() }).includes(privateNote));
    tab.focus(false);
  }));

test("a seat and a drink can finish out of order during a remark without acknowledging one another", async t => {
  const speech = Promise.withResolvers();
  const p = adjacent(t, { remark: () => speech.promise });
  const drink = p.view.use({ skill: "drink", serial: 3, revision: 2 });
  const cup = p.wire.at(-1);
  const sit = p.view.seat({ id: randomUUID(), seat: "sofaWindow", kind: "read", revision: 2 });
  const seat = p.wire.at(-1);
  assert.notEqual(seat.id, cup.id);
  assert.equal(cup.share, p.latest.share);
  assert.equal(seat.type, "seat");
  // The resident independently names a caption with the same number as our request.
  p.receive({ type: "offer", id: cup.id, kind: "say", text: "慢慢喝。", chat: p.latest.chat });
  p.receive({ type: "used", id: seat.id, ok: false, reason: "stale" });
  assert.deepEqual(await sit, { ok: false, reason: "stale" });
  assert(!p.wire.some(x => x.type === "result"));
  speech.resolve(true);
  await flush();
  assert.deepEqual(p.wire.at(-1), { type: "result", id: cup.id, shown: true });
  p.receive({ type: "used", id: cup.id, ok: true, serial: 4 });
  assert.deepEqual(await drink, { ok: true, serial: 4 });
});

test("a lost connection cannot retry a household change or confirm a later one", async t => {
  const p = adjacent(t);
  const old = p.links[0];
  const drink = () => p.view.use({ skill: "drink", serial: 3, revision: 2 });
  const interrupted = drink();
  const first = p.wire.at(-1);
  p.focus(false);
  assert.deepEqual(await interrupted, { ok: false, reason: "unconfirmed" });
  p.focus(true);
  p.open();
  assert.equal(p.wire.filter(x => x.type === "use").length, 1);
  const deliberate = drink();
  const next = p.wire.at(-1);
  assert.notEqual(next.share, first.share);
  old.receive({ type: "used", id: next.id, ok: true, serial: 4 });
  p.receive({ type: "used", id: first.id, ok: true, serial: 4 });
  p.receive({ type: "used", id: next.id, ok: false, reason: "stale" });
  assert.deepEqual(await deliberate, { ok: false, reason: "stale" });
});

function pairedPages(r, options) {
  const { link, openPage } = encounterPages({
    transport: r.l,
    subscribe: push => r.l.watch(raw => push(reduceFrame(raw, true, r.now))),
    ...options,
  });
  async function page() {
    const packets = [];
    const handle = await openPage(packet => packets.push(packet));
    return { ...handle, packets };
  }
  return { link, page };
}

for (const [objects, skill] of [[false, "lamp_dim"], [true, "sleep"]]) {
  test("a spectator cannot take over via a denied " + skill + " or a stale receipt", () => withRoom(async r => {
    const { link, page } = pairedPages(r, { objects, noticeVisit: true });
    const studio = studioBridge("fixture", { exchange: async () => ({ say: "收到。" }) });
    try {
      const first = await page(), next = await page();
      const original = link.page(first), spectator = link.page(next);
      assert.equal(first.client, next.client);
      assert.notEqual(first.stream, next.stream);
      assert.equal(link.page({ ...first, principal: "wrong" }), null);
      assert.equal(link.page({ ...first, client: randomUUID() }), null);
      assert.notEqual(original.client, spectator.client);
      const view = { type: "view", at: "near", chat: "one" };
      assert.equal(await first.send(1, view), 204);
      const owner = original.peer;
      assert.equal(await original.activate(), owner);
      const { habitat, home } = original.read();
      const revision = habitat.revision, turn = randomUUID();
      assert.equal(await next.send(2, view), 409);
      for (const frame of [
        { type: "seat", id: "1", request: { id: turn, seat: "sofaWindow", kind: "read", revision } },
        { type: "use", id: "1", turn }, { type: "result", id: "1", shown: true }, { type: "leave" },
      ]) assert.equal(await next.send(1, frame), 409);
      assert.equal(await next.send(1, { type: "use", id: "1", skill, revision, serial: home.rev }), 204);
      assert.deepEqual(next.packets.at(-1).frame, { type: "used", id: "1", ok: false, reason: "invalid" });
      let denied = 1;
      if (objects) for (const change of [{ serial: home.rev + 1 }, { revision: revision + 1 }, { skill: "drink" }]) {
        const id = String(++denied);
        const stale = { type: "use", id, skill: "lamp_dim", revision, serial: home.rev, ...change };
        assert.equal(await next.send(denied, stale), 204);
        assert.deepEqual(next.packets.at(-1).frame, { type: "used", id, ok: false, reason: "stale" });
      }
      const submit = extra => dispatchStudio({
        id: turn, client: spectator.client, words: "在吗？", confirm: true, revision,
        room: { v: 2, seat: "away", fish: "desk", activity: "free", phase: "solo", actions: ["nod"] }, ...extra,
      }, { studio, observer: spectator });
      assert.equal((await submit({ id: "a".repeat(36) })).reason, "invalid");
      assert.equal((await submit({ extra: true })).reason, "invalid");
      assert.equal((await submit({ client: original.client })).reason, "unsynced");
      assert.equal(spectator.peer, null);
      assert.equal(original.peer, owner);
      assert.equal(r.l.encounter.observe().offer("turn", "say", "听见了。"), true);
      assert.equal(first.packets.at(-1).frame.text, "听见了。");
      assert.equal(next.packets.filter(packet => packet.frame).length, denied);
      assert.equal((await submit()).ok, true);
      assert.equal(first.packets.at(-1).replaced, true);
      assert.equal(link.page(first), null);
      assert.equal(original.client, null);
      assert.equal(original.peer, null);
      assert.equal(original.read(), undefined);
      assert.equal(await original.activate(), null);
      assert.notEqual(spectator.peer.grants, owner.grants);
    } finally { studio.close(); link.close(); }
  }));
}

test("a book uses the paired stream, not a visit or a household grant, even while thinking", () => withRoom(async r => {
  const { link, page } = pairedPages(r);
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  let thinking;
  try {
    const first = await page(), next = await page();
    assert.equal(await first.send(1, { type: "call", id: "1", text: residentIdentity.label + "？" }), 204);
    const owner = link.page(first), spectator = link.page(next);
    const { revision, layout } = spectator.read().habitat;
    const move = { book: 0, source: "shelf", dest: "night", revision, layout };
    const use = { type: "use", id: "1", move };
    for (const bad of [{ skill: "drink" }, { move: { ...move, client: "other" } },
      { move: { ...move, source: "hand" } }, { move: { ...move, source: move.dest } }])
      assert.equal(await next.send(1, { ...use, ...bad }), 400);
    let seq = 0;
    for (const [change, reason] of [
      [{ revision: revision + 1 }, "stale"], [{ layout: layout + 1 }, "stale"],
      [{ source: "tray" }, "moved"], [{ book: 9, source: "table" }, "covered"],
      [{ book: 8, source: "table", dest: "shelf" }, "surface"],
    ]) {
      const id = String(++seq);
      assert.equal(await next.send(seq, { type: "use", id, move: { ...move, ...change } }), 204);
      assert.deepEqual(next.packets.at(-1).frame, { type: "used", id, ok: false, reason });
    }
    assert.equal(spectator.peer, null);
    assert(owner.peer && r.l.encounter.observe().call);
    assert.equal(r.l.habitat.layout, layout);
    r.l.respond = () => { started.resolve(); return finish.promise; };
    thinking = r.l.decide(r.now);
    await started.promise;
    assert.equal(spectator.read().status, "deciding");
    const id = String(++seq);
    assert.equal(await next.send(seq, { type: "use", id, move }), 204);
    await flush();
    assert.deepEqual(next.packets.at(-1).frame, { type: "used", id, ok: true, layout: layout + 1 });
    assert.deepEqual(r.l.habitat.bins.night, [0]);
    assert.equal(r.l.encounter.observe(), undefined);
    assert.equal(owner.peer, null);
    assert(first.packets.some(packet => packet.replaced));
    assert(!first.packets.some(packet => packet.frame));
    assert.deepEqual(first.packets.at(-1).public.habitat.bins.night, [0]);
    assert.equal(await next.send(seq, { type: "use", id, move }), 409);
    // The next spectator sees the committed pile, not the old cached layout.
    const third = await page();
    assert.equal(await third.send(1, { ...use, move: { ...move, book: 1, layout: layout + 1 } }), 204);
    assert.deepEqual(third.packets.at(-1).frame, { type: "used", id: "1", ok: false, reason: "full" });
    assert(spectator.peer && !link.page(third).peer);
  } finally {
    finish.resolve({ usage });
    await thinking;
    link.close();
  }
}));
