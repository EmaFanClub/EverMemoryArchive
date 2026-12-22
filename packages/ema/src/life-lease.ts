import { mkdirSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Both the plugin and a headless port must hold this exact lease before
 * restoring any state. SQLite releases it on crash; there is no PID to reap. */
export function acquireLifeLease(home: string) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // Check the ancestors too, before creating any database in another home.
  if (realpathSync(home) !== resolve(home)) throw Error("invalid_binding");
  const path = join(home, "writer.sqlite");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!lstatSync(home).isDirectory() || (stat && (!stat.isFile() || stat.nlink !== 1))) {
    throw Error("invalid_binding");
  }
  const db = new DatabaseSync(path);
  try {
    db.exec("BEGIN IMMEDIATE");
  } catch (err) {
    db.close();
    throw Error((err as { errcode?: number }).errcode === 5 ? "busy" : "storage");
  }
  return { close: () => db.close() };
}
