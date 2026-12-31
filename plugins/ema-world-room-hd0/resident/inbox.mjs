// One Inspector request. The input can select a page or a preference, never
// an actor, path, query, route or operation on the resident.
import { lstatSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { resolveWorldHubConnection, requestWorldHubEndpoint } from "@prism-shadow/ema-penguin/world-connection.js";
import { ROOT, stateHome, privateGrant, permitted, installation } from "@prism-shadow/ema-actor/runtime/actor/identity.mjs";
import { digest, exact, owned, read } from "@prism-shadow/ema-actor/runtime/io.mjs";
import { isInboxMode, inboxReceipts as receipts, inboxReport } from "@prism-shadow/ema-cognition/inbox-store.js";
export { receipts };

// Provisioning belongs beside this command, not beside the shared library.
const identity = installation(import.meta.dirname);
const { actor:ACTOR, installed:INSTALLED } = identity;

const valid = n => Number.isSafeInteger(n) && n >= 0;

export function selection(request) {
  if (exact(request,["before"]) && valid(request.before)) return request;
  if (exact(request,["mode"]) && isInboxMode(request.mode)) return {before:0,mode:request.mode};
  throw Error("invalid selection");
}
function privateFile(path) {
  const st = lstatSync(path,{throwIfNoEntry:false});
  if (st && (!owned(path,false,null) || realpathSync(path)!==path)) throw Error("invalid file");
  return st;
}
export function report(directory,request,now) {
  const selected = selection(request);
  if (!owned(directory,true,null) || realpathSync(directory)!==directory) throw Error("unbound");
  return inboxReport(directory,selected,now);
}

// A passive window is only a capability of one already-bound pair. A missing
// or incompatible host is unknown, never proof that its window was closed.
async function passive(bound,now) {
  try {
    const [directory] = bound;
    const path = join(directory,"shared-access.json");
    if (!(privateFile(path)?.size<=8192)) return "unknown";
    const grant = read(path);
    if (grant.actor!==ACTOR || !permitted(bound,grant,now)) return "unknown";
    // Query the authenticated owner of the live World, never a stale adapter database.
    const hub = await resolveWorldHubConnection({dataRoot:join(ROOT,".penguin/data"),timeoutMs:1500});
    if (!hub?.token) return "unknown";
    const proof = digest(JSON.stringify([grant.key,grant.source,grant.route,grant.since]));
    const result = await requestWorldHubEndpoint(hub,"/world/activity/status?persona="+encodeURIComponent(ACTOR),
      {headers:{"x-ema-pair":proof}}, {timeoutMs:2000});
    if (permitted(bound,grant,Date.now()) && ["open","closed"].includes(result?.passive))
      return result.passive;
  } catch { /* No fallback route. */ }
  return "unknown";
}

async function inspect() {
  try {
    if (!INSTALLED) throw Error("uninstalled");
    const bound = privateGrant(stateHome(identity), ROOT, identity);
    if (!bound) throw Error("unbound");
    const buf = Buffer.alloc(73);
    let n = 0;
    while (n < buf.length) {
      const count = readSync(0,buf,n,buf.length-n);
      if (!count) break;
      n += count;
    }
    if (n > 72) throw Error("invalid request");
    const request = JSON.parse(buf.toString("utf8",0,n));
    const now = Date.now();
    return {...report(bound[0],request,now),passive:await passive(bound,now)};
  } catch { return {unavailable:true}; }
}
if (import.meta.main) process.stdout.write(JSON.stringify(await inspect())+"\n");
