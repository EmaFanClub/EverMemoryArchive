import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { line, pipe, FRAME_BYTES, roomFrame } from "../../ema/runtime/actor/protocol.mjs";
import type { RoomPeer } from "../../ema/runtime/actor/managed.mjs";
import { createEncounter } from "../../ema/runtime/actor/encounter.mjs";
import { openResidentRoom } from "../src/services/resident-room.js";
import { remoteRoom } from "../../../scripts/expression/room/server/contact.mjs";
import { residentIdentity } from "../../../scripts/expression/room/server/identity.mjs";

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

async function select(client: Socket, mode: string) {
  const result = line(client, FRAME_BYTES + 1, 2000);
  client.write(mode + "\n");
  return (await result).toString();
}

async function encounter() {
  const client = createConnection(pipe(home));
  try {
    expect(await select(client, "encounter")).toBe("encounter-v1");
    return client;
  } catch (error) { client.destroy(); throw error; }
}

async function refused(input: string | Buffer) {
  await using client = createConnection(pipe(home));
  const data = vi.fn();
  client.on("data", data);
  const closed = once(client, "close");
  client.write(input);
  await closed;
  expect(data).not.toHaveBeenCalled();
}

const move = { book: 1, source: "night", dest: "shelf", layout: 1, revision: 2 };
const use = { type: "use", id: "1", move };
const field = { type: "view", at: "near", share: "offered" };
const revoke = { type: "view", at: "near", busy: true };

it("keeps both views read-only while a paired visitor moves a book and gets a private receipt", async () => {
  const stop = vi.fn(), perform = vi.fn().mockResolvedValueOnce({ ok: true, layout: 2 })
    .mockResolvedValueOnce({ ok: false, reason: "busy" }).mockResolvedValueOnce({ ok: false, reason: "stale" })
    .mockRejectedValueOnce(Error("HD0 disconnected"));
  const watch = vi.fn((send: (value: object | null) => void, monitor = false) => {
    send({ frame: 1, monitor });
    return () => stop(monitor);
  });
  const resident = createEncounter({ perform });
  close = await openResidentRoom(home, { open: resident.open, watch });
  await using viewer = createConnection(pipe(home));
  await using monitor = createConnection(pipe(home));
  expect(JSON.parse(await select(viewer, "watch"))).toEqual({ frame: 1, monitor: false });
  expect(JSON.parse(await select(monitor, "monitor"))).toEqual({ frame: 1, monitor: true });
  await refused("monitor\n");
  await using visitor = await encounter();
  const publicBytes: Buffer[] = [], monitorBytes: Buffer[] = [];
  viewer.on("data", chunk => publicBytes.push(chunk));
  monitor.on("data", chunk => monitorBytes.push(chunk));
  for (const [i, outcome] of [{ ok: true, layout: 2 }, { ok: false, reason: "busy" },
    { ok: false, reason: "stale" }, { ok: false, reason: "unconfirmed" }].entries()) {
    const id = String(i + 1);
    const reply = line(visitor, FRAME_BYTES + 1, 2000);
    visitor.write(roomFrame({ ...use, id }));
    expect(JSON.parse((await reply).toString())).toEqual({ type: "used", id, ...outcome });
  }
  expect(perform.mock.calls).toEqual(Array(4).fill([{ op: "use", move }]));
  const closed = once(viewer, "close");
  viewer.write(roomFrame(use));
  await closed;
  await vi.waitFor(() => expect(stop.mock.calls).toEqual([[false]]));
  const next = line(monitor, 2048, 2000);
  watch.mock.calls[1]![0]({ frame: 2 });
  expect(JSON.parse((await next).toString())).toEqual({ frame: 2 });
  const ended = once(monitor, "close");
  monitor.write("encounter\n");
  await ended;
  await vi.waitFor(() => expect(stop.mock.calls).toEqual([[false], [true]]));
  expect(publicBytes).toEqual([]);
  expect(Buffer.concat(monitorBytes).toString()).toBe(roomFrame({ frame: 2 }));
  expect(perform).toHaveBeenCalledTimes(4);
  expect(watch).toHaveBeenCalledTimes(2);
});

