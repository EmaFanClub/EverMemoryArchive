import { closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { MemoryItem, EpochMemoryIndexItem, SceneMemoryIndexItem } from "../cognition/types.js";

export interface ColdArchiveEntry {
  archiveId: string;
  sceneId: string;
  title: string;
  setting: string;
  archivedAt: string;
  items: MemoryItem[];
}

type Selection = string | Pick<ReadonlySet<string>, "size" | "has">;
export type ChooseScenes = (ids:readonly string[])=>readonly string[];
type Window = { limit:number; remaining:number; truncated:boolean };

export function coldArchive(personaDir:string) {
  return {
    archiveDbPath:join(personaDir,"cold-archive.sqlite"),
    statePath:join(personaDir,"cognitive-state.json"), // Legacy input only.
  };
}

export function regular(file:string) {
  const info = lstatSync(file,{throwIfNoEntry:false});
  if (info && (!info.isFile() || info.nlink!==1)) throw Error("Unsafe archive file");
  return info;
}

/** Keep all reads (including revision and scope checks) on a single SQLite snapshot. */
export function openArchive(file:string, write=false) {
  if (file!==":memory:") {
    const stat=regular(file);
    if (!stat && !write) return;
    if (stat?.size===0) throw Error("Truncated cold archive");
    for (const suffix of ["-wal","-shm","-journal"]) regular(file+suffix);
    if (!stat) {
      mkdirSync(dirname(file), {recursive:true});
      closeSync(openSync(file,"wx",0o600));
    }
  } else if (!write) return;
  const db = new DatabaseSync(file,{readOnly:!write});
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;");
    db.exec(write ? "PRAGMA journal_mode=WAL; BEGIN IMMEDIATE" : "BEGIN");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function layout(db:DatabaseSync) {
  const names = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));
  const scenes = names.has("cold_archive_scenes"), items = names.has("cold_archive_items");
  const columns = db.prepare("PRAGMA table_info(cold_archive_scenes)").all().map(row=>row.name);
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  const stored = version===1;
  if ((version!==0 && !stored) || stored!==names.has("cognitive_state") ||
      stored!==names.has("cognitive_index") || stored!==columns.includes("turns_json") ||
      (names.size && !scenes && !items)) throw Error("Unknown or incomplete cold archive");
  return {stored,scenes,items,body:stored ? "turns_json" : columns.includes("items_json") ? "items_json" : undefined};
}

type Header = {agentId:string; sessionTurnCursors:Record<string,number>; updatedAt:string};
export function checkHeader(meta:Header) {
  const cursors=meta?.sessionTurnCursors;
  if (typeof meta?.updatedAt!=="string" || !Number.isFinite(Date.parse(meta.updatedAt)) ||
      typeof meta.agentId!=="string" || !meta.agentId.trim() || !cursors || typeof cursors!=="object" ||
      Array.isArray(cursors) || !Object.values(cursors).every(n=>Number.isSafeInteger(n) && n>=0))
    throw Error("Invalid cognitive state");
}

export function checkIndex(level:number, item:SceneMemoryIndexItem|EpochMemoryIndexItem) {
  const key=level===0 ? (item as SceneMemoryIndexItem)?.sceneId : (item as EpochMemoryIndexItem)?.epochId;
  if (typeof key!=="string" || !key.trim()) throw Error("Invalid cognitive index ID");
}

/** L0 can be streamed into the actor's bounded window without reconstructing the entire index. */
export function storedState(db:DatabaseSync, take?:(row:SceneMemoryIndexItem)=>void, maxBytes?:number, prior?:string[][]) {
  if (!layout(db).stored) return;
  if (maxBytes!==undefined) {
    // Account for ,"memoryIndex":[],"l1MemoryIndex":[] and commas only between rows.
    const bytes=db.prepare(`SELECT length(CAST(body AS BLOB)) +
      (SELECT coalesce(sum(length(CAST(body AS BLOB))+1),0) FROM cognitive_index)
      + 36 - (scenes>0) - (epochs>0) AS n FROM cognitive_state`).get()?.n;
    if (Number(bytes)>maxBytes) throw new RangeError("Cognitive state exceeds byte limit");
  }
  const head=db.prepare("SELECT body, scenes, epochs FROM cognitive_state WHERE id=1").get();
  if (!head) throw Error("Missing cognitive state");
  const meta=JSON.parse(String(head.body));
  checkHeader(meta);
  const memoryIndex:SceneMemoryIndexItem[]=[], l1MemoryIndex:EpochMemoryIndexItem[]=[];
  let count=0;
  for (const row of db.prepare("SELECT level,pos,body FROM cognitive_index ORDER BY level,pos").iterate()) {
    const body=String(row.body), item=JSON.parse(body);
    checkIndex(Number(row.level),item);
    if (row.level===0 && row.pos===count) {
      count++;
      if (take) take(item); else memoryIndex.push(item);
    } else if (row.level===1 && row.pos===l1MemoryIndex.length) l1MemoryIndex.push(item);
    else throw Error("Invalid cognitive index");
    prior?.[row.level].push(body);
  }
  if (count!==head.scenes || l1MemoryIndex.length!==head.epochs) throw Error("Incomplete cognitive index");
  return {...meta as Header,memoryIndex,l1MemoryIndex};
}

