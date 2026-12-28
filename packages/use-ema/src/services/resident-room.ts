import { once } from "node:events";
import { chmodSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import type { ActorPort } from "./actor-host.js";
// @ts-expect-error The paired Room's wire helpers are shared JavaScript.
import { bounded, line, pipe } from "../../../ema/runtime/actor/protocol.mjs";
// @ts-expect-error The resident filesystem and packet predicates are shared JavaScript.
import { exact, owned, reject } from "../../../ema/runtime/io.mjs";

const signals = new Set(["eye", "call", "visit", "near", "gone", "shown", "spoken", "seated", "house", "serve", "outcome"]);
const move = ["book", "source", "dest", "layout", "revision"];
const failures = new Set(["full", "covered", "moved", "surface", "stale", "busy"]);

// Only after startActor has taken the original home's writer lease. The socket
// carries the paired Room's packets, never the old private World control plane.
export async function openResidentRoom(home: string, port: Pick<ActorPort, "room">): Promise<() => Promise<void>> {
  if (!owned(home, true) || realpathSync(home) !== home) throw Error("invalid_binding");
  const path = pipe(home);
  const prior = lstatSync(path, { throwIfNoEntry: false });
  if (prior) {
    if (!prior.isSocket() || prior.uid !== process.getuid?.() || (prior.mode & 0o077)) throw Error("invalid_binding");
    unlinkSync(path);
  }

  const clients = new Set<Socket>();
  let turn = Promise.resolve();
  let closing: Promise<void> | undefined;
  const server = createServer(socket => {
    if (closing || clients.size >= 4) return void socket.destroy();
    clients.add(socket);
    const abandon = () => socket.destroy();
    socket.on("error", abandon).once("data", abandon);
    // A client waits for the greeting before sending. Don't admit a queued
    // operation while the previous one is still running or after shutdown.
    turn = turn.then(async () => {
      socket.off("data", abandon);
      if (closing || socket.destroyed || socket.readableEnded) return;
      let result;
      try {
        const input = line(socket, 192000, 550);
        socket.write("book-v1\n");
        const packet = bounded(await input);
        if (closing || socket.destroyed) return;
        if (!signals.has(packet.op) && !exact(packet, move)) throw Error("invalid");
        result = JSON.stringify(await port.room(packet));
      } catch (err) {
        result = JSON.stringify(reject(err instanceof Error && failures.has(err.message) ? err.message : "invalid"));
      }
      if (!socket.destroyed) socket.end(result + "\n").setTimeout(1000, () => socket.destroy());
    }).finally(() => clients.delete(socket));
  });

  const close = () => closing ??= (async () => {
    for (const socket of clients) socket.destroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await turn;
  })();
  server.listen({ path, backlog: 3 });
  await once(server, "listening");
  try { chmodSync(path, 0o600); }
  catch (err) { await close(); throw err; }
  return close;
}
