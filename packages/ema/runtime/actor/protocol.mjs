// Resident socket protocol. This module must never run a CLI when bundled.
import { join } from "node:path";
import { exact, record, reject } from "../io.mjs";
import { frames, ROOM_BYTES, ROOM_PENDING, ROOM_REPLY_BYTES } from "../../src/worlds/room-wire.ts";

export { ROOM_BYTES, ROOM_PENDING, ROOM_REPLY_BYTES };
export const pipe = home => join(home,"books.sock");
export const greeting = "book-v1";
export const attentionGreeting = "attention-v1";
const signals = new Set(["call","visit","near","gone","shown","spoken","seated","house","serve","outcome"]);
export function roomKind(packet) {
  if (signals.has(packet.op)) return "attention";
  if (exact(packet,["book","source","dest","layout","revision"])) return "move";
}

export function bounded(buf) {
  if (buf.length>ROOM_BYTES || buf.includes(10)) throw Error("bad length");
  const req=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buf));
  if (!record(req)) throw Error("invalid");
  return req;
}

// Start each command in input order. A slow decision must not hold a later
// withdrawal. The serial identifies a reply on this one connection only.
export async function serveAttention(socket,dispatch) {
  const active=new Set();
  let serial=0;
  function send(id,result) {
    if (socket.destroyed) return;
    let text=JSON.stringify([id,result]);
    if (Buffer.byteLength(text)>ROOM_REPLY_BYTES) text=JSON.stringify([id,reject("unconfirmed")]);
    if (!socket.write(text+"\n")) socket.destroy();
  }
  async function run(id,packet) {
    try {
      const reply=await dispatch(packet);
      send(id,record(reply) ? reply : reject("unconfirmed"));
    } catch { send(id,reject("unconfirmed")); }
  }
  try {
    socket.write(attentionGreeting+"\n");
    await frames(socket.iterator({destroyOnReturn:false}),ROOM_BYTES,text=>{
      if (socket.destroyed) return;
      const id=++serial;
      let packet;
      try { packet=JSON.parse(text); } catch { return send(id,reject("invalid")); }
      if (!record(packet) || roomKind(packet)!=="attention") return send(id,reject("invalid"));
      if (active.size>=ROOM_PENDING) return send(id,reject("busy"));
      const task=run(id,packet);
      active.add(task);
      task.then(()=>active.delete(task));
    });
  } catch { socket.destroy(); }
  await Promise.all(active);
  if (!socket.destroyed) socket.end();
}
export function line(socket,limit,timeout) {
  return new Promise((resolve,reject)=>{
    let data=Buffer.alloc(0);
    const failed=()=>finish(null);
    const timer=setTimeout(failed,timeout);
    function finish(payload) {
      clearTimeout(timer);
      socket.off("data",ondata).off("error",failed).off("end",failed).off("close",failed);
      if (payload!==null) resolve(payload);
      else reject(Error("bad line"));
    }
    function ondata(chunk) {
      if (data.length+chunk.length>limit) return failed();
      data=Buffer.concat([data,chunk]);
      const end=data.indexOf(10);
      if (end!==-1) finish(end===data.length-1?data.subarray(0,end):null);
    }
    socket.on("data",ondata).once("error",failed).once("end",failed).once("close",failed);
  });
}
