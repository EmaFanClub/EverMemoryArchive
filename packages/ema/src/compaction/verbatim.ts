import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { ColdArchiveEntry } from "./archive-store.js";
import type { MemoryItem } from "../cognition/types.js";

/** A direct lookup and an actor's recall use the same original, not the
 * flattened table (which lacks provenance). Stream at most one scene at a
 * time; the actor's existing set of visible IDs stays in memory only once. */
export function* verbatimScenes(file:string, selection:string | Pick<ReadonlySet<string>, "size" | "has">): Generator<ColdArchiveEntry> {
  if (typeof selection !== "string" && !selection.size) return;
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(file + suffix, {throwIfNoEntry:false});
    if (stat ? !stat.isFile() || stat.nlink !== 1 : !suffix) return;
  }
  const db = new DatabaseSync(file, {readOnly:true});
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    const sql = "SELECT archive_id, scene_id, title, setting, archived_at, items_json FROM cold_archive_scenes WHERE ";
    if (typeof selection !== "string") {
      db.function("visible", {directOnly:true}, id => typeof id === "string" && selection.has(id) ? 1 : 0);
    }
    const rows = typeof selection === "string"
      ? db.prepare(sql + "scene_id = ?").iterate(selection)
      : db.prepare(sql + "visible(scene_id) ORDER BY rowid DESC").iterate();
    for (const row of rows) {
      let items:MemoryItem[];
      try {
        const raw = JSON.parse(String(row.items_json));
        items = Array.isArray(raw) ? raw.sort((a,b) => (a.turnIndexInScene ?? 0) - (b.turnIndexInScene ?? 0)) : [];
      } catch { continue; }
      yield {
        archiveId:String(row.archive_id), sceneId:String(row.scene_id), title:String(row.title),
        setting:String(row.setting), archivedAt:String(row.archived_at), items,
      };
    }
  } catch { /* A damaged archive is not evidence. */ }
  finally { db.close(); }
}
