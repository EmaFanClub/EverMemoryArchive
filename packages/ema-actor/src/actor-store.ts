import { closeSync, openSync, linkSync, unlinkSync, readdirSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { ActorSession } from "./cognition/actor-session.js";

export const ACTOR_STORE_FILE = "actor.sqlite";

export interface ActorMessage {
  /** One-based start of the committed batch. An independent ACK has no pair. */
  actorTurn?: number;
  os?: string;
  role: "user" | "companion";
  speaker: string;
  world?: string;
  channel?: string;
  text: string;
  at: string;
  senderName?: string;
  senderId?: string;
}

export interface ActorStoreMeta {
  personaId: string;
  agentId: string;
  resetId?: string;
  actorSession?: ActorSession;
  title: string;
  updatedAt: string;
  worldRouteSessionId?: string;
}
export type ActorStoreMessage = ActorMessage & { id: string };
export type ActorStoreChat<M extends ActorStoreMessage = ActorStoreMessage> = ActorStoreMeta & { messages: M[] };
type Receipt = { fp:string; phase:"claimed"|"failed"|"done"; at:number };
type Visit = (message: ActorStoreMessage, position: number) => unknown;
type State = { meta?: ActorStoreMeta; count: number };
type Code = "damaged" | "unavailable" | "changed";

export class ActorStoreError extends Error {
  readonly code: Code;
  constructor(code: Code) {
    super({
      damaged: "聊天存档格式异常，已保留原文件。请先检查备份。",
      unavailable: "暂时无法读取或保存聊天存档，请稍后再试。",
      changed: "本轮期间聊天存档已变化，未覆盖。请刷新查看。",
    }[code]);
    this.code = code;
  }
  get status() { return this.code === "unavailable" ? 503 : 409; }
}

/**
 * Bounded projection of legacy JSON snapshots. Split just the requested
 * top-level array, never on newlines or a substring of a message. JSON.parse
 * still validates each row and the entire envelope. A partial result is not
 * usable: callers must only return the projection after this function returns.
 */
export function historyWindow(
  fd: number, field: "messages" | "memoryIndex", take: (row: unknown) => void,
): Record<string, unknown> {
  const {fstatSync,readSync} = process.getBuiltinModule("node:fs");
  const before = fstatSync(fd, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n ||
      (field === "messages" && process.getuid && before.uid !== BigInt(process.getuid()))) throw Error("Invalid history file");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunk = Buffer.allocUnsafe(64 * 1024);
  let keyStart = -1, target = false;
  let depth = 0, quoted = false, escape = false;
  let inside = false, seen = false, first = true;
  let envelope = "", part = "";
  let bytes = 0;
  // The bound is per record, not per lifetime. A pathological single record
  // cannot make the foreground process allocate the whole archive.
  const bound = 32 * 1024 * 1024;
  while (true) {
    const n = readSync(fd, chunk, 0, chunk.length, null);
    const s = decoder.decode(chunk.subarray(0, n), { stream: n !== 0 });
    bytes += n;
    let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (escape) { escape = false; continue; }
      if (quoted && c === "\\") { escape = true; continue; }
      if (c === '"') {
        if (!quoted && depth === 1) keyStart = part.length + i - from;
        quoted = !quoted;
        continue;
      }
      if (quoted) continue;
      if (c === ":" && depth === 1) {
        part += s.slice(from, i);
        from = i;
        target = JSON.parse(part.slice(keyStart)) === field;
        if (target && seen) throw Error("Repeated history field");
        if (target) seen = true;
      } else if (c === "[" && depth === 1 && target) {
        inside = true;
        target = false;
        envelope = part + s.slice(from, i + 1);
        part = "";
        from = i + 1;
      } else if (inside && depth === 2 && (c === "," || c === "]")) {
        part += s.slice(from, i);
        if (part.length > bound) throw Error("History row too large");
        if (c === "," || !first || !/^[\x20\r\n\t]*$/.test(part)) take(JSON.parse(part));
        first = false;
        part = "";
        from = i + 1;
        if (c === "]") {
          inside = false;
          part = envelope + "]";
          envelope = "";
        }
      }
      if (c === "[" || c === "{") depth++;
      if (c === "]" || c === "}") depth--;
    }
    part += s.slice(from);
    if (part.length > bound || BigInt(bytes) > before.size) throw Error("Invalid history size");
    if (!n) break;
  }
  const after = fstatSync(fd, { bigint: true });
  if (!seen || inside || BigInt(bytes) !== before.size || before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw Error("Invalid history");
  const header = JSON.parse(part);
  if (!Array.isArray(header?.[field]) || header[field].length) throw Error("Invalid history field");
  return header;
}

// The paired Room can run this projection on the bound host without loading
// executable code from the remote persona, or receiving any write operations.
function makeReader(stream: typeof historyWindow, Failure: typeof ActorStoreError, filename: string) {
  const fs = process.getBuiltinModule("node:fs");
  const { basename, join, resolve } = process.getBuiltinModule("node:path");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  function check<T>(operation: () => T): T {
    try { return operation(); }
    catch (error) {
      if (error instanceof Failure) throw error;
      const e = error as NodeJS.ErrnoException & {errcode?:number};
      const invalid = error instanceof SyntaxError || e.code === "ERR_ENCODING_INVALID_ENCODED_DATA" ||
        [1, 11, 26].includes((e.errcode ?? 0) & 255);
      throw new Failure(invalid ? "damaged" : "unavailable");
    }
  }
  function present(path: string, directory = false) {
    const s = fs.lstatSync(path, {throwIfNoEntry:false});
    if (s && ((directory ? !s.isDirectory() : !s.isFile() || s.nlink !== 1) ||
        (process.getuid && s.uid !== process.getuid()))) throw new Failure("unavailable");
    return s;
  }
  function readJSON(path: string) {
    const bytes = fs.readFileSync(path);
    return JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(bytes));
  }
  function owner(dir: string) {
    const st = present(dir,true);
    if (!st) return "";
    const original = fs.realpathSync(dir);
    if (original !== dir && !(process.platform === "win32" && original.toLowerCase() === dir.toLowerCase()))
      throw new Failure("unavailable");
    const marker = join(dir,".creation.json"), s = present(marker);
    if (!s) return "";
    if (s.size > 65536) throw new Failure("damaged");
    const record = readJSON(marker);
    if (record?.registered !== true || record.syncResult?.personaId !== basename(dir) ||
        typeof record.instance !== "string" || !/^[a-f0-9-]{36}$/.test(record.instance)) throw new Failure("changed");
    return record.instance as string;
  }
  function database(path: string) {
    const s = present(path);
    for (const suffix of ["-journal","-shm","-wal"]) {
      if (present(path+suffix) && !s) throw new Failure("damaged");
    }
    if (s && !s.size) throw new Failure("damaged");
    return !!s;
  }
  function parseMeta(value: unknown, dir: string): ActorStoreMeta {
    const meta = value as ActorStoreMeta;
    if (!meta || meta.personaId !== basename(dir) || "messages" in meta) throw new Failure("damaged");
    return meta;
  }
  function message(raw: unknown) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Failure("damaged");
    return raw as ActorStoreMessage;
  }
  function legacy(dir: string, visit?: Visit, from = 0): State {
    const path = join(dir,"chat-session.json");
    if (!present(path)) return {count:0};
    const fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      let count = 0;
      const header = stream(fd,"messages", raw => {
        const row = message(raw);
        if (count >= from && visit?.(row,count) === false) visit = undefined;
        count++;
      });
      delete header.messages;
      return { meta:parseMeta(header,dir), count };
    } catch (err) {
      if (err instanceof Failure) throw err;
      throw new Failure("damaged");
    } finally { fs.closeSync(fd); }
  }
  function state(db: DatabaseSync, dir: string, instance: string): State {
    const info = db.prepare(`SELECT persona,instance,meta,n,
      (SELECT coalesce(max(seq)+1,0) FROM messages) AS size,
      (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('messages','receipts')) AS tables
      FROM metadata WHERE id=1`).get();
    if (!info || info.persona !== basename(dir) || !Number.isSafeInteger(info.n) ||
        db.prepare("PRAGMA user_version").get()?.user_version !== 1 ||
        info.tables !== 2 || info.size !== info.n || (info.meta === null && info.n !== 0)) throw new Failure("damaged");
    if (info.instance !== instance) throw new Failure("changed");
    const meta = info.meta === null ? undefined : parseMeta(JSON.parse(String(info.meta)),dir);
    return {meta, count:info.n as number};
  }
  function rows(db: DatabaseSync, from: number, count: number, visit: Visit) {
    if (from===count) return;
    let pos = from;
    for (const m of db.prepare("SELECT seq,body FROM messages WHERE seq>=? ORDER BY seq").iterate(from)) {
      if (m.seq !== pos) throw new Failure("damaged");
      if (visit(message(JSON.parse(String(m.body))),pos++) === false) return;
    }
    if (from <= count && pos !== count) throw new Failure("damaged");
  }
  function readOnly<T>(path: string, visit: (db:DatabaseSync)=>T) {
    const db = new DatabaseSync(path,{readOnly:true,timeout:500});
    try {
      db.exec("PRAGMA trusted_schema=OFF; BEGIN");
      return visit(db);
    } finally { db.close(); }
  }
  function open<T>(dir:string, expected:string|undefined, query:(db:DatabaseSync,info:State)=>T, fallback:()=>T) {
    return check(()=>{
      const instance = owner(dir), path = join(dir,filename);
      if (expected!==undefined && instance!==expected) throw new Failure("changed");
      return database(path) ? readOnly(path,db=>query(db,state(db,dir,instance))) : fallback();
    });
  }
  function scan(directory:string, visit?:Visit, from=0, expected?:string) {
    const dir = resolve(directory);
    return open(dir,expected,(db,info)=>{
      if (visit) rows(db,from,info.count,visit);
      return info.meta;
    },()=>legacy(dir,visit,from).meta);
  }
  return { check, present, readJSON, owner, database, message, legacy, state, rows, readOnly, open, scan };
}

