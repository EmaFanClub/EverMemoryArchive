// Project at the source. The SSH stream must never carry the raw snapshot,
// even for an invalid frame, a stale sequence or a broken client.
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { stateHome } from "./identity.mjs";
import { read } from "../io.mjs";
import { reduceFrame } from "../hd0/frame.mjs";

async function flow(monitor,one) {
  const end=performance.now()+86400000;
  let previous;
  do {
    let frame;
    try { frame=reduceFrame(read(join(stateHome(),"now.json")),monitor); }
    catch { frame={}; }
    // Emit one content-free invalidation on loss of trust. Silence would
    // leave the last valid frame actionable until its client lease expires.
    const stamp=frame.seq??null;
    if (stamp!==previous || frame.status==="stale") {
      if (!process.stdout.write(JSON.stringify(frame)+"\n")) await once(process.stdout,"drain");
      previous=stamp;
    }
    if (one) return;
    await sleep(200);
  } while (performance.now()<end);
}
if (import.meta.main) {
  process.stdout.on("error",e=>{process.exit(e.code==="EPIPE"?0:1)});
  await flow(process.argv.includes("--monitor"),process.argv.includes("--once"));
}
