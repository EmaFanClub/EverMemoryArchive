// Installed SSH entry. Stdin selects neither a resident nor a socket mode.
import { lstatSync, realpathSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { installation, stateHome } from "@prism-shadow/ema-actor/runtime/actor/identity.mjs";
import { pipe } from "./protocol.mjs";
import { encounterGreeting, frames, FRAME_BYTES, projectionBytes, readFrame } from "../src/room-wire.ts";

function endpoint() {
  if (!process.env.EMA_EXPECTED_SERVICE || !process.env.EMA_EXPECTED_ACTOR ||
      lstatSync(join(import.meta.dirname,"identities.json")).size>1048576) throw Error("invalid installation");
  const home=stateHome(installation(import.meta.dirname));
  if (realpathSync(join(home,"../current/life"))!==import.meta.dirname) throw Error("installation changed");
  const path=pipe(home), stat=lstatSync(path);
  if (!stat.isSocket() || stat.uid!==process.getuid() || stat.mode & 0o077) throw Error("invalid socket");
  return {path,stat};
}

export async function relay(socket,input,output,mode,verify=()=>{}) {
  const page=mode==="encounter";
  const lost=()=>socket.destroy();
  let deadline=setTimeout(lost,2000);
  let ready=false;
  function end() {
    input.off("close",lost);
    if (!page || !ready) return lost();
    if (socket.destroyed || socket.writableEnded) return;
    // Flush events already written. No new confirmation may reach a gone page.
    deadline=setTimeout(lost,2000);
    socket.end();
  }
  function forward(chunk) {
    // Watchers keep stdin open only as a lifetime signal. Never queue an
    // early write for later admission or pass it to another socket reader.
    if (!page || !ready) return lost();
    try {
      verify();
      if (!socket.write(chunk)) lost();
    } catch { lost(); }
  }
  input.on("data",forward).once("end",end).once("error",lost).once("close",lost);
  output.once("error",lost).once("close",lost);
  try {
    if (!page && mode!=="watch" && mode!=="monitor") throw Error("bad mode");
    if (input.destroyed || input.readableEnded || input.readableLength || output.destroyed) throw Error("bad stream");
    verify();
    socket.write(mode+"\n");
    const limit=page?FRAME_BYTES:projectionBytes(mode==="monitor");
    await frames(socket,limit,text=>{
      if (socket.destroyed || input.readableEnded) return;
      verify();
      if (!page) readFrame(text);
      if (!ready) {
        if (page && text!==encounterGreeting) throw Error("unpaired");
        clearTimeout(deadline);
        ready=true;
      }
      if (!output.write(text+"\n")) throw Error("busy");
    });
    if (!ready) throw Error("unpaired");
  } finally {
    clearTimeout(deadline);
    input.off("data",forward).off("end",end).off("error",lost).off("close",lost).pause();
    output.off("error",lost).off("close",lost);
    socket.destroy();
  }
}

if (import.meta.main) {
  try {
    const args=process.argv.slice(2);
    let mode;
    if (args.length===1 && args[0]==="--encounter") mode="encounter";
    else if (args.length===1 && args[0]==="--watch") mode="watch";
    else if (args.length===2 && args[0]==="--watch" && args[1]==="--monitor") mode="monitor";
    else throw Error("bad arguments");
    const {path,stat}=endpoint();
    await relay(createConnection(path),process.stdin,process.stdout,mode,()=>{
      const current=endpoint().stat;
      if (current.ino!==stat.ino || current.dev!==stat.dev) throw Error("socket changed");
    });
  } catch { process.exitCode=1; }
}
