// One Inspector request. The input can select a page or a preference, never
// an actor, path, query, route or operation on the resident.
import { lstatSync, readSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { actorBinding } from "../../src/cognition/actor-turn.ts";
import { contactFor, contactGrant } from "../../src/channel.ts";
import { DEFAULT_GLOBAL_CONFIG_PATH } from "../../src/config-types.ts";
import { ROOT, stateHome, privateGrant, permitted, installation } from "./identity.mjs";
import { exact, owned, read } from "../io.mjs";
import { isInboxMode, inboxReceipts as receipts, inboxReport } from "../../src/inbox-store.ts";
export { receipts };

const { actor:ACTOR, installed:INSTALLED }=installation();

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
function query(file,select) {
  const db = new DatabaseSync(file,{readOnly:true,timeout:300});
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    return select(db);
  } finally { db.close(); }
}

export function report(directory,request,now) {
  const selected = selection(request);
  if (!owned(directory,true,null) || realpathSync(directory)!==directory) throw Error("unbound");
  return inboxReport(directory,selected,now);
}

// A passive window is only a capability of one already-bound pair. A missing
// or incompatible host is unknown, never proof that its window was closed.
export function replyStatus(b,cfg,g,now) {
  try {
    const channel = cfg.activities.personas[b.persona].channelId;
    const route = contactFor("qqbot",channel,b.persona,cfg);
    if (!route || !contactGrant(b,g,route,now)) return "unknown";
    const file = resolve(cfg.world.dataDir,"qqbot-world.sqlite");
    if (file!==resolve(b.directory,"../../worlds/qqbot-world.sqlite") || file!==realpathSync(file) ||
        !lstatSync(file).isFile()) return "unknown";
    return query(file,db=>db.prepare("SELECT 1 FROM reply_windows WHERE channel_id=?"+
      " AND expires_at>? AND next_seq<=max_seq LIMIT 1").get(channel,now) ? "open":"closed");
  } catch { return "unknown"; }
}
async function passive(bound,now) {
  try {
    const [directory] = bound;
    const path = join(directory,"shared-access.json");
    if (!(privateFile(path)?.size<=8192)) return "unknown";
    const grant = read(path);
    if (grant.actor!==ACTOR || !permitted(bound,grant,now)) return "unknown";
    // Use the parser from the mounted host, not a second interpretation of its
    // account configuration. No plugin or configuration load without the grant.
    const plugin = realpathSync(join(ROOT,".penguin/data/plugins/node_modules/@penguinharness/use-ema"));
    const parser = pathToFileURL(join(plugin,"../ema/dist/config.js"));
    const {loadEmaGlobalConfig} = await import(parser.href);
    const cfg = loadEmaGlobalConfig(DEFAULT_GLOBAL_CONFIG_PATH);
    const b = actorBinding(join(cfg.personasDir,ACTOR),"default_project","studio:chat");
    if (b?.privateDir===directory && b.persona===ACTOR) return replyStatus(b,cfg,grant,now);
  } catch { /* No fallback route. */ }
  return "unknown";
}

async function inspect() {
  try {
    if (!INSTALLED) throw Error("uninstalled");
    const bound = privateGrant(stateHome());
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
