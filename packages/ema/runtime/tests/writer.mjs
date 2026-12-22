// The Studio integration tests use the normal, private writer protocol.
// The synthetic actor's home and its grants are created by the caller.
import { Socket } from "node:net";
import { join } from "node:path";
import { Life } from "../life/service.mjs";
import { openGate } from "../life/gate.mjs";
import { continuity } from "../life/memory.mjs";
import { fixtureBook } from "../life/reading.mjs";
import { INSTALLED, ROOT, STATE } from "../life/identity.mjs";

const offline=()=>{throw Error("Unexpected connection or model request")};
Socket.prototype.connect=offline;
globalThis.fetch=offline;
if (INSTALLED || !/^\/tmp\/ema-(?:qq|t)-[^/]+$/.test(ROOT)) throw Error("Fixture home required");
process.umask(0o077);
const now=Date.now()/1000;
const life=await Life.open(join(ROOT,STATE),now,{brain:offline,fetch:offline,book:fixtureBook("Never copy this. ".repeat(500))});
let gate,stop=false;
try {
  life.next=Math.trunc(now)+600;
  life.persist();
  life.emit(now);
  gate=await openGate(life,continuity.projection);
  process.on("SIGTERM",()=>{stop=true;gate.interrupt()});
  console.log("ready");
  while (!stop && Date.now()/1000<now+20) await gate.wait(.1);
} finally { await gate?.close(); await life.close(); }