it("rejects forged modes, oversized input and pipelined events before binding a peer", async () => {
  const watch = vi.fn(), open = vi.fn();
  close = await openResidentRoom(home, { open, watch });
  for (const packet of [
    ...[move, use, { op: "world.device" }, { op: "world.act", selection: { action: "brew" } },
      { op: "world.view" }, { op: "operator.invitation" }, field].map(roomFrame),
    "watch \n", "monitor\nx", "\n", "encounter\n" + roomFrame(use),
    "watch\n" + roomFrame(field), "x".repeat(FRAME_BYTES + 1), Buffer.from([0xff, 10]),
  ]) await refused(packet);
  expect(open).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
});

it("revokes a view on actor withdrawal or viewer EOF and releases the subscription once", async () => {
  const stop = vi.fn(), open = vi.fn();
  let publish: (frame: object | null) => void;
  close = await openResidentRoom(home, { open, watch(send) {
    publish = send;
    send({ frame: 1 });
    return stop;
  } });
  for (const [i, cause] of ["withdraw", "eof", "oversized"].entries()) {
    await using client = createConnection(pipe(home));
    expect(JSON.parse(await select(client, "watch"))).toEqual({ frame: 1 });
    const closed = once(client, "close");
    if (cause === "eof") client.end();
    else publish!(cause === "withdraw" ? null : { text: "x".repeat(769 - JSON.stringify({ text: "" }).length) });
    await closed;
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(i + 1));
  }
  expect(open).not.toHaveBeenCalled();
});

it("revokes before a slow use finishes; disconnect is not an explicit leave", async () => {
  const finish = Promise.withResolvers<void>(), left = Promise.withResolvers<void>();
  const seen: object[] = [];
  const open = (peer: RoomPeer) => ({
    async onEvent(event: object) {
      seen.push(event);
      if ("type" in event && event.type === "use") await finish.promise;
      peer.send({ type: "notice", for: seen.length });
    },
    close: () => left.resolve(),
  });
  close = await openResidentRoom(home, { open, watch: vi.fn() });
  const stream = await encounter();
  const first = { type: "use", id: "1", skill: "lamp_dim", revision: 1, serial: 3 };
  try {
    const withdrawal = line(stream, FRAME_BYTES + 1, 2000);
    stream.write(roomFrame(first) + roomFrame(revoke));
    expect(JSON.parse((await withdrawal).toString())).toEqual({ type: "notice", for: 2 });
    expect(seen).toEqual([first, revoke]);
    stream.end();
    await left.promise;
    finish.resolve();
    await finish.promise;
    expect(seen).toEqual([first, revoke]);
  } finally { finish.resolve(); stream.destroy(); }
});

it("does not greet a visitor when the actor binding is no longer live", async () => {
  close = await openResidentRoom(home, {
    open() { throw Error("unbound"); }, watch: vi.fn(),
  });
  await expect(encounter()).rejects.toThrow("bad line");
});

it("binds a new peer on each socket and never sends private events to the replacement", async () => {
  const peers: RoomPeer[] = [], detached: string[] = [];
  const open = (peer: RoomPeer) => {
    peers.push(peer);
    return { onEvent: vi.fn(), close() { detached.push(peer.client); } };
  };
  close = await openResidentRoom(home, { open, watch: vi.fn() });
  const a = await encounter(), b = await encounter();
  try {
    const [first, second] = peers;
    expect(first!.client).not.toBe(second!.client);
    const goodbye = line(a, 64, 2000), notice = line(b, FRAME_BYTES + 1, 2000);
    first!.close("replaced");
    expect(JSON.parse((await goodbye).toString())).toBe("replaced");
    await vi.waitFor(() => expect(detached).toEqual([first!.client]));
    first!.send({ type: "speech", text: "private" });
    second!.send({ type: "speech", text: "new" });
    expect(JSON.parse((await notice).toString())).toEqual({ type: "speech", text: "new" });
  } finally { a.destroy(); b.destroy(); }
});

