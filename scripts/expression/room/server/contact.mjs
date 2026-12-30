import { spawn } from "node:child_process";
import { encounterGreeting, FRAME_BYTES, frames, readFrame, replaced, roomFrame } from "../../../../packages/ema/src/worlds/room-wire.ts";
import { residentCommand } from "./resident.mjs";

// One authenticated page owns one SSH stream. Never route a response by
// a client field, share a mailbox, reconnect a failed write or replay it.
export function remoteRoom(host,{launch=spawn}={}) {
  const args=residentCommand(host,{encounter:true});
  const links=new Set();
  let closed=false;

  function open({send,close}) {
    if (closed || links.size>=4) throw Error("busy");
    const child=launch("ssh",args,{stdio:["pipe","pipe","ignore"],shell:false,windowsHide:true});
    const ready=Promise.withResolvers();
    let paired=false, ended=false;
    // Wait for the actor's admission before disclosing a single page event.
    // A quiet admitted page has no idle deadline.
    const admission=setTimeout(disconnected,15000);
    admission.unref();
    function end(reason,local=false) {
      if (ended) return;
      ended=true;
      clearTimeout(admission);
      links.delete(disconnected);
      ready.resolve();
      if (local && paired) child.stdin.end();
      else if (!child.killed) child.kill();
      if (!local) close(reason);
    }
    function disconnected() { end(); }
    async function onEvent(frame) {
      // Return a closable connection immediately, not an orphaned SSH open.
      // Only writers wait for admission, in their original order.
      await ready.promise;
      if (ended) throw Error("disconnected");
      try {
        if (child.stdin.write(roomFrame(frame))) return;
      } catch { /* Never retry an unconfirmed write. */ }
      disconnected();
      throw Error("disconnected");
    }

    links.add(disconnected);
    child.once("error",disconnected).once("close",disconnected);
    child.stdin.on("error",disconnected);
    frames(child.stdout,FRAME_BYTES,text=>{
      if (ended) return;
      if (!paired) {
        if (text!==encounterGreeting) throw Error("unpaired");
        clearTimeout(admission);
        paired=true;
        ready.resolve();
      } else if (text===replaced) end("replaced");
      else if (send(readFrame(text))===false) disconnected();
    }).then(disconnected,disconnected);
    return {onEvent,close:()=>end(undefined,true)};
  }

  return {
    open,
    close() {
      closed=true;
      for (const disconnect of links) disconnect();
    },
  };
}
