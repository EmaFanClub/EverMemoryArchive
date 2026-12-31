import { chmodSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type ContextStage = "observed"|"included"|"contextReturned"|"contextFailed"|"superseded";
export type InboxMode = "prompt" | "balanced" | "arrival";
export type InboxBasis = "direct" | "reply" | "owner" | "contact" | "ordinary";
export type InboxStage = ContextStage | "queued" | "batched" | "session" | "submitted" | "returned" |
  "phone" | "posted" | "done" | "failed" | "unrouted" | "changed";
export type InboxRoute = { actor: string; basis: InboxBasis; mode: InboxMode };
export type InboxTicket = InboxRoute & { ref: string; queued: number };
export type InboxEvent = InboxTicket & { stage: InboxStage; at: number; count: number };

const ttl = 30 * 86400_000;
const timestamps = ["session", "submitted", "returned", "posted"];
const terminal = ["failed", "done", "changed", "unrouted"];
const stages = ["queued", "batched", "observed", "included", "contextReturned", "contextFailed", ...timestamps, ...terminal];
const bases = ["direct", "reply", "owner", "contact", "ordinary"];
const times = ["queued", "batched", ...timestamps, "closed"];
const valid = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

export function isInboxMode(value: unknown): value is InboxMode {
  return value === "prompt" || value === "balanced" || value === "arrival";
}

export function isInboxRoute(t?: InboxRoute): t is InboxRoute {
  return !!t && typeof t.actor === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(t.actor)
    && isInboxMode(t.mode) && bases.includes(t.basis);
}

function privateFile(file: string) {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.nlink !== 1 || realpathSync(file) !== resolve(file) ||
    (process.getuid && (st.uid !== process.getuid() || (st.mode & 0o077))))) throw Error("invalid inbox file");
  return st;
}