// The owner runs unchanged as a CLI. Its Windows-only preloader supplies the
// missing Unix metadata and maps the checked path to this test's named pipe.
const namedPipe=String.raw`
  import fs from "node:fs";
  import net from "node:net";
  import {syncBuiltinESMExports} from "node:module";
  const {TEST_HOME:home,TEST_SOCKET:path,TEST_PIPE:pipe}=process.env;
  const stat=fs.lstatSync, connect=net.createConnection;
  process.getuid=()=>0;
  fs.lstatSync=(p,...args)=>{
    const s=stat(p,...args);
    if(p===home||p===path){s.mode&=~0o077;s.uid=0;}
    if(p===path){
      const fault=process.env.TEST_SOCKET_FAULT;
      s.isSocket=()=>fault!=="regular";
      if(fault==="owner")s.uid=1;
      if(fault==="public")s.mode|=0o066;
    }
    return s;
  };
  net.createConnection=p=>{
    if(p!==path) throw Error("wrong socket");
    return connect(pipe);
  };
  syncBuiltinESMExports();
`;

describe("the installed owner and the live resident socket", () => {
  const { id, service } = residentIdentity;
  let root: string, current: string, marker: string, state: string;

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "ema-bind-")));
    const base = join(root, ".local/share", service);
    current = join(base, "current");
    marker = join(current, "life/installed-resident");
    state = join(base, "state");
    mkdirSync(state, { recursive: true, mode: 0o700 });
    if (windows) writeFileSync(pipe(state), "");
    await build({
      entryPoints: [fileURLToPath(new URL("../../ema/runtime/actor/owner.mjs", import.meta.url))],
      outfile: join(current, "life/owner.mjs"), platform: "node", target: "node24", format: "esm", bundle: true,
    });
    writeFileSync(join(current, "life/identities.json"), JSON.stringify({
      [id]: { service, root: "fixtures/" + id }, other: { service, root: "fixtures/other" },
    }));
  });
  afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }); });
  beforeEach(() => { writeFileSync(marker, id); });

  function owner(args: string[], env: NodeJS.ProcessEnv = {}) {
    const preload = windows ? ["--import", "data:text/javascript," + encodeURIComponent(namedPipe)] : [];
    return spawn(process.execPath, ["--no-warnings", ...preload, "life/owner.mjs", ...args], {
      cwd: current, windowsHide: true, timeout: 4000,
      env: {
        ...process.env, HOME: root, USERPROFILE: root, EMA_EXPECTED_SERVICE: service, EMA_EXPECTED_ACTOR: id,
        TEST_HOME: state, TEST_SOCKET: pipe(state), TEST_PIPE: pipe(home), TEST_SOCKET_FAULT: "", ...env,
      },
    });
  }

  async function run(args: string[], env = {}, onFrame?: (stdin: NodeJS.WritableStream) => void) {
    const cli = owner(args, env), out: Buffer[] = [], err: Buffer[] = [];
    cli.stdout.on("data", b => out.push(b));
    cli.stderr.on("data", b => err.push(b));
    cli.stdin.on("error", () => {});
    if (onFrame) cli.stdout.once("data", () => onFrame(cli.stdin));
    if (!args.length) cli.stdin.end(JSON.stringify(move));
    const [code] = await once(cli, "close");
    return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() };
  }

  const refused = { code: 1, out: "", err: "" };
  it("refuses an uninstalled actor, bare input and ambiguous modes without opening a session", async () => {
    const open = vi.fn(), watch = vi.fn();
    close = await openResidentRoom(windows ? home : state, { open, watch });
    for (const args of [[], ["--monitor"], ["--watch", "--encounter"], ["--encounter", "other"]])
      expect(await run(args)).toEqual(refused);
    rmSync(marker);
    expect(await run(["--watch"])).toEqual(refused);
    expect(open).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it.each(["--watch", "--encounter"])("refuses a mismatched service or actor for %s", async mode => {
    const open = vi.fn(), watch = vi.fn();
    close = await openResidentRoom(windows ? home : state, { open, watch });
    expect(await run([mode], { EMA_EXPECTED_SERVICE: "ema-other-life" })).toEqual(refused);
    expect(await run([mode], { EMA_EXPECTED_ACTOR: "other" })).toEqual(refused);
    expect(open).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("refuses an unsafe local endpoint before subscribing or sending private input", async () => {
    const open = vi.fn(), watch = vi.fn();
    close = await openResidentRoom(windows ? home : state, { open, watch });
    if (windows) {
      for (const fault of ["owner", "public", "regular"])
        expect(await run(["--watch"], { TEST_SOCKET_FAULT: fault })).toEqual(refused);
    } else {
      chmodSync(pipe(state), 0o666);
      expect(await run(["--watch"])).toEqual(refused);
      chmodSync(pipe(state), 0o600);
      chmodSync(state, 0o755);
      try { expect(await run(["--encounter"])).toEqual(refused); }
      finally { chmodSync(state, 0o700); }
    }
    expect(open).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("withdraws public views on EOF or a different actor in the same installation", async () => {
    const open = vi.fn(), stop = vi.fn();
    let publish: (frame: object) => void;
    close = await openResidentRoom(windows ? home : state, { open, watch(send, monitor) {
      publish = send;
      send({ seq: 1, monitor });
      return () => stop(monitor);
    } });
    expect(await run(["--watch"], {}, stdin => stdin.end()))
      .toEqual({ code: 1, out: roomFrame({ seq: 1, monitor: false }), err: "" });
    expect(await run(["--watch", "--monitor"], {}, () => {
      writeFileSync(marker, "other");
      publish({ seq: 2 });
    })).toEqual({ code: 1, out: roomFrame({ seq: 1, monitor: true }), err: "" });
    await vi.waitFor(() => expect(stop.mock.calls).toEqual([[false], [true]]));
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps pushes and book receipts on one admitted page through replacement and EOF", async () => {
    const events: string[] = [], received: object[] = [], projection: Buffer[] = [];
    const replaced = Promise.withResolvers<string | undefined>();
    const perform = vi.fn(async () => ({ ok: true, layout: 2 }));
    const resident = createEncounter({ perform, record: ({ type }: { type: string }) => events.push(type) });
    close = await openResidentRoom(windows ? home : state, {
      open: resident.open, watch(send) { send({ seq: 1 }); return () => {}; },
    });

    // Substitute only the SSH launch, not admission, the relay, or either endpoint.
    const pages: ChildProcess[] = [], stopped: Promise<unknown>[] = [];
    const room = remoteRoom("paired", { launch(command: string, args: string[]) {
      expect(command).toBe("ssh");
      expect(args.at(-1)).toMatch(/life\/owner\.mjs --encounter$/);
      const child = owner(["--encounter"]);
      pages.push(child);
      stopped.push(once(child, "close"));
      return child;
    } });
    const watcher = owner(["--watch"]);
    const ended = once(watcher, "close");
    watcher.stdout.on("data", chunk => projection.push(chunk));
    try {
      await once(watcher.stdout, "data");
      const first = room.open({ client: "a", send: (x: object) => received.push(x), close: replaced.resolve });
      await first.onEvent({ ...field, chat: "welcome" });
      await vi.waitFor(() => expect(events).toEqual(["view"]));
      const observation = resident.observe();
      expect(observation.offer("turn", "say", "你好")).toBe(true);
      await vi.waitFor(() => expect(received).toEqual([
        { type: "offer", id: "1", kind: "say", text: "你好", chat: "welcome" },
      ]));
      await first.onEvent(use);
      await vi.waitFor(() => expect(received[1]).toEqual({ type: "used", id: "1", ok: true, layout: 2 }));
      expect(perform.mock.calls).toEqual([[{ op: "use", move }]]);
      expect(pages).toHaveLength(1);

      const incoming = vi.fn();
      const second = room.open({ client: "b", send: incoming, close: vi.fn() });
      expect(await replaced.promise).toBe("replaced");
      await expect(first.onEvent(field)).rejects.toThrow("disconnected");
      expect(observation.offer("turn", "say", "late")).toBe(false);
      await second.onEvent(revoke);
      second.close();
      await Promise.all(stopped);
      expect(pages).toHaveLength(2);
      expect(pages[1]!.exitCode).toBe(0);
      expect(events).toEqual(["view", "disconnect", "view", "disconnect"]);
      expect(incoming).not.toHaveBeenCalled();
      watcher.stdin.end();
      await ended;
      expect(Buffer.concat(projection).toString()).toBe(roomFrame({ seq: 1 }));
    } finally {
      room.close();
      for (const child of [...pages, watcher]) if (child.exitCode == null && !child.killed) child.kill();
      await Promise.all([...stopped, ended]);
    }
  });
});

it("closes on forged identity, capability switching, bad bytes or a truncated frame", async () => {
  const watch = vi.fn(), onEvent = vi.fn(), detach = vi.fn();
  close = await openResidentRoom(home, { watch, open: () => ({ onEvent, close: detach }) });
  const invalid = [
    "watch\n", "monitor\n", "encounter\n",
    ...[move, { op: "world.view" },
      { ...field, client: randomUUID() }, { ...field, op: "world.act" }].map(roomFrame),
    "[]\n", Buffer.from([0xff, 10]), "x".repeat(FRAME_BYTES + 1), JSON.stringify(field),
  ];
  for (const input of invalid) {
    const stream = await encounter();
    const closed = once(stream, "close");
    stream.end(input);
    await closed;
  }
  expect(onEvent).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
  expect(detach).toHaveBeenCalledTimes(invalid.length);
});

it("drops a premature event while admission is pending and drains the peer on shutdown", async () => {
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const onEvent = vi.fn(), detach = vi.fn();
  const port = { watch: vi.fn(), async open() {
    started.resolve();
    await finish.promise;
    return { onEvent, close: detach };
  } };
  close = await openResidentRoom(home, port);
  await using client = createConnection(pipe(home));
  const closed = once(client, "close"), data = vi.fn();
  client.on("data", data).write("encounter\n");
  await started.promise;
  const drained = vi.fn();
  try {
    client.write(roomFrame(use));
    await closed;
    expect(data).not.toHaveBeenCalled();
    const stopping = close().then(drained);
    expect(drained).not.toHaveBeenCalled();
    finish.resolve();
    await stopping;
  } finally { finish.resolve(); }
  expect(detach).toHaveBeenCalledTimes(1);
  expect(onEvent).not.toHaveBeenCalled();
  close = await openResidentRoom(home, port);
  await using replacement = await encounter();
  expect(replacement.destroyed).toBe(false);
});

it("refuses excess sockets without cutting off any withdrawal on an admitted peer", async () => {
  const finish = Promise.withResolvers<void>(), detach = vi.fn();
  const withdrawn = Promise.withResolvers<void>();
  const batch = Array.from({ length: 256 }, (_, seq) => ({ ...revoke, at: seq % 2 ? "room" : "near" }));
  let remaining = batch.length;
  const onEvent = vi.fn((_frame: object) => {
    if (!--remaining) withdrawn.resolve();
    return finish.promise;
  });
  close = await openResidentRoom(home, { open: () => ({ onEvent, close: detach }), watch: vi.fn() });
  const stream = await encounter();
  const waiting = await Promise.all(Array.from({ length: 3 }, () => encounter()));
  try {
    await refused("encounter\n");
    stream.write(batch.map(roomFrame).join(""));
    await withdrawn.promise;
    expect(onEvent.mock.calls.flat()).toEqual(batch);
    expect(detach).not.toHaveBeenCalled();
    await close();
    expect(detach).toHaveBeenCalledTimes(4);
  } finally {
    finish.resolve();
    stream.destroy();
    for (const client of waiting) client.destroy();
  }
});

it.skipIf(windows)("requires an owned private home, refuses a regular file and removes only its socket", async () => {
  const port = { open: vi.fn(), watch: vi.fn() };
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
