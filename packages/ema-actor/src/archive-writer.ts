import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

type State = Record<string, unknown>;
type Archive = {world: State; actor: State; clock: State};
const limit = 1024 * 1024;
const originalResidence = "hd0";
const reserved = new Set(["source","next","pending","errors","fault","lineAttempt","$residences","$resume"]);

function checkResidence(name: string | null) {
  // WorldOwner validates World ids. The archive only uses them as record keys.
  if (name !== null && (typeof name !== "string" || !name || Object.hasOwn(Object.prototype,name))) throw Error("invalid_binding");
}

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

function record(data: unknown): State {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("storage");
  return data as State;
}

function object(text: unknown): State {
  if (typeof text !== "string") throw Error("storage");
  return record(JSON.parse(text));
}

// A pre-checkpoint lease never had a schema. A dropped table is not a legacy lease.
function legacy(db: DatabaseSync) {
  return db.prepare("PRAGMA schema_version").get()?.schema_version === 0;
}

function original(home: string, expected: string | null | undefined, hasWriter: boolean): Archive | undefined {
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
  // Only the original residence knows how to import the old mixed snapshot.
  // If the actor starts alone first, defer that import in the same checkpoint.
  const {source,next,pending,errors,fault,lineAttempt,...resume} = saved;
  const pick = (fields: State) => Object.fromEntries(Object.entries(fields).filter(([key])=>Object.hasOwn(saved,key)));
  return {world:{$resume:resume},actor:pick({fault,lineAttempt}),clock:pick({source,next,pending,errors})};
}

function checkpoint(db: DatabaseSync, expected?: string | null): Archive {
  const row = db.prepare("SELECT * FROM checkpoint WHERE id=1").get();
  if (!row) throw Error("storage");
  const {source,next,pending,errors} = row;
  if (expected !== undefined && source !== expected) throw Error("invalid_binding");
  // The original SQLite row had one unkeyed room. Lift it into the same
  // slots in memory; a clock-only update never rewrites the physical column.
  const {$residences={},$resume,...original}=object(row.world), worlds=record($residences);
  if (Object.keys(original).length) worlds[originalResidence]=original;
  let actor=object(row.actor);
  if (!Object.hasOwn(actor,"$residences")) {
    const {shared,local}=flatActor(actor);
    actor={...shared,$residences:{[originalResidence]:local}};
  }
  return {world:{$residences:worlds,$resume},actor,
    clock:{...(source === null ? {} : {source}),next,pending:pending === 1,errors}};
}

// Old SQLite rows and the one-time adoption path mixed the original notebook
// with two actor fields. Current writes take the actor checkpoint as-is.
function flatActor(data: State) {
  const {fault,lineAttempt,...local} = data;
  const shared: State = {};
  if (Object.hasOwn(data,"fault")) shared.fault = fault;
  if (Object.hasOwn(data,"lineAttempt")) shared.lineAttempt = lineAttempt;
  return {shared,local};
}

function slot(column: State | undefined, residence: string | null) {
  if (residence === null || column?.$residences === undefined) return;
  const slots=record(column.$residences);
  return Object.hasOwn(slots,residence) ? record(slots[residence]) : undefined;
}

function snapshot(archive: Archive | undefined, residence: string | null): State | undefined {
  if (!archive) return;
  const {$residences,...actor}=archive.actor;
  const resume = residence === originalResidence && archive.world.$resume !== undefined
    ? record(archive.world.$resume) : undefined;
  return {...actor,...resume,...slot(archive.world,residence),...slot(archive.actor,residence),...archive.clock};
}

/** Offline inspection never creates a file, acquires a lease or migrates a checkpoint. */
export function readArchiveCheckpoint(home: string, source?: string, residence: string | null = originalResidence) {
  checkResidence(residence);
  if (!lstatSync(home,{throwIfNoEntry:false})) return;
  const path = location(home,source);
  if (!regular(path)) return snapshot(original(home,source,false),residence);
  const db = new DatabaseSync(path, {readOnly:true});
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    return snapshot(legacy(db) ? original(home,source,true) : checkpoint(db,source),residence);
  } catch (error) { return failure(error); }
  finally { db.close(); }
}

