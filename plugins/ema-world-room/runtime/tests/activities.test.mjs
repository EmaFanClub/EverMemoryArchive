import {
  initial,
  step,
  perform,
  activityCatalog,
  activitySnapshot,
  activityRequest,
} from "../scene/entry.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const c = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url))),
  idle = { x: 0, z: 0 },
  dt = 1 / 60;
const list = activityCatalog(),
  keys = list.map((e) => e.id);
const steady = (a) => a && ["doing", "waiting"].includes(a.phase);
let trips = 0,
  failed = [],
  check = 0;
function run(s, n, f) {
  for (let i = 0; i < n; i++) {
    step(s, idle, c, dt);
    assert([s.p.x, s.p.z, s.a.x, s.a.z].every(Number.isFinite));
    if (f && f(s)) return true;
  }
  return false;
}
function to(s, id, from) {
  perform(s, "life:" + id);
  trips++;
  if (!run(s, 4100, (s) => s.daily?.id === id && steady(s.daily))) {
    failed.push([
      from,
      id,
      s.mode,
      s.daily?.id,
      s.daily?.phase,
      s.reading?.phase,
      s.places?.roles.map((r) => [r.phase, r.seat, r.want]),
      [s.p.x, s.p.z, s.a.x, s.a.z].map((v) => +v.toFixed(2)),
    ]);
    return false;
  }
  let r = activitySnapshot(s),
    screen = id === "web" || id === "tv";
  assert.equal(r.phase, screen ? "waiting" : "doing");
  assert.equal(r.projecting, false);
  assert.deepEqual(activitySnapshot(structuredClone(s)), r);
  return true;
}
assert.equal(keys.length, 6);
for (const id of keys) {
  let s = initial();
  if (!to(s, id, "spawn")) continue;
  run(s, 123);
  for (const k of keys) if (k !== id) to(structuredClone(s), k, id);
  const m = structuredClone(s);
  perform(m, "life:end");
  run(m, 1620);
  if (m.daily || m.reading || m.hug || m.places?.active >= 0)
    failed.push(["end", id, m.daily?.id, m.places?.roles.map((r) => r.phase)]);
  let b = initial();
  perform(b, "life:" + id);
  run(b, 45);
  perform(b, "release");
  run(b, 1020);
  if (b.daily || b.reading || b.wantBook || b.places?.active >= 0)
    failed.push(["early", id, b.places?.roles.map((r) => r.phase)]);
  check += 2;
  if (id === "wash") {
    run(s, 3440);
    assert(!s.daily && s.p.z < 5.55 && s.a.z < 5.55);
    assert.equal(s.dailyLog.at(-1).event, "completed");
  }
  if (id === "sleep") {
    run(s, 12260);
    assert.equal(s.daily.phase, "doing");
    assert.equal(s.daily.k, 1);
    perform(s, "life:end");
    run(s, 240);
    assert.equal(s.daily, null);
  }
}
console.log(
  "trips",
  trips,
  "end and mid-route cancellations",
  check,
  "fail",
  failed.length,
  JSON.stringify(failed.slice(0, 8)),
);
assert.equal(failed.length, 0);
for (const [text, id] of Object.entries({
  一起读书: "read",
  一起看电视: "tv",
  一起玩游戏: "game",
  一起上网看bilibili: "web",
  一起洗澡: "wash",
  一起睡觉: "sleep",
  起床: "end",
  我不想一起睡觉: "",
  以后可以一起洗澡吗: "",
  你觉得我在干什么: "",
  我刚才一起玩游戏: "",
  洗澡是什么: "",
  可以一起去吗: "",
})) {
  assert.equal(activityRequest(text), id ? "life:" + id : "");
}
console.log(
  "explicit intents and non-commands; structuredClone; 204s sleep hold; automatic rinse return: OK",
);
