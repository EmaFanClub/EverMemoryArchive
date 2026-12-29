import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { ColdArchiveEntry } from "./archive-store.js";

type Selection = string | Pick<ReadonlySet<string>, "size" | "has">;
type Window = { limit:number; remaining:number; truncated:boolean };

/** Caller owns the connection. Only a privileged archive reader may omit selection.
 * Filter in SQLite so other scenes' original turns never cross into the actor. */
export function* archiveScenes(db:DatabaseSync, selection?:Selection, window?:Window): Generator<ColdArchiveEntry> {
  db.exec("PRAGMA trusted_schema=OFF");
  let filter="ORDER BY rowid";
  const params:(string|number)[]=[];
  if (window) params.push(window.remaining);
  if (typeof selection==="string") {
    filter="WHERE scene_id = ?";
    params.push(selection);
  } else if (selection) {
    db.function("visible",{directOnly:true}, id=>typeof id==="string" && selection.has(id) ? 1 : 0);
    filter="WHERE visible(scene_id) ORDER BY rowid DESC";
  }
  // Keep an oversized body in SQLite, not a JS string or a decoded array.
  const body=window ? "CASE WHEN length(CAST(items_json AS BLOB))<=? THEN items_json END" : "items_json";
  const rows=db.prepare(`SELECT archive_id,scene_id,title,setting,archived_at,${body} AS body
    FROM cold_archive_scenes ${filter} LIMIT ?`).iterate(...params,window?.limit ?? -1);
  for (const row of rows) {
    const archiveId=String(row.archive_id), sceneId=String(row.scene_id), title=String(row.title);
    const setting=String(row.setting), archivedAt=String(row.archived_at), source=String(row.body);
    const cost=window ? Buffer.byteLength(source)+Buffer.byteLength(archiveId+sceneId+title+setting+archivedAt)+128 : 0;
    if (window && (row.body===null || cost>window.remaining)) {
      window.truncated=true;
      break;
    }
    let items;
    try { items=JSON.parse(source); }
    catch { continue; }
    if (window) window.remaining-=cost;
    yield {archiveId,sceneId,title,setting,archivedAt,items};
  }
}

/** Single-scene lookup and scoped actor recall preserve provenance and chronological order. */
export function* verbatimScenes(file:string, selection:Selection): Generator<ColdArchiveEntry> {
  if (typeof selection!=="string" && !selection?.size) return;
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat=lstatSync(file+suffix,{throwIfNoEntry:false});
    if (stat ? !stat.isFile() || stat.nlink!==1 : !suffix) return;
  }
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    for (const scene of archiveScenes(db,selection)) {
      if (!Array.isArray(scene.items)) scene.items=[];
      try { scene.items.sort((a,b)=>(a.turnIndexInScene ?? 0)-(b.turnIndexInScene ?? 0)); }
      catch { continue; }
      yield scene;
    }
  } catch { /* A damaged archive is not evidence. */ }
  finally { db.close(); }
}