export function readStoredScenes(directory:string, take:(row:SceneMemoryIndexItem)=>void) {
  const db=openArchive(coldArchive(directory).archiveDbPath);
  if (!db) return;
  try {
    const state=storedState(db,take);
    if (!state) return;
    const {agentId,updatedAt,l1MemoryIndex}=state;
    return {agentId,updatedAt,l1MemoryIndex};
  } finally { db.close(); }
}

// Some older databases have only the per-turn table. Do not invent provenance or OS.
export const legacyScenes = `SELECT min(rowid) AS rowid,scene_id AS archive_id,scene_id,'' AS title,
  '' AS setting,min(archived_at) AS archived_at FROM cold_archive_items GROUP BY scene_id`;
export function legacyItems(db:DatabaseSync) {
  const columns=db.prepare("PRAGMA table_info(cold_archive_items)").all().map(row=>row.name);
  const os=columns.includes("committed_os") ? "committed_os" : "''";
  const action=columns.includes("action_text") ? "action_text" : "''";
  return `(SELECT json_group_array(json_object('turnId',turn_id,'sceneId',scene_id,
    'turnIndexInScene',turn_index_in_scene,'inputText',input_text,'committedOS',${os},
    'gtActionText',${action}) ORDER BY turn_index_in_scene) FROM cold_archive_items WHERE scene_id=s.scene_id)`;
}

/** Caller owns the connection. Only a privileged archive reader may omit selection.
 * Filter in SQLite so other scenes' original turns never cross into the actor. */
export function* archiveScenes(db:DatabaseSync, selection?:Selection|ChooseScenes, window?:Window): Generator<ColdArchiveEntry> {
  const {scenes,items,body}=layout(db);
  if (!scenes && !items) return;
  const table=scenes ? "cold_archive_scenes" : "("+legacyScenes+")";
  let filter="ORDER BY rowid";
  const params:(string|number)[]=[];
  if (window) params.push(window.remaining);
  if (typeof selection==="function") {
    // Sample keys in exactly the full scan's order. Fetch only the selected bodies, in draw order.
    const ids=db.prepare("SELECT scene_id FROM "+table+" ORDER BY rowid").all().map(r=>String(r.scene_id));
    const picked=selection(ids);
    if (!picked.length) return;
    filter="JOIN json_each(?) picked ON s.scene_id=picked.value ORDER BY picked.key";
    params.push(JSON.stringify(picked));
  } else if (typeof selection==="string") {
    filter="WHERE scene_id = ?";
    params.push(selection);
  } else if (selection) {
    db.function("visible",{directOnly:true}, id=>typeof id==="string" && selection.has(id) ? 1 : 0);
    filter="WHERE visible(scene_id) ORDER BY rowid DESC";
  }
  const payload=body ?? legacyItems(db);
  const data=window ? `CASE WHEN length(CAST(${payload} AS BLOB))<=? THEN ${payload} END` : payload;
  const rows=db.prepare(`SELECT archive_id,scene_id,title,setting,archived_at,${data} AS body
    FROM ${table} s ${filter} LIMIT ?`).iterate(...params,window?.limit ?? -1);
  for (const row of rows) {
    const archiveId=String(row.archive_id), sceneId=String(row.scene_id), title=String(row.title);
    const setting=String(row.setting), archivedAt=String(row.archived_at), source=String(row.body);
    const cost=window ? Buffer.byteLength(source)+Buffer.byteLength(archiveId+sceneId+title+setting+archivedAt)+128 : 0;
    if (window && (row.body===null || cost>window.remaining)) {
      window.truncated=true;
      break;
    }
    const turns=JSON.parse(source);
    if (!Array.isArray(turns)) throw Error("Invalid archive turns");
    if (window) window.remaining-=cost;
    yield {archiveId,sceneId,title,setting,archivedAt,items:turns};
  }
}

/** A damaged or changed archive is not evidence for an actor. Explicit administrative reads fail loudly. */
export function* verbatimScenes(file:string, selection:Selection, revision?:string|null): Generator<ColdArchiveEntry> {
  if (typeof selection!=="string" && !selection?.size) return;
  let db:DatabaseSync|undefined;
  try {
    db=openArchive(file);
    if (!db) return;
    if (revision!==undefined) {
      const current=layout(db).stored
        ? db.prepare("SELECT json_extract(body,'$.updatedAt') AS at FROM cognitive_state WHERE id=1").get()?.at : null;
      if (current!==revision) return;
    }
    for (const scene of archiveScenes(db,selection)) {
      scene.items.sort((a,b)=>(a.turnIndexInScene ?? 0)-(b.turnIndexInScene ?? 0));
      yield scene;
    }
  } catch (error) { if (typeof selection==="string") throw error; }
  finally { db?.close(); }
}