// The caller supplies an already bound private actor space. Never keep a
// handle across a change of binding, or create a database just to inspect it.
function inbox<T>(dir: string, write: boolean, run: (db: DatabaseSync) => T, timeout = write ? 50 : 300) {
  const file = join(dir, "inbox.sqlite"), stat = privateFile(file);
  if (!stat && !write) return;
  const db = new DatabaseSync(file, { readOnly: !write, timeout });
  try {
    if (!stat) chmodSync(file, 0o600);
    db.exec(write ? "PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; BEGIN IMMEDIATE"
      : "PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
    if (write && !stat?.size) db.exec(`CREATE TABLE IF NOT EXISTS inbox (
      ref TEXT PRIMARY KEY, queued INTEGER NOT NULL, mode TEXT NOT NULL, basis TEXT NOT NULL,
      batched INTEGER, session INTEGER, submitted INTEGER, returned INTEGER, posted INTEGER,
      closed INTEGER, stage TEXT NOT NULL, size INTEGER, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS inbox_queued ON inbox(queued)`);
    const result = run(db);
    if (write) db.exec("COMMIT");
    return result;
  } finally {
    db.close();
  }
}

function selected(dir: string, db?: DatabaseSync): InboxMode {
  if (db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='inbox_mode'").get()) {
    const mode = db.prepare("SELECT mode FROM inbox_mode WHERE id=1").get()?.mode;
    if (!isInboxMode(mode)) throw Error("invalid inbox mode");
    return mode;
  }
  const file = join(dir, "inbox-mode.json"), stat = privateFile(file);
  const legacy = stat && stat.size <= 64 ? JSON.parse(readFileSync(file, "utf8"))?.mode : undefined;
  return isInboxMode(legacy) ? legacy : "prompt";
}

export function inboxModeFor(dir?: string): InboxMode {
  try {
    if (dir) return inbox(dir, false, db => selected(dir, db), 0) ?? selected(dir);
  } catch { /* An unavailable preference must not silence a World. */ }
  return "prompt";
}

function hasPhone(db: DatabaseSync) {
  return db.prepare("PRAGMA table_info(inbox)").all().some(c => c.name === "phone");
}

// Explicit projection: never expose ref, sender, channel or future columns.
export function inboxReceipts(db: DatabaseSync, now: number, before = 0) {
  if (!valid(before)) throw Error("invalid cursor");
  const columns = hasPhone(db) ? [...times, "phone"] : times;
  const rows = db.prepare(`SELECT rowid AS n,mode,basis,stage,size,attempts,${columns.join(",")}
    FROM inbox WHERE queued>? AND rowid<? ORDER BY rowid DESC LIMIT 21`)
    .all(now - ttl, before || Number.MAX_SAFE_INTEGER);
  for (const row of rows) {
    if (!isInboxMode(row.mode) || typeof row.basis !== "string" || !bases.includes(row.basis) ||
        typeof row.stage !== "string" || !stages.includes(row.stage) ||
        !valid(row.n) || !row.n || !valid(row.attempts) || !valid(row.queued) || !row.queued ||
        (row.size !== null && (!valid(row.size) || row.size > 10000)) ||
        columns.some(k => row[k] !== null && (!valid(row[k]) || row[k] > 4102444800000)))
      throw Error("invalid receipt");
  }
  return { rows: rows.slice(0, 20), more: rows.length > 20 };
}

// Only the authenticated Inspector calls this edit path. A corrupt page
// aborts the transaction instead of committing a setting behind an error.
export function inboxReport(dir: string, request: { before: number; mode?: InboxMode }, now: number) {
  const { before, mode } = request;
  if (mode !== undefined && !isInboxMode(mode)) throw Error("invalid inbox mode");
  return inbox(dir, mode !== undefined, db => {
    const page = inboxReceipts(db, now, before);
    if (mode) {
      db.exec("CREATE TABLE IF NOT EXISTS inbox_mode(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL)");
      db.prepare("INSERT INTO inbox_mode VALUES(1,?) ON CONFLICT(id) DO UPDATE SET mode=excluded.mode").run(mode);
    }
    return { v: 1, mode: mode ?? selected(dir, db), ...page };
  }) ?? { v: 1, mode: selected(dir), rows: [], more: false };
}

/** One row per accepted input, not a copy of its text, source ID or route. */
export function recordInboxReceipt(dir: string, event: InboxEvent): void {
  inbox(dir, true, db => {
    db.prepare("DELETE FROM inbox WHERE queued<=?").run(event.at - ttl);
    if (event.queued <= event.at - ttl) return;
    db.prepare("INSERT OR IGNORE INTO inbox(ref,queued,mode,basis,stage) VALUES(?,?,?,?,'queued')")
      .run(event.ref, event.queued, event.mode, event.basis);
    const stage = event.stage;
    if (stage === "phone") {
      // Add the nullable column only on the first real interrupt. Never
      // relabel an old reply, or assume that a phone implies a delivery.
      if (!hasPhone(db)) db.exec("ALTER TABLE inbox ADD COLUMN phone INTEGER");
      db.prepare("UPDATE inbox SET phone=? WHERE ref=? AND submitted IS NOT NULL AND phone IS NULL").run(event.at, event.ref);
    } else if (stage === "observed") {
      db.prepare("UPDATE inbox SET stage=? WHERE ref=? AND stage='queued'").run(stage, event.ref);
    } else if (stage === "superseded") {
      // An official envelope won the transport pairing. Its real input
      // records the turn; the provisional background row is redundant.
      db.prepare("DELETE FROM inbox WHERE ref=? AND stage IN ('queued','observed')").run(event.ref);
    } else if (stage === "included") {
      db.prepare("UPDATE inbox SET stage=?,submitted=? WHERE ref=? AND stage IN ('queued','observed')").run(stage, event.at, event.ref);
    } else if (stage === "contextReturned" || stage === "contextFailed") {
      db.prepare("UPDATE inbox SET stage=?,returned=?,closed=? WHERE ref=? AND stage IN ('queued','observed','included')")
        .run(stage, stage === "contextReturned" ? event.at : null, event.at, event.ref);
    } else if (stage === "batched") {
      db.prepare("UPDATE inbox SET stage=?,size=?,attempts=attempts+1,batched=?,session=NULL,submitted=NULL,returned=NULL,closed=NULL" +
        (hasPhone(db) ? ",phone=NULL" : "") + " WHERE ref=?")
        .run(stage, event.count, event.at, event.ref);
    } else if (timestamps.includes(stage)) {
      db.prepare("UPDATE inbox SET stage=?, " + stage + "=? WHERE ref=?").run(stage, event.at, event.ref);
    } else if (terminal.includes(stage)) {
      db.prepare("UPDATE inbox SET stage=?,closed=? WHERE ref=? AND stage NOT IN ('changed','unrouted')")
        .run(stage, event.at, event.ref);
    }
  });
}
