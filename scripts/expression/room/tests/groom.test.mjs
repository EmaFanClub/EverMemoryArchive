import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  activitySnapshot,
  activityRequest,
  groomSnapshot,
  nightSnapshot,
  activeActivities,
} from "../scene/entry.mjs";
import { nightControls } from "../scene/night-bar.mjs";
import { nightStage } from "../rig/night.mjs";
import { stages } from "../scene/groom-plan.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
function make() {
  const s = initial(),
    get = (j) => nightSnapshot(s)?.people[j],
    send = (cmd) => perform(s, cmd);
  const until = (ok, check = () => {}) => {
    for (let n = 0; n < 3600; n++) {
      step(s, { x: 0, z: 0 }, cfg, 1 / 30);
      check();
      if (ok()) return;
    }
    assert.fail(
      JSON.stringify([
        nightSnapshot(s),
        s.activities?.note,
        s.groomed,
        s.places?.roles.map((r) => [r.phase, r.want]),
      ]),
    );
  };
  return { s, get, send, until };
}
for (const j of [0, 1]) {
  const peer = 1 - j;
  test("washstand " + j + ": bedtime, gentle wake, different sleeper keeps clock", () => {
    const { s, get, send, until } = make();
    send("activity:task:" + peer + ":sleep");
    until(() => get(peer)?.asleep);
    const first = get(peer);
    for (const kind of ["bedtime", "morning"]) {
      const route = "activity:groom:" + j + ":" + kind;
      assert(nightControls(s, j).items.some((i) => "activity:" + i.key === route));
      send(route);
      const steps = new Set(),
        wet = new Set();
      until(
        () => (kind === "bedtime" ? get(j)?.asleep : !get(j)),
        () => {
          const a = get(j);
          assert(get(peer).asleep && get(peer).serial === first.serial);
          if (a?.id !== "groom" || a.phase !== "doing") return;
          steps.add(a.step);
          if (a.flow) wet.add(a.step);
          assert.equal(activitySnapshot(s).place, "洗手台");
          assert.equal(nightStage(s).shower, null);
          const state = activeActivities(s);
          assert.equal(state.locations[j], "vanity");
          assert.equal(state.active.filter((x) => x.resources.includes("room.vanity")).length, 1);
          send(route);
          assert.equal(get(j).serial, a.serial);
        },
      );
      assert.deepEqual(
        [...steps],
        stages.map(([id]) => id),
      );
      assert.deepEqual([...wet], ["fill", "face"]);
      assert.equal(groomSnapshot(s).owner, -1);
      assert.equal(groomSnapshot(s).last[j].kind, kind);
    }
    assert(get(peer).elapsed > first.elapsed + 50);
  });
  test("washstand " + j + ": two requests, one basin, no forced shared activity", () => {
    const { s, get, send, until } = make();
    for (const h of [j, peer]) send("activity:groom:" + h + ":bedtime");
    assert.equal(groomSnapshot(s).waiting, peer);
    const order = new Set();
    until(
      () => get(j)?.asleep && get(peer)?.asleep,
      () => {
        const view = groomSnapshot(s);
        if (view.owner >= 0) order.add(view.owner);
        assert([j, peer].filter((k) => get(k)?.basin).length <= 1);
      },
    );
    assert.deepEqual([...order], [j, peer]);
    send("activity:groom:" + j + ":morning");
    until(() => get(j)?.step === "brush");
    send("activity:groom:" + peer + ":morning");
    assert.equal(groomSnapshot(s).waiting, peer);
    assert(get(peer)?.asleep);
    until(() => !s.night);
    assert(groomSnapshot(s).last.every((v) => v.kind === "morning"));
  });
  test("washstand " + j + ": cancel closes tap before descending and cannot send to bed", () => {
    const { s, send, until } = make();
    send("activity:groom:" + j + ":bedtime");
    until(() => groomSnapshot(s).flow);
    send("activity:stopGroom:" + j);
    assert.equal(groomSnapshot(s).flow, false);
    until(
      () => !s.night,
      () => assert(!groomSnapshot(s).flow),
    );
    assert.equal(groomSnapshot(s).last[j], null);
    assert(!s.daily);
  });
  test("washstand " + j + ": change plans, keep brushing but stay up", () => {
    const { s, get, send, until } = make();
    send("activity:groom:" + j + ":bedtime");
    until(() => get(j)?.step === "face");
    send("activity:unqueue:" + j);
    until(() => !s.night);
    assert.equal(groomSnapshot(s).last[j].kind, "bedtime");
    assert(!s.daily);
  });
}
test("opt in only; explicit words distinguish the shower, bed and vanity", () => {
  assert.equal(activityRequest("我起床洗漱"), "activity:groom:0:morning");
  assert.equal(activityRequest("她睡前洗漱"), "activity:groom:1:bedtime");
  assert.equal(activityRequest("我起床"), "activity:leave:0");
  assert.equal(activityRequest("她去洗澡"), "activity:task:1:wash");
  const { s, send, until } = make();
  send("activity:task:0:sleep");
  until(() => s.now > 63);
  assert.equal(groomSnapshot(s).owner, -1);
  assert(nightSnapshot(s).people[0].asleep);
});
test("cancel waiting without turning off the other person's water", () => {
  const { s, get, send, until } = make();
  send("activity:groom:1:morning");
  until(() => get(1)?.flow);
  send("activity:groom:0:morning");
  send("activity:stopGroom:0");
  assert(!get(0) && get(1).flow);
  until(() => !s.night);
  assert.deepEqual(
    groomSnapshot(s).last.map((v) => v?.kind),
    [undefined, "morning"],
  );
});

test("a solo wake survives a night-slot hand-off without a companion", () => {
  const { s, send, until, get } = make();
  send("activity:task:0:sleep");
  until(() => get(0)?.asleep);
  send("activity:groom:0:morning");
  until(() => get(0)?.step === "rinse");
  until(() => !s.night);
  assert.equal(groomSnapshot(s).last[0].kind, "morning");
  assert(!groomSnapshot(s).last[1]);
});
test("a wake request releases a paired embrace, never the other sleeper", () => {
  const { s, send, until, get } = make();
  send("activity:task:1:sleep");
  until(() => get(1)?.asleep);
  send("activity:join:0:sleep:hug");
  until(() => s.daily?.embrace?.phase === "hold");
  const peer = get(1);
  send("activity:groom:0:morning");
  until(
    () => !get(0),
    () => assert(get(1)?.asleep && peer.serial === get(1)?.serial),
  );
  assert.equal(groomSnapshot(s).last[0].kind, "morning");
  assert(!s.daily?.embrace);
});
test("walking out during washing returns props; the other person inherits a dry tap", () => {
  const { s, send, until, get } = make();
  send("activity:groom:0:bedtime");
  send("activity:groom:1:morning");
  until(() => get(0)?.flow && get(0)?.step === "face");
  step(s, { x: 1, z: 0 }, cfg, 1 / 30);
  assert(!groomSnapshot(s).flow);
  until(() => get(1)?.step === "take");
  assert(!get(0) && !get(1)?.flow);
  until(() => !s.night);
  assert.deepEqual(
    groomSnapshot(s).last.map((v) => v?.kind),
    [undefined, "morning"],
  );
});
test("a held book is not silently put down or overwritten by grooming", () => {
  const { s, send, until } = make();
  send("activity:task:0:read");
  until(() => s.activities?.actors[0].book?.open === 1);
  const book = s.activities.actors[0].book;
  send("activity:groom:0:bedtime");
  assert.strictEqual(s.activities.actors[0].book, book);
  assert.equal(groomSnapshot(s).owner, -1);
});
