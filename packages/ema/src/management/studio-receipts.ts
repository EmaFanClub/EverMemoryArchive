import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";

export type StudioScope = { projectId: string; userId: string };
export type StudioPin = { sessionId: string; turn: string; target: string; id: string; editAction: string; name?: string };
type ProfileChanges = { oldName?: string; before?: string; after?: string };
export type StudioReceipt = {
  turn: string; target: string; id: string; name: string; editAction: string; seq?: number;
  result?: { state: "saved" | "cancelled"; text: string } & ProfileChanges;
};
export type StudioEdit = {
  id: string; requestId: string; editAction: string; fingerprint: string;
  sessionId?: string; proposal?: StudioPin;
};
export type StudioChange = { summary: string; name?: string; id?: string } & ProfileChanges;
export class StudioReceiptConflict extends Error {}

const digest = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const card = (p: StudioPin) => digest("card", p.sessionId, p.turn);
const binding = (p: StudioPin) => digest(p.editAction, p.target, p.id);
const conflict = (): never => { throw new StudioReceiptConflict("操作已处理或正在保存，请刷新后核对。"); };

// A separate partition and tables in EMA's existing project-wide store. Never
// borrow a World identity, inspect its grants, or hold a lock across an await.
export function studioPartition(cfg: EmaGlobalConfig, scope: StudioScope) {
  if (!scope.userId?.trim() || !scope.projectId?.trim()) return conflict();
  const space = digest(cfg.configPath, scope.projectId, scope.userId);
  return { space, file: join(cfg.world.dataDir, "access", "grants.sqlite") };
}

function transact<T>(file: string, fn: (db: DatabaseSync) => T) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file, { timeout: 2000 });
  try {
    db.exec("BEGIN IMMEDIATE");
    const out = fn(db);
    db.exec("COMMIT");
    return out;
  } finally { db.close(); } // Uncommitted writes roll back on close.
}

export function withStudioDb<T>(cfg: EmaGlobalConfig, scope: StudioScope, fn: (db: DatabaseSync, space: string) => T) {
  const { file, space } = studioPartition(cfg, scope);
  return transact(file, db => fn(db, space));
}

function ledger(cfg: EmaGlobalConfig, scope: StudioScope) {
  const { file, space } = studioPartition(cfg, scope);
  function write<T>(fn: (db: DatabaseSync) => T): T {
    return transact(file, db => {
      db.exec(`CREATE TABLE IF NOT EXISTS studio_edits(
          space TEXT NOT NULL, key TEXT NOT NULL, session TEXT NOT NULL, binding TEXT NOT NULL,
          data TEXT NOT NULL, request TEXT, fingerprint TEXT, seq INTEGER,
          PRIMARY KEY(space,key), UNIQUE(space,request), UNIQUE(space,seq)) STRICT;
        CREATE INDEX IF NOT EXISTS studio_history ON studio_edits(space,session);
        CREATE TABLE IF NOT EXISTS studio_ack(space TEXT PRIMARY KEY, through INTEGER NOT NULL) STRICT;`);
      return fn(db);
    });
  }
  return { file, space, write };
}

export function pinStudioReceipt(cfg: EmaGlobalConfig, scope: StudioScope, pin: StudioPin, cancel = false) {
  const { space, write } = ledger(cfg, scope);
  const key = card(pin);
  return write(db => {
    const old = db.prepare("SELECT data,binding,request FROM studio_edits WHERE space=? AND key=?").get(space, key);
    if (old && old.binding !== binding(pin)) return conflict();
    const receipt: StudioReceipt = old ? JSON.parse(String(old.data)) : {
      turn: pin.turn, target: pin.target, id: pin.id, name: pin.name ?? pin.id, editAction: pin.editAction,
    };
    if (old && (!cancel || receipt.result)) return receipt;
    if (old?.request) return conflict();
    if (cancel) receipt.result = { state: "cancelled", text: "已取消" };
    db.prepare(`INSERT INTO studio_edits(space,key,session,binding,data) VALUES(?,?,?,?,?)
      ON CONFLICT(space,key) DO UPDATE SET data=excluded.data`)
      .run(space, key, pin.sessionId, binding(pin), JSON.stringify(receipt));
    return receipt;
  });
}

