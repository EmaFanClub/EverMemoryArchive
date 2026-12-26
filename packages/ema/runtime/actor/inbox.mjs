// One Inspector request. The input can select a page or a preference, never
// an actor, path, query, route or operation on the resident.
import { lstatSync, readSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { actorBinding, sharedRoute } from "../../src/cognition/actor-turn.ts";
import { DEFAULT_GLOBAL_CONFIG_PATH } from "../../src/config-types.ts";
import { ROOT, stateHome, permitted, installation } from "./identity.mjs";
import { exact, owned, read, save } from "../io.mjs";
import { projection } from "./continuity.mjs";

const { actor:ACTOR, installed:INSTALLED }=installation();

const modes = ["prompt","balanced","arrival"];
const bases = ["direct","reply","owner","contact","ordinary"];
const stages = ["queued","batched","session","submitted","returned","posted","done","failed",
  "changed","unrouted","observed","included","contextReturned","contextFailed"];
const times = ["queued","batched","session","submitted","returned","posted","closed"];
const limit = 20;
const valid = n => Number.isSafeInteger(n) && n >= 0;

export function selection(request) {
  if (exact(request,["before"]) && valid(request.before)) return request;
  if (exact(request,["mode"]) && modes.includes(request.mode)) return {before:0,mode:request.mode};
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

// No ref column, account or message body. The optional phone timestamp was
// introduced later and must not be inferred from submission or posting.
export function receipts(db,now,before=0) {
  if (!valid(before)) throw Error("invalid cursor");
  const phone = db.prepare("PRAGMA table_info(inbox)").all().some(c => c.name==="phone");
  const columns = phone ? [...times,"phone"] : times;
  const rows = db.prepare("SELECT rowid AS n,mode,basis,stage,size,attempts,"+columns.join(",")+
    " FROM inbox WHERE queued>? AND rowid<? ORDER BY rowid DESC LIMIT ?")
    .all(now-30*86400000,before || Number.MAX_SAFE_INTEGER,limit+1);
  for (const row of rows) {
    if (!modes.includes(row.mode) || !bases.includes(row.basis) || !stages.includes(row.stage) ||
        !valid(row.n) || !row.n || !valid(row.attempts) || !valid(row.queued) || !row.queued ||
        (row.size!==null && (!valid(row.size) || row.size>10000)) ||
        columns.some(k => row[k]!==null && (!valid(row[k]) || row[k]>4102444800000)))
      throw Error("invalid receipt");
  }
  return {rows:rows.slice(0,limit),more:rows.length>limit};
}
export function report(directory,request,now) {
  const {before,mode} = selection(request);
  if (!owned(directory,true,null) || realpathSync(directory)!==directory) throw Error("unbound");
  const preference = join(directory,"inbox-mode.json"), file = join(directory,"inbox.sqlite");
  const st = privateFile(preference);
  const page = privateFile(file) ? query(file,db=>receipts(db,now,before)) : {rows:[],more:false};
  let selected = "prompt";
  if (mode) {
    save(preference,{mode});
    selected = mode;
  } else if (st && st.size<=64) {
    const value = read(preference).mode;
    if (modes.includes(value)) selected = value;
  }
  return {v:1,mode:selected,...page};
}

// A passive window is only a capability of one already-bound pair. A missing
// or incompatible host is unknown, never proof that its window was closed.
export function replyStatus(b,cfg,g,now) {
  try {
    const actor = b.persona, pin = cfg.activities.personas[actor];
    const q = cfg.world.qqbot, channel = pin.channelId;
    if (g.v!==1 || g.actor!==actor || g.key!==b.key || g.source!==b.source ||
        g.space!==b.space || g.project!==b.project || !valid(g.since) || !g.since || g.since>now ||
        pin.world!=="qqbot" || pin.allowRouteDrift!==false || !channel.startsWith("qqbot:group:") ||
        !q?.appId || q.defaultPersona!==actor || cfg.world.bindings.qqbot!==actor) return "unknown";
    const groups = q.observerGroups, links = q.observerGroupMap;
    const users = Object.entries(q.observerUserMap ?? {}).filter(([,id]) => String(id)!==String(q.observerBotUserId));
    if (!Array.isArray(groups) || groups.length!==1 || !groups[0] || users.length!==1 ||
        Object.keys(links).length!==1 || String(links[channel] ?? links[channel.slice(12)])!==String(groups[0]))
      return "unknown";
    const [[user,id]] = users;
    const account = JSON.stringify([String(q.appId),String(groups[0])]);
    if (!user || !id || /^(obs|bot):/.test(user) ||
        g.route!==sharedRoute({world:"qqbot",channel,account,people:[user,"obs:"+id]})) return "unknown";
    const file = resolve(cfg.world.dataDir,"qqbot-world.sqlite");
    if (file!==resolve(b.directory,"../../worlds/qqbot-world.sqlite") || file!==realpathSync(file) ||
        !lstatSync(file).isFile()) return "unknown";
    return query(file,db=>db.prepare("SELECT 1 FROM reply_windows WHERE channel_id=?"+
      " AND expires_at>? AND next_seq<=max_seq LIMIT 1").get(channel,now) ? "open":"closed");
  } catch { return "unknown"; }
}
async function passive(bound,now) {
  try {
    const directory = dirname(bound[0]);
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
    const bound = projection(stateHome(),ROOT);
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
    const directory = dirname(bound[0]), now = Date.now();
    return {...report(directory,request,now),passive:await passive(bound,now)};
  } catch { return {unavailable:true}; }
}
if (import.meta.main) process.stdout.write(JSON.stringify(await inspect())+"\n");
