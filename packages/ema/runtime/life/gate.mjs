// A single request is admitted only while the owner is waiting. A client
// whose timeout expired before the greeting cannot leave a stale operation.
import { createServer } from "node:net";
import { once } from "node:events";
import { chmodSync, lstatSync, readFileSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { INSTALLED } from "./identity.mjs";
import { continuity } from "./memory.mjs";
import { exact, owned, reject } from "./io.mjs";
import { bounded, line, pipe } from "./protocol.mjs";
import * as device from "./device.mjs";
import * as world from "./home.mjs";

function privateWorld(l,req,now,projection) {
  const binding=projection?.(l.home);
  if (!binding || req.key!==basename(dirname(binding[0])) || req.source!==binding[1].source)
    return reject("unbound");
  const keys=["op","key","source"];
  if (req.op==="world.view" && exact(req,keys)) return {ok:true,frame:world.observe(l,now)};
  if (req.op==="world.choose" && exact(req,[...keys,"selection"])) return world.act(l,req.selection,now);
  if (req.op==="world.device" && exact(req,[...keys,"session"]))
    return device.permitted(binding,req.session,Math.trunc(now*1000)) ?
      device.handle(l,req.session,now) : reject("unbound");
  return reject("invalid");
}

export async function withDeparture(l,now,confirmed,invited=false) {
  if (invited && !confirmed || l.contact.client || confirmed &&
      (now-confirmed<300 || now-confirmed>=1800 || Math.max(l.last_visit,l.last_attention,l.lastPresence||0)>=confirmed))
    return reject("presence");
  l.onceAway=confirmed;
  try { return await l.consider(now,l.clock,invited); }
  finally { if (!l.pendingLine) l.onceAway=0; }
}
function operator(l,req,now) {
  const invited=req.op==="operator.invitation";
  const file=join(l.home,invited?"invitation.once":"opportunity.once");
  if (!INSTALLED || !exact(req,["op","nonce"]) || typeof req.nonce!=="string" || !/^[\x00-\x7f]{64}$/.test(req.nonce) ||
      !owned(file,false,96)) return reject("unbound");
  const age=now-lstatSync(file).mtimeMs/1000;
  const cap=/^([\x20-\x7e]{64})\r?\n(\d{1,12})\r?\n?$/.exec(readFileSync(file,"utf8"));
  if (age<0 || age>=15 || !cap || !timingSafeEqual(Buffer.from(cap[1]),Buffer.from(req.nonce))) return reject("unbound");
  unlinkSync(file);
  return withDeparture(l,now,Number(cap[2]),invited);
}

export async function handle(l,req,projection=INSTALLED?continuity.projection:null) {
  const now=l.clock();
  if (!Object.hasOwn(req,"op")) return {ok:true,layout:l.move_book(req,now)};
  if (["world.view","world.choose","world.device"].includes(req.op)) return privateWorld(l,req,now,projection);
  if (["operator.opportunity","operator.invitation"].includes(req.op)) return operator(l,req,now);
  if (req.op==="eye") return l.contact.view.deliver(l,req,now);
  const reply=await l.signal(req,now,l.clock);
  if (reply?.ok && ["near","call","visit"].includes(req.op)) {
    const view=l.contact.view.publicView(l,req.client,l.clock());
    if (view) reply.eyes=view;
  }
  return reply;
}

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
