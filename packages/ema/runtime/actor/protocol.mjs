// Resident socket protocol. This module must never run a CLI when bundled.
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { record } from "../io.mjs";
import { frames, FRAME_BYTES, encounterGreeting, readFrame, replaced, roomFrame } from "../../src/worlds/room-wire.ts";

export { FRAME_BYTES, encounterGreeting, roomFrame };
export { projectionFrame } from "../../src/worlds/room-wire.ts";
// The paired installation and the offline adoption check share this filename.
export const pipe = home => join(home,"books.sock");

// Start in order. A slow action must never delay or consume a withdrawal.
export function roomEvent(session,frame,fail) {
  if (!record(frame) || typeof frame.type!=="string" ||
      Object.hasOwn(frame,"op") || Object.hasOwn(frame,"client")) return fail();
  try {
    const work=session.onEvent(frame);
    if (work) Promise.resolve(work).catch(()=>fail());
  } catch { fail(); }
}

// Each admitted socket owns exactly one peer. There is no address field,
// reply lookup or other capability reachable from the live frame reader.
export async function serveEncounter(socket,open) {
  let session, closed=false, admitted=false;
  const early=()=>socket.destroy();
  function admit() {
    if (admitted) return;
    socket.pause().off("data",early).off("end",early);
    admitted=true;
    socket.write(encounterGreeting+"\n");
  }
  function close(reason) {
    if (closed) return;
    closed=true;
    // A normal net.Socket already ends its writer on incoming EOF.
    if (!socket.destroyed && !socket.writableEnded)
      socket.end(reason==="replaced" ? replaced+"\n" : undefined,()=>socket.destroy());
  }
  function send(value) {
    if (closed || socket.destroyed || socket.writableEnded) return false;
    try {
      const text=roomFrame(value);
      admit(); // The actor can push while opening, before returning a session.
      if (socket.write(text)) return true;
    }
    catch { /* A bad frame is not a successful delivery. */ }
    socket.destroy();
    return false;
  }
  try {
    // Refuse pipelined input while the actor is still opening this page.
    socket.once("data",early).once("end",early).resume();
    session=await open({client:randomUUID(),send,close});
    if (closed || socket.destroyed || socket.writableEnded) return;
    admit();
    await frames(socket.iterator({destroyOnReturn:false}),FRAME_BYTES,text=>{
      if (!closed && !socket.destroyed) roomEvent(session,readFrame(text),close);
    });
  } catch { socket.destroy(); }
  finally {
    close();
    session?.close();
  }
}

// Unlike live frames the mode must be a single line, with no queued event.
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
