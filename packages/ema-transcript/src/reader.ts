import { join, resolve, basename } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const ACTOR_STORE_FILE = "actor.sqlite";

export interface ActorSession {
  /** Stable for the lifetime of this log. Only an explicit reset starts another. */
  id: string;
  /** Existing history is still readable, but must not be archived a second time. */
  start: number;
  handle?: string;
  transport: "penguin" | "host";
  binding: string;
  /** End of the warm delta we have accounted for, excluding the gaps below. */
  seen: number;
  /** First private exchange submitted on this handle, not on an older one. */
  privateFrom?: number;
  /** Unpresented positions below seen, as successive [start,end) gaps. */
  late?: readonly number[];
  episodes?: string;
  /** Positions already brought back for this handle, not copies of the text. */
  recalled?: readonly number[];
}

export interface ActorMessage {
  /** One-based start of the committed batch. An independent ACK has no pair. */
  actorTurn?: number;
  /** First committed batch of the same post, only on its later confirmed bubbles. */
  actorPost?: number;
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
type Visit = (message: ActorStoreMessage, position: number) => unknown;
export type State = { meta?: ActorStoreMeta; count: number };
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
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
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
export function scanActorLogSource() {
  return `(${makeReader})(${historyWindow},${ActorStoreError},${JSON.stringify(ACTOR_STORE_FILE)}).scan`;
}

const owners = new WeakMap<object,string>();

/** Snapshot the installation once. Opening a reader never creates or repairs a file. */
export class ActorReader<M extends ActorStoreMessage = ActorStoreMessage> {
  readonly directory: string;
  readonly file: string;
  readonly instance: string;

  constructor(directory:string) {
    this.directory = resolve(directory);
    this.file = join(this.directory,ACTOR_STORE_FILE);
    this.instance = reader.check(()=>reader.owner(this.directory));
  }

  protected get io() { return reader; }
  protected query<T>(read:(db: DatabaseSync,info:State)=>T, legacy:()=>T) {
    return reader.open(this.directory,this.instance,read,legacy);
  }
  protected bind<T extends object>(value:T) {
    owners.set(value,this.file+"\0"+this.instance);
    return value;
  }
  protected current(seed:ActorStoreMeta, saved?:ActorStoreMeta) {
    const original = owners.get(seed);
    if (seed.personaId !== basename(this.directory) || seed.resetId !== saved?.resetId ||
        (original && (!saved || original !== this.file+"\0"+this.instance)))
      throw new ActorStoreError("changed");
  }

  protected packedMessages(db: DatabaseSync, count: number): M[] {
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
      ? this.bind({...info.meta,messages:this.packedMessages(db,info.count)}) : undefined,()=>{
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
}
