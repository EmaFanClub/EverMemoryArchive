import { once } from "node:events";
import { chmodSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { setImmediate } from "node:timers/promises";
import type { ActorPort } from "./actor-host.js";
import { bounded, greeting, line, pipe, ROOM_BYTES, roomKind, serveAttention } from "../../../ema/runtime/actor/protocol.mjs";
// @ts-expect-error The resident filesystem and packet predicates are shared JavaScript.
import { exact, owned, reject } from "../../../ema/runtime/io.mjs";

// Only after startActor has taken the original home's writer lease. The socket
// carries the paired Room's packets, never the old private World control plane.
export async function openResidentRoom(home: string, port: Pick<ActorPort, "room" | "watch">): Promise<() => Promise<void>> {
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
  // Clean EOF on the attention stream still permits outstanding replies.
  const server = createServer({ allowHalfOpen: true }, socket => {
    if (closing || clients.size >= 4) return void socket.destroy();
    const task = serve(socket);
    clients.set(socket, task);
    socket.once("close", async () => { await task; clients.delete(socket); });
  });

  // Actor and World own admission. A slow action must not delay a withdrawal.
  async function serve(socket: Socket) {
    const abandon = () => socket.destroy();
    socket.on("error", abandon).once("data", abandon);
    // The first check phase may be in accept's own poll. Allow one full I/O
    // turn to reject bytes sent without waiting for the greeting.
    await setImmediate();
    await setImmediate();
    socket.off("data", abandon);
    if (closing || socket.destroyed || socket.readableEnded) return void socket.destroy();
    const reply = (value: unknown) => {
      if (!socket.destroyed) socket.end(JSON.stringify(value) + "\n").setTimeout(1000, abandon);
    };
    let packet: object;
    try {
      const input = line(socket, ROOM_BYTES + 1, 550);
      socket.write(greeting + "\n");
      packet = bounded(await input);
      if (closing || socket.destroyed) return;
      if ("op" in packet && packet.op === "attention" && exact(packet, ["op"]))
        return serveAttention(socket, item => port.room(item));
      if ("op" in packet && packet.op === "watch" && "monitor" in packet &&
          typeof packet.monitor === "boolean" && exact(packet, ["op", "monitor"])) {
        if (viewers >= 2) return reply(reject("busy"));
        socket.once("data", abandon).once("end", abandon);
        const leave = port.watch(frame => {
          if (!socket.destroyed && (!frame || !socket.write(JSON.stringify(frame) + "\n"))) socket.destroy();
        }, packet.monitor);
        ++viewers;
        socket.once("close", () => { --viewers; leave(); });
        return;
      }
      if (roomKind(packet) !== "move") throw Error("invalid");
    } catch { return reply(reject("invalid")); }
    try { reply(await port.room(packet)); }
    catch { reply(reject("unconfirmed")); }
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
