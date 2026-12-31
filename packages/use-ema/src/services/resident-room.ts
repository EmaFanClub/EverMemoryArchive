import { once } from "node:events";
import { chmodSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import type { ActorPort } from "./actor-host.js";
import { line, pipe, projectionFrame, serveEncounter } from "../../../ema-world-room-hd0/resident/protocol.mjs";
// @ts-expect-error Shared JavaScript filesystem predicate.
import { owned } from "../../../ema/runtime/io.mjs";

// Only after startActor has taken the original home's writer lease. The socket
// carries the paired Room's packets, never the old private World control plane.
export async function openResidentRoom(home: string, port: Pick<ActorPort, "open" | "watch">): Promise<() => Promise<void>> {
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
    const mode = (await line(socket, "encounter\n".length, 2000)).toString();
    if (closing || socket.destroyed || socket.readableEnded) return;
    if (mode === "encounter") return serveEncounter(socket, peer => port.open(peer));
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
