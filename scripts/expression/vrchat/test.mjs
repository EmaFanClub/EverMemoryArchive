import { openBridge, session, osc, decode } from "./osc.mjs";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { setTimeout as wait } from "node:timers/promises";
const loop = "127.0.0.1";
const packets = [];
const state = session((b) => packets.push(...decode(b)));
for (const k of ["NearR", "NearL", "HandL", "HandR"]) state.receive(osc(k, 1), 0);
assert.equal(state.preview("3", 0), false);
assert.equal(state.tick(0), undefined);
assert.equal(packets.length, 0);
function bundle(...parts) {
  const head = Buffer.alloc(16);
  head.write("#bundle");
  head[15] = 1;
  return Buffer.concat([
    head,
    ...parts.flatMap((b) => {
      const s = Buffer.alloc(4);
      s.writeUInt32BE(b.length);
      return [s, b];
    }),
  ]);
}
for (const b of [
  Buffer.alloc(0),
  Buffer.alloc(500),
  bundle(Buffer.alloc(6)),
  osc("HandL", NaN),
  osc("HandR", 1).subarray(0, 15),
]) {
  assert.deepEqual([...decode(b)], []);
}
state.receive(osc("Active", true), 0);
state.preview("3", 0);
state.tick(0);
assert.equal(state.tick(220).phase, "offer");
assert.equal(state.tick(550).phase, "offer");
state.preview("0", 570);
assert.equal(state.tick(570).phase, "release");
state.receive(Buffer.from("/avatar/change\0\0,s\0\0unused\0\0"), 600);
const count = packets.length;
assert.equal(state.tick(660), undefined);
assert.equal(packets.length, count);
console.log("PASS disarmed / malformed / manual abort / avatar change");

const peer = dgram.createSocket("udp4");
await new Promise((ok) => peer.bind(0, loop, ok));
const seen = [];
peer.on("message", (b) => seen.push(...decode(b)));
const event = [];
let now = 0;
const adapter = openBridge({
  listenPort: 0,
  sendPort: peer.address().port,
  auto: false,
  clock: () => now,
  report: (m) => event.push(m),
});
const port = await adapter.ready;
async function send(...a) {
  await new Promise((ok, fail) => peer.send(bundle(...a), port, loop, (e) => (e ? fail(e) : ok())));
  await wait(36);
}
try {
  await send(osc("Active", true), osc("NearR", 0.6), osc("NearL", 0.18));
  assert.equal(adapter.tick(0).phase, "attend");
  now = 100;
  await send(osc("HandL", 0.8));
  const first = adapter.tick(now);
  assert.equal(first.phase, "notice");
  assert(first.lookX > 0.2);
  assert.equal(first.reach, 0);
  now = 220;
  await send(osc("HandR", 0.8));
  for (now = 220; now <= 820; now += 30) adapter.tick(now);
  now = 850;
  await send(osc("HandR", 0));
  const back = adapter.tick(now);
  assert.equal(back.phase, "release");
  for (now = 875; now <= 2000; now += 25) adapter.tick(now);
  await wait(40);
  for (const [key, v] of seen) {
    assert(["Beat", "Reach", "LookX", "LookY"].includes(key));
    assert(key === "Beat" ? [0, 1, 2].includes(v) : Math.abs(v) <= 1);
  }
  const peak = Math.max(...seen.filter(([k]) => k === "Reach").map((x) => x[1]));
  assert(peak > 0.65 && back.reach < peak);
  assert.deepEqual(Object.fromEntries(seen.slice(-4)), { Reach: 0, LookX: 0, LookY: 0, Beat: 0 });
  assert.deepEqual(
    [...new Set(seen.filter(([k]) => k === "Beat").map((x) => x[1]))].sort(),
    [0, 1, 2],
  );
  await send(osc("Active", false));
  assert.equal(adapter.tick(2100), undefined);
  console.log(
    "PASS loopback UDP (isolated ephemeral ports)",
    event.slice(1, -1).join(" > "),
    "peak=" + peak.toFixed(3),
    "final=neutral",
  );
} finally {
  await adapter.close();
  peer.close();
}
