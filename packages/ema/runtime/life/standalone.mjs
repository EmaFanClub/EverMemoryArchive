// Optional resident host. It adapts the same Life port, never runs a second clock.
import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { Life } from "./service.mjs";
import { openGate } from "./gate.mjs";
import { ROOT, ACTOR, STATE, INSTALLED } from "./identity.mjs";
import { owned, read, key } from "./io.mjs";
export { Life };
export { Book } from "./reading.mjs";

const here=import.meta.dirname;
const regular=path=>lstatSync(path,{throwIfNoEntry:false})?.isFile()===true;

// Use only fixed colocated entrypoints. No argv from the room and no payload
// or child diagnostics in service logs. Never retry a lost delivery receipt.
function invoke(name,packet,seconds,mode) {
  const file=join(here,name+".mjs");
  if (!regular(file)) throw Error("adapter unavailable");
  return new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,["--no-warnings",file,...(mode?[mode]:[])],
      {cwd:dirname(here),timeout:seconds*1000,killSignal:"SIGKILL",maxBuffer:512*1024,windowsHide:true},(err,out)=>{
        try {
          if (mode) return resolve(!err && out.trim()==="rejected" ? "rejected" :
            !err && out.trim()===(mode==="check"?"locked":"confirmed"));
          const lines=out.split(/\r?\n/).filter(s=>s.startsWith("LIFE "));
          if (lines.length!==1 || Buffer.byteLength(lines[0])>=80000 || err?.killed) throw Error();
          const result=JSON.parse(lines[0].slice(5));
          if (err && !result?.error) throw Error();
          resolve(result);
        } catch { reject(Error("transport")); }
      });
    child.stdin.on("error",()=>{}).end(packet?JSON.stringify(packet):undefined);
  });
}

async function browse({op,bvid}) {
  const result=await invoke("browser",op==="inspect"?{op,bvid}:{op},68);
  if (result.error==="auth") throw Object.assign(Error("session"),{code:"auth"});
  if (!result.page) throw Error("unavailable");
  return result.page;
}

function boundChannel(home) {
  if (!INSTALLED || resolve(home)!==join(ROOT,STATE)) return null;
  const path=join(here,"outside-grant.json");
  const grant=()=>owned(path,false,1024)?read(path):null;
  let spec;
  try { spec=grant(); } catch { return null; }
  const cli="private-route-cli";
  if (!spec || spec.actor!==ACTOR || !key(spec.pin) || !regular(join(here,cli+".mjs")) ||
      !regular(join(here,"private-route.mjs"))) return null;
  const ready=()=>{ try { return equal(grant(),spec); } catch { return false; } };
  const send=async (text,stamp,invitation,proof)=>ready()
    ? invoke(cli,{text,stamp,invitation,proof},9,"once") : "rejected";
  // Per-binding opt-in; defaults stay restricted to daytime after departure.
  send.anytime=spec.anytime===true;
  send.ready=ready;
  send.open=()=>ready() && invoke(cli,null,5,"check");
  return send;
}

export async function runOwner(home,options,{listen=openGate,channel=boundChannel}={}) {
  const life=await Life.open(home,options.clock(),options);
  let gate,stopped=false;
  function stop() { stopped=true;gate?.interrupt(); }
  process.on("SIGTERM",stop).on("SIGINT",stop);
  try {
    life.channel=channel(home);
    gate=await listen(life);
    await life.serve(gate,()=>stopped);
  } finally {
    process.off("SIGTERM",stop).off("SIGINT",stop);
    try { await gate?.close(); } finally { await life.close(); }
  }
}

if (import.meta.main) {
  process.umask(0o077);
  const home=process.env.LIFE_HOME;
  if (!INSTALLED || !regular(join(here,"plan.mjs")) || !home || resolve(home)!==join(ROOT,STATE))
    throw Error("Life requires a provisioned resident, its state and a decision adapter");
  await runOwner(resolve(home),{clock:()=>Date.now()/1000,brain:q=>invoke("plan",q,50),pumpCalls:true,
    ...(regular(join(here,"browser.mjs")) && {bili:browse})});
}
