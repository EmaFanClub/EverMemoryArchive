import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { line, pipe, ROOM_BYTES, ROOM_PENDING, ROOM_REPLY_BYTES } from "../../ema/runtime/actor/protocol.mjs";
import { openResidentRoom } from "../src/services/resident-room.js";

// Windows has named pipes but no Unix socket inode. Only substitute its
// filesystem metadata; the actual socket, greeting and request framing run.
const windows = process.platform === "win32";
vi.mock("node:fs", async load => {
  const fs = await load<typeof import("node:fs")>();
  if (process.platform !== "win32") return fs;
  return { ...fs, realpathSync: (p: string) => p, lstatSync: () => undefined, chmodSync() {} };
});
vi.mock("../../ema/runtime/io.mjs", async load => {
  const io = await load<Record<string, unknown>>();
  return process.platform === "win32" ? { ...io, owned: (p: string) => p.startsWith("\\\\.\\pipe\\ema-") } : io;
});

let home: string, close: (() => Promise<void>) | undefined;
beforeEach(() => {
  home = windows ? "\\\\.\\pipe\\ema-" + randomUUID() : realpathSync(mkdtempSync(join(tmpdir(), "ema-room-")));
});
afterEach(async () => {
  await close?.();
  close = undefined;
  if (!windows) rmSync(home, { recursive: true });
});

async function request(packet: object | string) {
  const client = createConnection(pipe(home));
  try {
    expect((await line(client, 512, 2000)).toString()).toBe("book-v1");
    const result = line(client, 2048, 2000);
    client.write((typeof packet === "string" ? packet : JSON.stringify(packet)) + "\n");
    return JSON.parse((await result).toString());
  } finally { client.destroy(); }
}

async function attention() {
  const client = createConnection(pipe(home));
  expect((await line(client, 512, 2000)).toString()).toBe("book-v1");
  const ack = line(client, 512, 2000);
  client.write('{"op":"attention"}\n');
  expect((await ack).toString()).toBe("attention-v1");
  return client;
}

const move = { book: "story", source: "desk", dest: "shelf", layout: 1, revision: 2 };
const near = { op: "near", client: randomUUID(), cue: "room", ambient: true, revision: 2 };

it("passes a single move unchanged and returns the actor's actual receipt or refusal", async () => {
  const room = vi.fn().mockResolvedValueOnce({ ok: true, layout: 3 })
    .mockResolvedValueOnce({ ok: false, reason: "busy" }).mockResolvedValueOnce({ ok: false, reason: "stale" })
    .mockRejectedValueOnce(Error("HD0 disconnected"));
  close = await openResidentRoom(home, { room, watch: vi.fn() });
  expect(await request(move)).toEqual({ ok: true, layout: 3 });
  expect(await request(JSON.stringify(move).padEnd(ROOM_BYTES))).toEqual({ ok: false, reason: "busy" });
  expect(await request(move)).toEqual({ ok: false, reason: "stale" });
  expect(await request(move)).toEqual({ ok: false, reason: "unconfirmed" });
  expect(room.mock.calls).toEqual([[move], [move], [move], [move]]);
});

it("streams both Room views without blocking actions and removes each subscription", async () => {
  const room = vi.fn(async () => ({ ok:true })), stop = vi.fn();
  const watch = vi.fn((send: (value: object | null) => void, monitor: boolean) => {
    send({ frame:1, monitor });
    return () => stop(monitor);
  });
  close = await openResidentRoom(home, { room, watch });
  const clients = [createConnection(pipe(home)), createConnection(pipe(home))];
  try {
    for (const [i, client] of clients.entries()) {
      expect((await line(client, 512, 2000)).toString()).toBe("book-v1");
      const monitor = i===1, first = line(client, 2048, 2000);
      client.write(JSON.stringify({ op:"watch", monitor }) + "\n");
      expect(JSON.parse((await first).toString())).toEqual({ frame:1, monitor });
    }
    expect(await request({ op:"watch", monitor:true })).toEqual({ ok:false, reason:"busy" });
    expect(await request(move)).toEqual({ ok:true });
    expect(room.mock.calls).toEqual([[move]]);
    expect(watch).toHaveBeenCalledTimes(2);
    const closed = once(clients[0]!, "close");
    watch.mock.calls[0]![0](null);
    await closed;
    await vi.waitFor(() => expect(stop.mock.calls).toEqual([[false]]));
    const next = line(clients[1]!, 2048, 2000);
    watch.mock.calls[1]![0]({ frame:2 });
    expect(JSON.parse((await next).toString())).toEqual({ frame:2 });
    clients[1]!.end();
    await vi.waitFor(() => expect(stop.mock.calls).toEqual([[false], [true]]));
  } finally { for (const client of clients) client.destroy(); }
});

it("never dispatches a World operation, malformed subscription or move, oversized signal or second document", async () => {
  const room = vi.fn(), watch = vi.fn();
  close = await openResidentRoom(home, { room, watch });
  for (const packet of [{ op: "world.device" }, { op: "world.act", selection:{action:"brew"} }, { op: "world.view" },
    { op: "world.view", action:"inspect", object:"tea" },
    { op:"watch" }, { op:"watch", monitor:1 }, { op:"watch", monitor:false, actor:"other" },
    near, { op:"attention", monitor:true }, '{"op":"attention"}\n' + JSON.stringify(near),
    { op: "operator.invitation" }, { ...move, extra: true },
    JSON.stringify(move).padEnd(ROOM_BYTES + 1), JSON.stringify(move) + "\n{}"]) {
    expect(await request(packet)).toEqual({ ok: false, reason: "invalid" });
  }
  expect(room).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
});

