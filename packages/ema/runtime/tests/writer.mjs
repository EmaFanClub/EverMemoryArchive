// The Studio integration tests use the normal, private writer protocol.
// The synthetic actor's home and its grants are created by the caller.
import { Socket } from "node:net";
import { join } from "node:path";
import { openActor } from "./offline.mjs";
import { openGate } from "./gate.mjs";
import { continuity } from "../actor/memory.mjs";
import { fixtureBook } from "../hd0/reading.mjs";
import { ROOT, installation } from "../actor/identity.mjs";

const { installed:INSTALLED, state:STATE }=installation();

const offline=()=>{throw Error("Unexpected connection or model request")};
Socket.prototype.connect=offline;
globalThis.fetch=offline;
if (INSTALLED || !/^\/tmp\/ema-(?:qq|t)-[^/]+$/.test(ROOT)) throw Error("Fixture home required");
process.umask(0o077);
const now=Date.now()/1000;
const life=await openActor(join(ROOT,STATE),now,{observe:offline,fetch:offline,book:fixtureBook("Never copy this. ".repeat(500))});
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
