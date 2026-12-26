// A single request is admitted only while the owner is waiting. A client
// whose timeout expired before the greeting cannot leave a stale operation.
import { createServer } from "node:net";
import { once } from "node:events";
import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { handle } from "../actor/gate.mjs";
import { bounded, line, pipe } from "../actor/protocol.mjs";
import { reject } from "../io.mjs";

export async function openGate(l,projection) {
  const path=pipe(l.home);
  const prior=lstatSync(path,{throwIfNoEntry:false});
  if (prior) {
    if (!prior.isSocket() || prior.uid!==process.getuid()) throw Error("invalid writer socket");
    unlinkSync(path);
  }
  const pending=new Set();
  let wake,closed=false;
  const server=createServer(socket=>{
    if (closed || pending.size>=3) return socket.destroy();
    pending.add(socket);
    socket.on("error",()=>socket.destroy()).once("close",()=>pending.delete(socket));
    wake?.();
  });
  server.listen({path,backlog:3});
  await once(server,"listening");
  async function close() {
    if (closed) return;
    closed=true;
    wake?.();
    for (const socket of pending) socket.destroy();
    await new Promise(resolve=>server.close(resolve));
  }
  try { chmodSync(path,0o600); }
  catch (e) { await close(); throw e; }
  async function wait(seconds) {
    if (closed) return;
    if (!pending.size) await new Promise(resolve=>{
      const timer=setTimeout(()=>wake?.(),Math.ceil(seconds*1000));
      wake=()=>{clearTimeout(timer);wake=null;resolve();};
    });
    const socket=pending.values().next().value;
    if (!socket || closed) return;
    pending.delete(socket);
    if (socket.destroyed || socket.readableEnded) return socket.destroy();
    let reply;
    try {
      const input=line(socket,192000,550);
      socket.write("book-v1\n");
      const buf=await input;
      if (socket.destroyed) return;
      reply=await handle(l,bounded(buf),projection);
    } catch (e) {
      reply=reject(["full","covered","moved","surface","stale","busy"].includes(e.message)?e.message:"invalid");
    }
    socket.end(JSON.stringify(reply)+"\n");
    socket.setTimeout(1000,()=>socket.destroy());
  }
  return {wait,close,interrupt:()=>wake?.()};
}