const reader = makeReader(historyWindow,ActorStoreError,ACTOR_STORE_FILE);
export const scanActorLog = reader.scan;
export function scanActorLogSource() {
  return `(${makeReader})(${historyWindow},${ActorStoreError},${JSON.stringify(ACTOR_STORE_FILE)}).scan`;
}

const hex = /^[0-9a-f]{64}$/;
function entry(key: string, value: unknown): Receipt {
  const row = value as Receipt;
  if (!hex.test(key) || !row || typeof row.fp !== "string" || !hex.test(row.fp) ||
      !["claimed","done","failed"].includes(row.phase) || !Number.isSafeInteger(row.at))
    throw new ActorStoreError("damaged");
  return {fp:row.fp,phase:row.phase,at:row.at};
}

// Read a single old proof for a status probe, or import all proofs on first write.
// A prior per-key receipt takes precedence over the same fingerprint in SQLite.
function oldReceipts(directory: string, visit: (key: string, row: Receipt) => void, key?: string) {
  const dir = join(directory,".turns"), path = join(dir,"receipts.sqlite");
  if (!reader.present(dir,true)) return;
  if (key && !hex.test(key)) throw new ActorStoreError("damaged");
  if (reader.database(path)) reader.readOnly(path,db=>{
    const sql = "SELECT key,fp,phase,at FROM receipts" + (key ? " WHERE key=?" : "");
    for (const row of db.prepare(sql).iterate(...(key ? [key] : []))) {
      const id = String(row.key);
      visit(id,entry(id,row));
    }
  });
  for (const id of key ? [key] : readdirSync(dir)) {
    if (!hex.test(id)) continue;
    const file = join(dir,id);
    if (reader.present(file)) visit(id,entry(id,reader.readJSON(file)));
  }
}