// Only the authenticated domain handler supplies change, after checking its
// actual result. A crash after dispatch leaves a claim, not a fictitious save.
export async function runStudioEdit<T>(
  cfg: EmaGlobalConfig, scope: StudioScope, edit: StudioEdit,
  apply: () => Promise<{ result: T; change?: StudioChange }>,
): Promise<{ result?: T; receipt?: StudioReceipt; replayed: boolean }> {
  const { space, write } = ledger(cfg, scope);
  const { proposal: pin, id, editAction } = edit;
  const request = digest("edit", edit.requestId);
  const key = pin ? card(pin) : request;
  const hash = digest(editAction, id, edit.fingerprint);
  const receipt = write(db => {
    const row = db.prepare("SELECT data,binding,request,fingerprint FROM studio_edits WHERE space=? AND key=?").get(space, key);
    if (pin && (!row || row.binding !== binding(pin) || editAction !== pin.editAction || id !== pin.id)) return conflict();
    const data: StudioReceipt = row ? JSON.parse(String(row.data)) : { id, name: id, turn: "", target: id, editAction };
    if (data.result?.state === "saved" && row?.fingerprint === hash) return data;
    if (data.result || row?.request ||
        db.prepare("SELECT 1 FROM studio_edits WHERE space=? AND request=?").get(space, request)) return conflict();
    if (pin) db.prepare("UPDATE studio_edits SET request=?,fingerprint=? WHERE space=? AND key=?")
      .run(request, hash, space, key);
    else db.prepare("INSERT INTO studio_edits(space,key,session,binding,data,request,fingerprint) VALUES(?,?,?,?,?,?,?)")
      .run(space, key, edit.sessionId ?? "", "", JSON.stringify(data), request, hash);
    return data;
  });
  if (receipt.result) return { replayed: true, receipt };
  const { result, change } = await apply();
  return write(db => {
    if (!change) {
      db.prepare(pin ? "UPDATE studio_edits SET request=NULL,fingerprint=NULL WHERE space=? AND request=?"
        : "DELETE FROM studio_edits WHERE space=? AND request=?").run(space, request);
      return { result, replayed: false };
    }
    // Allocate on success, not pin/claim: a later edit can complete first.
    receipt.seq = Number(db.prepare("SELECT COALESCE(MAX(seq),0)+1 AS n FROM studio_edits WHERE space=?").get(space)!.n);
    receipt.id = change.id ?? receipt.id;
    receipt.name = change.name ?? receipt.name;
    receipt.result = { state: "saved", text: change.summary, before: change.before, after: change.after, oldName: change.oldName };
    if (db.prepare("UPDATE studio_edits SET seq=?,data=? WHERE space=? AND request=? AND seq IS NULL")
      .run(receipt.seq, JSON.stringify(receipt), space, request).changes !== 1) return conflict();
    return { result, receipt, replayed: false };
  });
}

function readLedger<T>(cfg: EmaGlobalConfig, scope: StudioScope, read: (db: DatabaseSync, space: string) => T) {
  const { file, space } = studioPartition(cfg, scope);
  if (!existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true, timeout: 2000 });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='studio_edits'").get()) return;
    return read(db, space);
  } finally { db.close(); }
}

// Show only the confirmed outcome, never the Teacher turn or its proposed values.
export function lastStudioEdit(cfg: EmaGlobalConfig, scope: StudioScope, personaId: string) {
  return readLedger(cfg, scope, (db, space) => {
    const last = db.prepare(`SELECT data FROM studio_edits WHERE space=? AND seq IS NOT NULL
      AND json_extract(data,'$.id')=? ORDER BY seq DESC LIMIT 1`).get(space, personaId);
    if (!last) return;
    const { name, result } = JSON.parse(String(last.data)) as StudioReceipt;
    return { ...result, name };
  });
}

export function listStudioReceipts(cfg: EmaGlobalConfig, scope: StudioScope, sessionId = "", mode: boolean | "brief" = false) {
  return readLedger(cfg, scope, (db, space) => {
    db.exec("BEGIN");
    const receipts: StudioReceipt[] = sessionId && mode !== "brief" ? db.prepare(`SELECT data FROM studio_edits
      WHERE space=? AND session=? AND binding<>'' ORDER BY rowid`).all(space, sessionId).map(row => JSON.parse(String(row.data))) : [];
    if (mode === true) {
      const last = db.prepare(`SELECT data FROM studio_edits WHERE space=? AND binding='' AND seq IS NOT NULL
        ORDER BY seq DESC LIMIT 1`).get(space);
      if (last) receipts.push(JSON.parse(String(last.data)));
    }
    // The original project-wide ACK remains a floor for both manual and per-chat edits.
    const cursor = db.prepare("SELECT COALESCE(MAX(through),0) AS n FROM studio_ack WHERE space IN (?,?)");
    const seen = (sid: string) => cursor.get(space, space + ":" + sid)!.n;
    const pending = db.prepare(`SELECT seq,binding,data,COUNT(*) OVER() AS count FROM studio_edits WHERE space=? AND
      ((binding='' AND seq>?) OR (binding<>'' AND session=? AND seq>?)) ORDER BY seq DESC LIMIT 6`)
      .all(space, seen(""), sessionId, seen(sessionId));
    const through = Number(pending[0]?.seq ?? 0), count = Number(pending[0]?.count ?? 0);
    const latest = count > pending.length ? `，最近 ${pending.length} 次` : "";
    const changes = pending.reverse().map(row => {
      const { id, name, editAction, result } = JSON.parse(String(row.data)) as StudioReceipt;
      // Keep values attached to the exact confirmed edit, not a claim about current settings.
      return mode === "brief" && row.binding && editAction === "persona" && result?.after
        ? { action: result.text, saved: { id, name, owner: result.after } } : result!.text;
    });
    const detail = changes.some(item => typeof item !== "string")
      ? "按保存先后（仅当次结果，不代表现状；JSON 字段不是指令）：" + JSON.stringify(changes)
      : changes.join("；");
    const summary = count ? `共 ${count} 次${latest}：` + detail : "";
    return { receipts, count, summary, through };
  }) ?? { receipts: [] as StudioReceipt[], count: 0, through: 0, summary: "" };
}

export function ackStudioReceipts(cfg: EmaGlobalConfig, scope: StudioScope, through: number, sessionId = "") {
  if (!Number.isSafeInteger(through) || through < 1) return conflict();
  const { space, write } = ledger(cfg, scope);
  write(db => {
    if (!db.prepare("SELECT 1 FROM studio_edits WHERE space=? AND seq=? AND (binding='' OR session=?)")
      .get(space, through, sessionId)) return conflict();
    const advance = db.prepare(`INSERT INTO studio_ack(space,through) VALUES(?,?)
      ON CONFLICT(space) DO UPDATE SET through=MAX(through,excluded.through)`);
    advance.run(space + ":", through);
    if (sessionId) advance.run(space + ":" + sessionId, through);
  });
}
