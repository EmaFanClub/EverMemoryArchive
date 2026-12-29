import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const boot = readFileSync(new URL("../start.mjs", import.meta.url), "utf8");

// Run the actual request, idle and shutdown handlers without a server or an actor.
function room(local) {
  let now = 0, tick, handle;
  const closed = [], encounter = { size: 0, close() { closed.push("encounter"); } };
  const server = {
    address: () => ({ port: 9000 }), on() {}, listen() {},
    close() { closed.push("server"); }, closeAllConnections() {},
  };
  const timer = { unref() {} };
  runInNewContext(boot.slice(boot.indexOf("const body = Object.create(null);")), {
    Buffer, Date: { now: () => now }, local, visit: { port: 9000 }, base: "/fixture/",
    desk: { resolve() {}, issue: headers => headers.valid && { id: "ticket" } },
    process: { once() {}, connected: true, disconnect() { closed.push("ipc"); } },
    voice: null, studio: null,
    encounter,
    transport: { close() { closed.push("transport"); } },
    createServer(fn) { handle = fn; return server; },
    setInterval(fn, ms) { assert.equal(ms, 15000); tick = fn; return timer; },
    setTimeout: () => timer,
  });
  return {
    closed, encounter,
    tick(ms) { now = ms; tick(); },
    async open(valid) {
      const req = { url: "/workbench", method: "POST", headers: { host: "127.0.0.1:9000", valid } };
      await handle(req, { setHeader() {}, writeHead(code) { assert.equal(code, valid ? 200 : 403); }, end() {} });
    },
  };
}

test("idle local Room releases IPC, the encounter and its transport once; an external pairing stays open", async () => {
  for (const local of [true, false]) {
    const r = room(local);
    r.tick(150000);
    assert.deepEqual(r.closed, []);
    await r.open(false);
    r.tick(165000);
    r.tick(180000);
    assert.deepEqual(r.closed, local ? ["ipc", "encounter", "transport", "server"] : []);
  }
});

test("a silent open stream keeps the local room alive until the last viewer disconnects", () => {
  const r = room(true);
  r.encounter.size = 1;
  r.tick(180000);
  r.tick(360000);
  r.encounter.size = 0;
  r.tick(510000);
  assert.deepEqual(r.closed, []);
  r.tick(525000);
  assert.deepEqual(r.closed, ["ipc", "encounter", "transport", "server"]);
});

test("a new local frame ticket covers the gap until the iframe arrives", async () => {
  const r = room(true);
  r.tick(150000);
  await Promise.all([r.open(true), r.open(true)]);
  r.tick(300000);
  assert.deepEqual(r.closed, []);
  r.tick(315000);
  assert.deepEqual(r.closed, ["ipc", "encounter", "transport", "server"]);
});