/** One exclusive actor writer. Omitted residence selects the original archive;
 * null selects no residence. Pass (world, actor, notebook) to separate the
 * selected residence's notebook from shared actor fields, or (undefined, actor)
 * to advance the actor alone without writing any physical state. */
export function acquireArchiveWriter(home: string, source?: string, residence: string | null = originalResidence) {
  checkResidence(residence);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const path = location(home,source);
  if (!regular(path)) original(home,source??null,false);
  const db = new DatabaseSync(path);
  let first: boolean;
  let update: StatementSync | undefined, updateActor: StatementSync | undefined;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; ROLLBACK");
    first = legacy(db);
    chmodSync(path,0o600);
  } catch (err) {
    db.close();
    failure(err);
  }
  function load() {
    if (db.isOpen === false) throw Error("storage");
    try { return first ? original(home,source??null,true) : checkpoint(db,source??null); }
    catch (error) { return failure(error); }
  }
  function commit(world: State | undefined, data: State, extension?: State) {
    const {source:owner=source,next,pending=false,errors=0,...patch} = data;
    if (owner !== source || (extension !== undefined && world === undefined)) throw Error("invalid_binding");
    if (typeof next !== "number" || !Number.isFinite(next) || next<0 || typeof pending !== "boolean" ||
        typeof errors !== "number" || !Number.isSafeInteger(errors) || errors<0) throw Error("storage");
    const current = load();
    const {$residences={},...actor}=current?.actor ?? {};
    const notes=record($residences);
    const change = world !== undefined && extension === undefined ? flatActor(patch) : {shared:patch,local:extension};
    const shared={...actor,...change.shared};
    if (Object.hasOwn(shared,"$residences")) throw Error("invalid_binding");
    const worlds = current?.world ?? {};
    if (world !== undefined) {
      if (residence === null) throw Error("invalid_binding");
      const personal = {...slot(current?.actor,residence),...change.local};
      if ([...Object.keys(record(world)),...Object.keys(personal)].some(key=>reserved.has(key) || Object.hasOwn(shared,key)) ||
          Object.keys(world).some(key=>Object.hasOwn(personal,key)) ||
          world.worldState !== undefined && record(world.worldState).world !== residence) throw Error("invalid_binding");
      record(worlds.$residences ??= {})[residence]=world;
      if (residence === originalResidence) delete worlds.$resume;
      notes[residence]=personal;
    }
    const physical = first || world !== undefined ? JSON.stringify(worlds) : undefined;
    const personal = JSON.stringify({...shared,$residences:notes});
    if ((physical && Buffer.byteLength(physical)>limit) || Buffer.byteLength(personal)>limit) throw Error("storage");
    try {
      if (first) db.exec(`BEGIN EXCLUSIVE;
        CREATE TABLE checkpoint(id INTEGER PRIMARY KEY CHECK(id=1), source TEXT,
          next REAL NOT NULL, pending INTEGER NOT NULL CHECK(pending IN(0,1)), errors INTEGER NOT NULL,
          world TEXT NOT NULL CHECK(json_type(world)='object'), actor TEXT NOT NULL CHECK(json_type(actor)='object')) STRICT`);
      // A missing row is damage. Reuse the owner-bound update, never upsert.
      if (physical === undefined) {
        updateActor ??= db.prepare("UPDATE checkpoint SET next=?,pending=?,errors=?,actor=? WHERE id=1 AND source IS ?");
        if (!updateActor.run(next,Number(pending),errors,personal,source??null).changes) throw Error("storage");
      } else {
        const save = first
          ? db.prepare("INSERT INTO checkpoint(next,pending,errors,world,actor,source,id) VALUES(?,?,?,?,?,?,1)")
          : update ??= db.prepare("UPDATE checkpoint SET next=?,pending=?,errors=?,world=?,actor=? WHERE id=1 AND source IS ?");
        if (!save.run(next,Number(pending),errors,physical,personal,source??null).changes) throw Error("storage");
      }
      if (first) db.exec("COMMIT");
      first = false;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      failure(error);
    }
  }
  return {
    get legacy() { return residence === originalResidence && (first || load()?.world.$resume !== undefined); },
    get world() { return slot(load()?.world,residence); },
    read: () => snapshot(load(),residence), commit, close: () => db.close(),
  };
}
