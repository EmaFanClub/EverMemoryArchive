// Project at the source. The SSH stream must never carry the raw snapshot,
// even for an invalid frame, a stale sequence or a broken client.
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { stateHome } from "./identity.mjs";
import { read } from "../io.mjs";
import { faults, transient, readHousehold, readHabitat } from "../../src/worlds/hd0-view.ts";
import { hd0House, hd0Shared } from "../../src/worlds/hd0-actions.ts";

const houseIds=hd0House.map(d=>d.id), sharedIds=hd0Shared.map(d=>d.id);

export function reduceFrame(s,monitor=false,now=Math.floor(Date.now()/1000)) {
  const {mode,fault}=s?.planner??{}, active=s?.status==="active", deferred=s?.status==="deferred";
  if (s?.schema!==1 || !["reading","browsing","resting"].includes(s.activity) ||
      ![s.at,s.seq,now].every(Number.isSafeInteger) || s.seq<0 || now<s.at) return {};
  const age=now-s.at;
  const stale=s.status==="stale" || age>=85;
  if (!stale && !(active && mode==="ready" && !fault || (active||deferred) && mode==="deciding" ||
    deferred && ["blocked","deferred"].includes(mode))) return {};
  const frame={seq:s.seq,age,status:stale?"stale":mode,activity:null,auth:false};
  if (stale) return frame;
  if (mode==="ready") frame.activity=s.activity;
  frame.auth=mode==="deferred" && fault==="auth";
  if (monitor && [s.since,s.next_at].every(Number.isSafeInteger)) {
    frame.timing={at:s.at,since:s.since,next:s.next_at,untilEnd:s.untilEnd===true};
    if (["deferred","blocked"].includes(mode) && faults.includes(fault)) frame.timing.fault=fault;
  }
  if ((monitor || mode==="ready") && Object.hasOwn(s,"habitat")) {
    const habitat=readHabitat(s.habitat);
    if (!habitat) return {};
    if (mode==="ready") frame.habitat=habitat;
    else frame.reference={activity:s.activity,habitat};
  }
  const physical=mode==="ready" || mode==="deciding" && (!fault || transient.includes(fault)) ||
    mode==="deferred" && transient.includes(fault);
  if (monitor && physical && Object.hasOwn(s,"home")) {
    const home=readHousehold(s.home,houseIds,sharedIds);
    if (!home) return {};
    frame.home=home;
  }
  return frame;
}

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
