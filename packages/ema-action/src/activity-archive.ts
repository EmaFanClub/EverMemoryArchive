/** Historical user records in activities.sqlite. Reading never starts a scheduler or creates a store. */
import crypto from "node:crypto";
import { lstatSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { RouteKey } from "@prism-shadow/ema-core/config.js";
import { openActivitiesDb, queryDeliveryStatsOnDb } from "./delivery-store.js";

// Existing v1 journal labels are inert data, not permission to recreate linked records.
const journalKinds = ["activity_diary", "suppressed_proactive", "reflection", "open_loop_note"] as const;

function mapJournalRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    createdAtMs: Number(row.created_at_ms),
    kind: row.kind as typeof journalKinds[number],
    scope: String(row.scope),
    mood: String(row.mood),
    title: String(row.title),
    content: String(row.content),
    delivered: Number(row.delivered) === 1,
    surfacedAtMs: typeof row.surfaced_at_ms === "number" ? row.surfaced_at_ms : null,
  };
}

/** Acquire only an existing regular SQLite file, and release it before returning. */
export function readHistoryDb<T>(file: string, read: (db: DatabaseSync) => T): T | undefined {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new Error("Refusing symlink or non-regular database file");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  using db = new DatabaseSync(file, { readOnly: true });
  db.exec("BEGIN");
  const snapshot = read(db);
  db.exec("COMMIT");
  return snapshot;
}

/** The status view needs counts as well as the most recent items, all in one snapshot. */
export function readActivityStoreSnapshot(
  dbPath: string,
  dayStartMs: number,
  dayEndMs: number,
  targetRoute?: RouteKey,
) {
  return readHistoryDb(dbPath, db => {
    const count = db.prepare("SELECT COUNT(*) AS journal FROM dream_journal").get();
    const recentJournal = db.prepare(`
      SELECT id, kind, mood, title, content, delivered, created_at_ms AS createdAtMs
      FROM dream_journal ORDER BY created_at_ms DESC LIMIT 10
    `).all().map(row => ({ ...row, delivered: Number(row.delivered) === 1 }));
    const deliveryStats = queryDeliveryStatsOnDb(db, dayStartMs, dayEndMs, targetRoute);
    return {
      journalCount: Number(count?.journal ?? 0),
      recentJournal,
      deliveryStats,
    };
  });
}

/** The portable snapshot includes at most 200 journal entries. */
export function exportFullActivityBackup(dbPath: string) {
  const limit = 200;
  return readHistoryDb(dbPath, db => {
    const journal = db.prepare(`
      SELECT id, created_at_ms, kind, scope, mood, title, content, delivered, surfaced_at_ms
      FROM dream_journal ORDER BY created_at_ms ASC LIMIT ?
    `).all(limit + 1);
    return {
      dreamJournal: journal.slice(0, limit).map(mapJournalRow),
      dreamJournalTruncated: journal.length > limit,
    };
  }) ?? { dreamJournal: [], dreamJournalTruncated: false };
}

const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const millis = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : null;

export function restoreFullActivityBackup(
  dbPath: string,
  { dreamJournal }: { dreamJournal?: ReadonlyArray<Partial<ReturnType<typeof mapJournalRow>>> },
) {
  if (!dreamJournal?.length) return { restoredDreamJournal: 0 };
  // A failed import rolls back when the owned connection closes.
  using db = openActivitiesDb(dbPath);
  let restoredDreamJournal = 0;
  const nowMs = Date.now();
  db.exec("BEGIN IMMEDIATE");
  const insertJournal = db.prepare(`
    INSERT OR REPLACE INTO dream_journal (
      id, created_at_ms, kind, scope, mood, title, content, delivered, surfaced_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const j of dreamJournal) {
    const title = clean(j.title), content = clean(j.content);
    if (!title || !content) continue;
    insertJournal.run(
      clean(j.id) || `jrnl_${crypto.randomBytes(6).toString("hex")}`,
      millis(j.createdAtMs) ?? nowMs,
      j.kind && journalKinds.includes(j.kind) ? j.kind : "activity_diary",
      clean(j.scope) || "default", clean(j.mood) || "calm", title, content,
      j.delivered ? 1 : 0, millis(j.surfacedAtMs),
    );
    restoredDreamJournal++;
  }
  db.exec("COMMIT");
  return { restoredDreamJournal };
}
