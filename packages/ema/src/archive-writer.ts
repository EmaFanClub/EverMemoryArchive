import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

type State = Record<string, unknown>;
const limit = 1024 * 1024;

function regular(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("invalid_binding");
  return stat;
}

function location(home: string, source?: string) {
  if (realpathSync(home) !== resolve(home) || !lstatSync(home).isDirectory()) throw Error("invalid_binding");
  if (source !== undefined && source !== createHash("sha256").update(home).digest("hex")) throw Error("invalid_binding");
  return join(home, "writer.sqlite");
}

function failure(error: unknown): never {
  const code = (error as {errcode?: number})?.errcode;
  // A read-only observer cannot roll back a hot journal. Only the owner can.
  if (code === 776 || (code !== undefined && (code & 255) === 5)) throw Error("busy");
  if (error instanceof Error && error.message === "invalid_binding") throw error;
  throw Error("storage");
}

function object(text: unknown): State {
  if (typeof text !== "string") throw Error("storage");
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("storage");
  return data;
}

// A pre-checkpoint lease never had a schema. A dropped table is not a legacy lease.
function legacy(db: DatabaseSync) {
  return db.prepare("PRAGMA schema_version").get()?.schema_version === 0;
}

function original(home: string, expected: string | null | undefined, hasWriter: boolean) {
  const path = join(home, "resume.json"), stat = regular(path);
  if (!stat) return;
  if (stat.size > 4 * limit || (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077))))
    throw Error("invalid_binding");
  const saved = object(readFileSync(path, "utf8"));
  // Bound HD0 checkpoints and the importing actor's journal both postdate
  // acquisition of writer.sqlite. Never recreate a missing lease over them.
  if (!hasWriter && (saved.source && saved.worldState || expected && existsSync(join(home,"trajectory.sqlite"))))
    throw Error("storage");
  if (expected !== undefined && Object.hasOwn(saved,"source") && saved.source !== expected) throw Error("invalid_binding");
  return saved;
}

function checkpoint(db: DatabaseSync, expected?: string | null): State {
  const row = db.prepare("SELECT * FROM checkpoint WHERE id=1").get();
  if (!row) throw Error("storage");
  const {source,next,pending,errors} = row;
  if (expected !== undefined && source !== expected) throw Error("invalid_binding");
  return {...object(row.world),...object(row.actor), ...(source === null ? {} : {source}), next, pending:pending === 1, errors};
}

/** Offline inspection never creates a file, acquires a lease or migrates a checkpoint. */
export function readArchiveCheckpoint(home: string, source?: string) {
  if (!lstatSync(home,{throwIfNoEntry:false})) return;
  const path = location(home,source);
  if (!regular(path)) return original(home,source,false);
  const db = new DatabaseSync(path, {readOnly:true});
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    return legacy(db) ? original(home,source,true) : checkpoint(db,source);
  } catch (error) { return failure(error); }
  finally { db.close(); }
}

/** EXCLUSIVE mode keeps the same owner across commits and releases on process exit. */
export function acquireArchiveWriter(home: string, source?: string) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = location(home,source);
  if (!regular(path)) original(home,source??null,false);
  const db = new DatabaseSync(path);
  let first: boolean;
  let update: StatementSync | undefined;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; ROLLBACK");
    first = legacy(db);
    chmodSync(path,0o600);
  } catch (err) {
    db.close();
    failure(err);
  }
  function read() {
    if (db.isOpen === false) throw Error("storage");
    try { return first ? original(home,source??null,true) : checkpoint(db,source??null); }
    catch (error) { return failure(error); }
  }
  function commit(world: State, data: State) {
    const {source:owner=source,next,pending=false,errors=0,...actor} = data;
    if (owner !== source || Object.hasOwn(world,"source") || Object.keys(world).some(key=>Object.hasOwn(data,key)))
      throw Error("invalid_binding");
    if (typeof next !== "number" || !Number.isFinite(next) || next<0 || typeof pending !== "boolean" ||
        typeof errors !== "number" || !Number.isSafeInteger(errors) || errors<0) throw Error("storage");
    const physical=JSON.stringify(world), personal=JSON.stringify(actor);
    if (Buffer.byteLength(physical)>limit || Buffer.byteLength(personal)>limit) throw Error("storage");
    try {
      if (first) db.exec(`BEGIN EXCLUSIVE;
        CREATE TABLE checkpoint(id INTEGER PRIMARY KEY CHECK(id=1), source TEXT,
          next REAL NOT NULL, pending INTEGER NOT NULL CHECK(pending IN(0,1)), errors INTEGER NOT NULL,
          world TEXT NOT NULL CHECK(json_type(world)='object'), actor TEXT NOT NULL CHECK(json_type(actor)='object')) STRICT`);
      // A missing row is damage. Reuse the owner-bound update, never upsert.
      const save = first
        ? db.prepare("INSERT INTO checkpoint(next,pending,errors,world,actor,source,id) VALUES(?,?,?,?,?,?,1)")
        : update ??= db.prepare("UPDATE checkpoint SET next=?,pending=?,errors=?,world=?,actor=? WHERE id=1 AND source IS ?");
      if (!save.run(next,Number(pending),errors,physical,personal,source??null).changes) throw Error("storage");
      if (first) db.exec("COMMIT");
      first = false;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      failure(error);
    }
  }
  return { get legacy() { return first; }, read, commit, close: () => db.close() };
}