it.each([
  [{ op: "serve", serial: 1, skill: "lamp_dim" }, { op: "gone" }],
  [{ op: "call", cue: "voice" }, { op: "near", cue: "near", visitor: { seat: "away", activity: "free" }, receive: true }],
])("admits %j before revocation but can answer it last", async (action, revoke) => {
  const { client, revision } = near;
  const finish = Promise.withResolvers<void>();
  const room = vi.fn(async (packet: object) => {
    if ("op" in packet && packet.op === action.op) await finish.promise;
    return { ok: true };
  });
  close = await openResidentRoom(home, { room, watch: vi.fn() });
  const stream = await attention();
  const first = { client, revision, ...action }, next = { client, revision, ...revoke };
  try {
    const withdrawal = line(stream, ROOM_REPLY_BYTES + 1, 2000);
    stream.write(JSON.stringify(first).padEnd(ROOM_BYTES) + "\n" + JSON.stringify(next) + "\n");
    expect(JSON.parse((await withdrawal).toString())).toEqual([2, { ok: true }]);
    expect(room.mock.calls).toEqual([[first], [next]]);
    const original = line(stream, ROOM_REPLY_BYTES + 1, 2000);
    stream.end();
    finish.resolve();
    expect(JSON.parse((await original).toString())).toEqual([1, { ok: true }]);
  } finally { finish.resolve(); stream.destroy(); }
});

it("keeps a visitor stream off the private, book and watch paths and drops incomplete input", async () => {
  const room = vi.fn(), watch = vi.fn();
  close = await openResidentRoom(home, { room, watch });
  const stream = await attention();
  let seq = 0;
  for (const packet of [move, { op:"world.view" }, { op:"watch", monitor:true }, { op:"attention" }]) {
    const reply = line(stream, ROOM_REPLY_BYTES + 1, 2000);
    stream.write(JSON.stringify(packet) + "\n");
    expect(JSON.parse((await reply).toString())).toEqual([++seq, { ok:false, reason:"invalid" }]);
  }
  const closed = once(stream, "close");
  stream.end(JSON.stringify(near));
  await closed;
  expect(room).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
});

it("does not run a packet written before the book-v1 greeting", async () => {
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const room = vi.fn(async () => { started.resolve(); await finish.promise; return { ok: true }; });
  close = await openResidentRoom(home, { room, watch: vi.fn() });
  const first = request(move);
  await started.promise;
  const early = createConnection(pipe(home));
  try {
    const refused = new Promise<void>(resolve => early.once("close", () => resolve()));
    early.on("error", () => {}).end(JSON.stringify(move) + "\n");
    await refused;
  } finally {
    early.destroy();
    finish.resolve();
  }
  expect(await first).toEqual({ ok: true });
  expect(await request(move)).toEqual({ ok: true });
  expect(room.mock.calls).toEqual([[move], [move]]);
});

it("rejects saturation without queueing and drains admitted work before shutdown", async () => {
  const finish = Promise.withResolvers<void>();
  const room = vi.fn(async () => { await finish.promise; return { ok: true }; });
  close = await openResidentRoom(home, { room, watch: vi.fn() });
  const stream = await attention();
  const waiting = Array.from({ length: 3 }, () => createConnection(pipe(home)));
  const drained = vi.fn();
  try {
    await Promise.all(waiting.map(client => line(client, 512, 2000)));
    const refused = line(stream, ROOM_REPLY_BYTES + 1, 2000);
    stream.write((JSON.stringify(near) + "\n").repeat(ROOM_PENDING + 1));
    expect(JSON.parse((await refused).toString())).toEqual([ROOM_PENDING + 1, { ok:false, reason:"busy" }]);
    await expect(request(move)).rejects.toThrow("bad line");
    const closed = once(stream, "close");
    const stop = close().then(drained);
    await closed;
    expect(drained).not.toHaveBeenCalled();
    finish.resolve();
    await stop;
  } finally {
    finish.resolve();
    stream.destroy();
    for (const client of waiting) client.destroy();
  }
  expect(room).toHaveBeenCalledTimes(ROOM_PENDING);
  close = await openResidentRoom(home, { room, watch: vi.fn() });
  expect(await request(move)).toEqual({ ok: true });
});

it.skipIf(windows)("requires an owned private home, refuses a regular file and removes only its socket", async () => {
  const port = { room: vi.fn(), watch: vi.fn() };
  chmodSync(home, 0o755);
  await expect(openResidentRoom(home, port)).rejects.toThrow("invalid_binding");
  chmodSync(home, 0o700);
  close = await openResidentRoom(home, port);
  expect(lstatSync(pipe(home)).mode & 0o777).toBe(0o600);
  await close();
  expect(existsSync(pipe(home))).toBe(false);
  writeFileSync(pipe(home), "keep");
  await expect(openResidentRoom(home, port)).rejects.toThrow("invalid_binding");
  expect(readFileSync(pipe(home), "utf8")).toBe("keep");
});
