import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import type { RoomPort, RoomSession } from "@prism-shadow/ema-world/scene";
import { owned, pipe } from "./io.ts";
import {
  encounterGreeting, frames, FRAME_BYTES, projectionFrame, readFrame, replaced, roomFrame,
} from "../src/room-wire.ts";

// Only after startActor has taken the original home's writer lease. The socket
// carries the paired Room's packets, never the old private World control plane.
export async function openResidentRoom(home: string, port: RoomPort): Promise<() => Promise<void>> {
  if (!owned(home, true) || realpathSync(home) !== home) throw Error("invalid_binding");
  const path = pipe(home);
  const prior = lstatSync(path, { throwIfNoEntry: false });
  if (prior) {
    if (!prior.isSocket() || prior.uid !== process.getuid?.() || (prior.mode & 0o077)) throw Error("invalid_binding");
    unlinkSync(path);
  }

  const clients = new Map<Socket, Promise<void>>();
  let viewers = 0;
  let closing: Promise<void> | undefined;
  const server = createServer(socket => {
    socket.on("error", () => socket.destroy());
    if (closing || clients.size >= 4) return void socket.destroy();
    const task = serve(socket).catch(() => { socket.destroy(); });
    clients.set(socket, task);
    socket.once("close", async () => { await task; clients.delete(socket); });
  });

  // Only the installed relay chooses a mode. No event can change it.
  async function serve(socket: Socket) {
    const mode = await readMode(socket);
    if (closing || socket.destroyed || socket.readableEnded) return;
    if (mode === "encounter") return serveEncounter(socket, port);
    if ((mode !== "watch" && mode !== "monitor") || viewers >= 2) return void socket.destroy();

    const monitor = mode === "monitor";
    socket.once("data", () => socket.destroy());
    const leave = port.watch(frame => {
      if (socket.destroyed || socket.writableEnded) return;
      try {
        if (frame && socket.write(projectionFrame(frame, monitor))) return;
      } catch { /* A broken projection must not interrupt the actor. */ }
      socket.destroy();
    }, monitor);
    ++viewers;
    try { await once(socket, "close"); }
    finally { --viewers; leave(); }
  }

  const close = () => closing ??= (async () => {
    for (const socket of clients.keys()) socket.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await Promise.all(clients.values());
  })();
  server.listen({ path, backlog: 3 });
  await once(server, "listening");
  try { chmodSync(path, 0o600); }
  catch (err) { await close(); throw err; }
  return close;
}

// The mode must be a single line. An event queued with it is not admitted.
function readMode(socket: Socket) {
  return new Promise<string>((resolve, reject) => {
    let data = Buffer.alloc(0);
    const failed = () => finish();
    const timer = setTimeout(failed, 2000);
    function finish(mode?: string) {
      clearTimeout(timer);
      socket.off("data", ondata).off("error", failed).off("end", failed).off("close", failed);
      if (mode === undefined) reject(Error("bad line"));
      else resolve(mode);
    }
    function ondata(chunk: Buffer) {
      if (data.length + chunk.length > "encounter\n".length) return failed();
      data = Buffer.concat([data, chunk]);
      const end = data.indexOf(10);
      if (end !== -1) finish(end === data.length - 1 ? data.toString("utf8", 0, end) : undefined);
    }
    socket.on("data", ondata).once("error", failed).once("end", failed).once("close", failed);
  });
}

// Each admitted socket owns exactly one peer. No address field or reply lookup.
async function serveEncounter(socket: Socket, port: RoomPort) {
  let session: RoomSession | undefined, closed = false;
  function close(reason?: string) {
    if (closed) return;
    closed = true;
    // A normal socket already ends its writer on incoming EOF.
    if (socket.destroyed || socket.writableEnded) return;
    const done = () => socket.destroy();
    if (reason === "replaced") socket.end(replaced + "\n", done);
    else socket.end(done);
  }
  function send(value: object) {
    if (closed || socket.destroyed || socket.writableEnded) return false;
    try {
      if (socket.write(roomFrame(value))) return true;
    } catch { /* A bad frame is not a successful delivery. */ }
    socket.destroy();
    return false;
  }
  try {
    session = port.open({ client: randomUUID(), send, close });
    socket.write(encounterGreeting + "\n");
    await frames(socket.iterator({ destroyOnReturn: false }), FRAME_BYTES, text => {
      if (!closed && !socket.destroyed) void session?.onEvent(readFrame(text));
    });
  } catch { socket.destroy(); }
  finally {
    close();
    session?.close();
  }
}