function insertRows(db:DatabaseSync) {
  const stmt = db.prepare("INSERT INTO messages(seq,body) VALUES(?,?)");
  return (m:ActorStoreMessage,seq:number) => {
    stmt.run(seq,JSON.stringify(m));
  };
}
function saveMeta(db:DatabaseSync, {messages:_,...meta}:ActorStoreMeta & {messages?:ActorStoreMessage[]}, count:number) {
  db.prepare("UPDATE metadata SET meta=?,n=? WHERE id=1").run(JSON.stringify(meta),count);
}

// Build the first complete snapshot off-path. Publishing by exclusive link,
// never rename-over, lets simultaneous openers converge on one committed DB.
function install(directory:string, file:string, instance:string) {
  const tmp = join(directory,".actor-"+randomUUID()+".sqlite");
  closeSync(openSync(tmp,"wx",0o600));
  try {
    const db = new DatabaseSync(tmp);
    try {
      db.exec(`BEGIN IMMEDIATE;
        PRAGMA user_version=1;
        CREATE TABLE metadata(id INTEGER PRIMARY KEY CHECK(id=1),persona TEXT NOT NULL,
          instance TEXT NOT NULL,meta TEXT,n INTEGER NOT NULL);
        CREATE TABLE messages(seq INTEGER PRIMARY KEY,body TEXT NOT NULL CHECK(json_type(body)='object'),
          id TEXT AS (json_extract(body,'$.id')) VIRTUAL);
        CREATE INDEX by_message_id ON messages(id);
        CREATE TABLE receipts(key TEXT PRIMARY KEY,fp TEXT NOT NULL,phase TEXT NOT NULL,at INTEGER NOT NULL) WITHOUT ROWID;`);
      const {meta,count} = reader.legacy(directory,insertRows(db));
      db.prepare("INSERT INTO metadata VALUES(1,?,?,?,?)")
        .run(basename(directory),instance,meta ? JSON.stringify(meta) : null,count);
      const put = db.prepare(`INSERT INTO receipts VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET
        phase=excluded.phase,at=excluded.at WHERE receipts.fp=excluded.fp`);
      oldReceipts(directory,(key,{fp,phase,at})=>{
        if (!put.run(key,fp,phase,at).changes) throw new ActorStoreError("damaged");
      });
      db.exec("COMMIT");
    } finally { db.close(); }
    if (reader.owner(directory)!==instance) throw new ActorStoreError("changed");
    try { linkSync(tmp,file); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  } finally { unlinkSync(tmp); }
}

const owners = new WeakMap<object,string>();

function confirmed(db:DatabaseSync, id:string, legacyId:string|undefined, world:string|undefined,
  pending?:ActorStoreMessage[], first=0) {
  const matches=(m:ActorStoreMessage)=>m.role==="companion" && (m.id===id || m.id===legacyId && m.world===world);
  for (let i=first;pending && i<pending.length;++i) {
    if (matches(pending[i])) return true;
  }
  for (const row of db.prepare("SELECT body FROM messages WHERE id IN (?,?)").iterate(id,legacyId ?? null)) {
    if (matches(JSON.parse(String(row.body)))) return true;
  }
  return false;
}

// seq is a primary key; n == max(seq)+1 plus n nonnegative rows proves continuity.
function packedMessages<M extends ActorStoreMessage>(db: DatabaseSync, count: number): M[] {
  if (!count) return [];
  let packed:string;
  try {
    const row=db.prepare("SELECT group_concat(body) AS batch FROM (SELECT body FROM messages WHERE seq>=0 ORDER BY seq)").get();
    packed="["+row?.batch+"]";
  } catch (err) {
    const e=err as NodeJS.ErrnoException & {errcode?:number};
    if (e.errcode!==18 && e.code!=="ERR_STRING_TOO_LONG" &&
        !(err instanceof RangeError && err.message==="Invalid string length")) throw err;
    const batch:M[]=[];
    reader.rows(db,0,count,m=>batch.push(m as M));
    return batch;
  }
  const batch:M[]=JSON.parse(packed);
  if (batch.length!==count) throw new ActorStoreError("damaged");
  batch.forEach(reader.message);
  return batch;
}

/** One actor directory; every operation closes its handle before returning.
 * Only the existing foreground queue spans inference or delivery. */
export class ActorStore<M extends ActorStoreMessage = ActorStoreMessage> {
  readonly directory: string;
  readonly file: string;
  readonly instance: string;

  constructor(directory:string) {
    this.directory = resolve(directory);
    this.file = join(this.directory,ACTOR_STORE_FILE);
    this.instance = reader.check(()=>reader.owner(this.directory));
  }

  private verify() {
    if (reader.owner(this.directory) !== this.instance) throw new ActorStoreError("changed");
  }

  /** Only a writer may ask SQLite to replay its rollback journal before a
   * preflight read. Never create the store or remove a sidecar on a probe. */
  recover():this {
    return reader.check(()=>{
      if (reader.present(this.file+"-journal") && reader.database(this.file)) {
        this.verify();
        const db=new DatabaseSync(this.file,{timeout:1000});
        try {
          db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
          reader.state(db,this.directory,this.instance);
        } finally { db.close(); }
      }
      return this;
    });
  }

  private query<T>(read:(db: DatabaseSync,info:State)=>T, legacy:()=>T) {
    return reader.open(this.directory,this.instance,read,legacy);
  }
  private transact<T>(write:(db:DatabaseSync,state:State)=>T, beforeInstall?:()=>T|undefined):T {
    return reader.check(()=>{
      this.verify();
      if (!reader.database(this.file)) {
        const prior=beforeInstall?.();
        if (prior!==undefined) return prior;
        install(this.directory,this.file,this.instance);
        if (!reader.database(this.file)) throw new ActorStoreError("changed");
      }
      const db = new DatabaseSync(this.file,{timeout:1000});
      try {
        db.exec("PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
        const result = write(db,reader.state(db,this.directory,this.instance));
        this.verify();
        db.exec("COMMIT");
        return result;
      } finally { db.close(); } // SQLite rolls back any uncommitted transaction.
    });
  }

  private bind<T extends object>(value:T) {
    owners.set(value,this.file+"\0"+this.instance);
    return value;
  }
  private current(seed:ActorStoreMeta, saved?:ActorStoreMeta) {
    const original = owners.get(seed);
    if (seed.personaId !== basename(this.directory) || seed.resetId !== saved?.resetId ||
        (original && (!saved || original !== this.file+"\0"+this.instance)))
      throw new ActorStoreError("changed");
  }

  scan(visit?:(message:M,index:number)=>unknown, from=0):ActorStoreMeta|undefined {
    const meta = reader.scan(this.directory,visit as Visit,from,this.instance);
    return meta && this.bind(meta);
  }
  head() { return this.scan(); }
  /** A matching version skips decoding rows. Appends change count even at the
   * same timestamp; resetId, installation and file identity fence replacements. */
  read(unchanged?: (version:string)=>boolean):ActorStoreChat<M>|undefined {
    const matches = (info?:State) => {
      if (!unchanged) return false;
      const file = info ? this.file : join(this.directory,"chat-session.json");
      const stat = reader.present(file);
      // Claiming a private turn writes the same database, not the chat.
      // Only legacy immutable JSON snapshots need file times as a revision.
      return !!stat && unchanged(JSON.stringify([
        file,this.instance,stat.dev,stat.ino,info ?? [stat.size,stat.mtimeMs,stat.ctimeMs],
      ]));
    };
    return this.query((db,info)=>info.meta && !matches(info)
      ? this.bind({...info.meta,messages:packedMessages<M>(db,info.count)}) : undefined,()=>{
      if (matches()) return;
      const batch:M[]=[];
      const {meta}=reader.legacy(this.directory,m=>batch.push(m as M));
      return meta && this.bind({...meta,messages:batch});
    });
  }
  unique(id:string):M|undefined {
    const matches:M[]=[];
    this.query(db=>{
      for (const item of db.prepare("SELECT body FROM messages WHERE id=? LIMIT 2").iterate(id))
        matches.push(JSON.parse(String(item.body)));
    },()=>{reader.legacy(this.directory,m=>{
      if (m.id===id) matches.push(m as M);
      return matches.length<2;
    });});
    return matches.length===1 ? matches[0] : undefined;
  }

  /** Only sends may claim. Check for an existing answer under the same
   * transaction that takes the key, before handing the turn to the actor. */
  turn(key:string, view:"receipt"|"pair"|"chat", claim?:{fp:string}) {
    const input="msg_u_"+key, reply="msg_c_"+key;
    const next=claim && entry(key,{fp:claim.fp,phase:"claimed",at:Date.now()});
    let row:Receipt|undefined, pair:[M,M]|undefined, chat:ActorStoreChat<M>|undefined;
    const wanted=()=>next ? !row || row.fp===next.fp : view!=="receipt";
    const read=(db:DatabaseSync,{meta,count}:State)=>{
      const proof=db.prepare("SELECT fp,phase,at FROM receipts WHERE key=?").get(key);
      if (proof) row=entry(key,proof);
      if (!wanted()) return false;
      const columns=view==="chat" ? "a.seq" : "a.body AS a,b.body AS b";
      const hit=meta && db.prepare(`SELECT ${columns} FROM messages a JOIN messages b ON b.seq=a.seq+1
        WHERE a.id=? AND b.id=? ORDER BY a.seq LIMIT 1`).get(input,reply);
      if (!hit) {
        if (row || !next) return false;
        return db.prepare("INSERT INTO receipts VALUES(?,?,?,?)").run(key,next.fp,next.phase,next.at).changes===1;
      }
      if (view==="chat") {
        const seq=Number(hit.seq);
        chat=this.bind({...meta,messages:packedMessages<M>(db,count)});
        pair=[chat.messages[seq],chat.messages[seq+1]];
      } else pair=[JSON.parse(String(hit.a)),JSON.parse(String(hit.b))];
      return false;
    };
    const legacy=()=>{
      oldReceipts(this.directory,(_,proof)=>{
        if (row && row.fp!==proof.fp) throw new ActorStoreError("damaged");
        row=proof;
      },key);
      if (!wanted()) return false;
      let prev:M|undefined;
      const batch:M[]|undefined=view==="chat"?[]:undefined;
      const {meta}=reader.legacy(this.directory,m=>{
        batch?.push(m as M);
        if (!pair && prev?.id===input && m.id===reply) pair=[prev,m as M];
        prev=m as M;
        return !!batch || !pair;
      });
      if (pair && batch && meta) chat=this.bind({...meta,messages:batch});
      // Only a missing legacy request may install a store on first send.
      return row || pair ? false : undefined;
    };
    const claimed=next ? this.transact(read,legacy) : this.query(read,legacy);
    return {row,pair,chat,claimed:!!claimed};
  }

  pair(key:string) { return this.turn(key,"pair").pair; }
  receipt(key:string) { return this.turn(key,"receipt").row; }
  claim(key:string,fp:string) { return this.turn(key,"pair",{fp}).claimed; }
  fail(key:string,fp:string):boolean {
    return this.transact(db=>db.prepare(
      "UPDATE receipts SET phase='failed' WHERE key=? AND fp=? AND phase='claimed'",
    ).run(key,fp).changes===1,()=>false);
  }

  /** The caller already owns the immutable prefix. Only concurrent appends
   * and the latest cursor need to be read while holding the write lock. */
  update(seed:ActorStoreChat<M>, change:(latest:ActorStoreChat<M>,
    has:(id:string,legacyId:string,world:string)=>boolean)=>boolean, receiptKey?:string):ActorStoreChat<M> {
    return this.transact((db,{meta,count})=>{
      this.current(seed,meta);
      const messages=seed.messages.slice();
      if (meta) {
        if (messages.length>count) throw new ActorStoreError("changed");
        reader.rows(db,messages.length,count,m=>messages.push(m as M));
      }
      const latest={...(meta ?? seed),messages};
      const first=messages.length;
      const has=(id:string,legacyId:string,world:string)=>confirmed(db,id,legacyId,world,messages,first);
      if (!change(latest,has)) {
        if (receiptKey) throw new ActorStoreError("changed");
        return meta ? this.bind(latest) : latest;
      }
      if (latest.messages!==messages || messages.length<first || latest.personaId!==seed.personaId ||
          latest.resetId!==seed.resetId) throw new ActorStoreError("changed");
      const insert=insertRows(db);
      for (let i=count; i<messages.length; ++i) insert(messages[i],i);
      saveMeta(db,latest,messages.length);
      if (receiptKey) {
        if (messages.length !== first+2 || messages[first].id !== "msg_u_"+receiptKey ||
            messages[first+1].id !== "msg_c_"+receiptKey ||
            !db.prepare("UPDATE receipts SET phase='done' WHERE key=? AND phase='claimed'").run(receiptKey).changes)
          throw new ActorStoreError("changed");
      }
      return this.bind(latest);
    });
  }

  /** An independent device supplies no batch. A foreground send supplies
   * its incoming lines on the first ACK, then [] for each later ACK. */
  append(seed:ActorStoreMeta & {messages?:readonly M[]}, message:M, legacyId?:string, incoming?:readonly M[]):boolean {
    return this.transact((db,{meta,count})=>{
      this.current(seed,meta);
      const prefix=incoming && seed.messages;
      if (meta && prefix && prefix.length>count) throw new ActorStoreError("changed");
      const duplicate=confirmed(db,message.id,legacyId,message.world);
      if (duplicate && !incoming?.length) return false;
      const insert=insertRows(db);
      if (!meta && prefix) for (const row of prefix) insert(row,count++);
      const actorTurn=count+1;
      if (incoming) for (const row of incoming) insert({...row,actorTurn},count++);
      if (!duplicate) insert(incoming ? {...message,actorTurn} : message,count++);
      saveMeta(db,{...(meta ?? seed),updatedAt:message.at},count);
      return true;
    });
  }

  reset(chat:ActorStoreChat<M>):void {
    this.transact((db,{meta})=>{
      if (chat.personaId!==basename(this.directory) || !chat.resetId || chat.resetId===meta?.resetId)
        throw new ActorStoreError("changed");
      db.exec("DELETE FROM messages; UPDATE receipts SET phase='failed' WHERE phase='claimed'");
      chat.messages.forEach(insertRows(db));
      saveMeta(db,chat,chat.messages.length);
    });
  }
}
