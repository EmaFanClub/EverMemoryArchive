import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";

export const fingerprint = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export interface StoredGrant {
  id: string;
  world: string;
  provider: string;
  scope: string;
  binding: string;
  state: "granted" | "revoked" | "denied";
}
export interface AccessPartition {
  /** Host trust boundary. Not accepted from a World, request or browser. */
  file: string;
  owner: string;
  project: string;
}

// A shared durable decision is checked before dispatch and after I/O. Keep
// tombstones for explicit refusal/revocation so a reboot is not a re-prompt.
export class AccessStore {
  #db: DatabaseSync;
  #space: string;
  constructor(p: AccessPartition) {
    if (!p.owner.trim() || !p.project.trim() || !p.file.trim())
      throw Error("access partition missing");
    this.#space = fingerprint(p.owner, p.project);
    mkdirSync(dirname(p.file), { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(p.file);
    this.#db.exec(`PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS world_grants (
 partition TEXT NOT NULL, id TEXT NOT NULL, world TEXT NOT NULL, provider TEXT NOT NULL,
 scope TEXT NOT NULL, binding TEXT NOT NULL, state TEXT NOT NULL,
 PRIMARY KEY(partition,world,provider,scope), UNIQUE(partition,id)) STRICT;
 CREATE TABLE IF NOT EXISTS world_decisions (
 partition TEXT NOT NULL, at INTEGER NOT NULL, world TEXT NOT NULL, provider TEXT NOT NULL,
 scope TEXT NOT NULL, event TEXT NOT NULL) STRICT;`);
  }
  list(): StoredGrant[] {
    return this.#db
      .prepare("SELECT id,world,provider,scope,binding,state FROM world_grants WHERE partition=?")
      .all(this.#space) as unknown as StoredGrant[];
  }
  set(row: StoredGrant, priorId: string | undefined, drop = false) {
    // Check and write in one statement. A conflicting id never replaces another scope.
    const keys = [this.#space, row.world, row.provider, row.scope];
    const match = "partition=? AND world=? AND provider=? AND scope=? AND id=?";
    let result;
    if (drop) {
      if (priorId !== row.id) throw Error("stale decision");
      result = this.#db.prepare(`DELETE FROM world_grants WHERE ${match}`).run(...keys, row.id);
    } else if (priorId === undefined) {
      result = this.#db.prepare(`INSERT INTO world_grants(partition,world,provider,scope,id,binding,state)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(...keys, row.id, row.binding, row.state);
    } else {
      result = this.#db.prepare(`UPDATE OR IGNORE world_grants SET id=?,binding=?,state=?
        WHERE ${match} AND state='granted'`).run(row.id, row.binding, row.state, ...keys, priorId);
    }
    if (!result.changes) throw Error("stale decision");
  }
  audit(row: Pick<StoredGrant, "world" | "provider" | "scope">, event: string, at: number) {
    this.#db
      .prepare("INSERT INTO world_decisions VALUES (?,?,?,?,?,?)")
      .run(this.#space, at, row.world, row.provider, row.scope, event);
  }
  close() {
    this.#db.close();
  }
}
