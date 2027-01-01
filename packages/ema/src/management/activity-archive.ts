/** Historical user records in activities.sqlite. Reading never starts a scheduler or creates a store. */
import crypto from "node:crypto";
import { lstatSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { RouteKey } from "@prism-shadow/ema-core/config.js";
import { openActivitiesDb, queryDeliveryStatsOnDb } from "@prism-shadow/ema-action/delivery-store.js";

const loopStatuses = ["open", "followed_up", "resolved", "expired"] as const;
const journalKinds = ["activity_diary", "suppressed_proactive", "reflection", "open_loop_note"] as const;
type OpenLoopStatus = typeof loopStatuses[number];
type DreamJournalKind = typeof journalKinds[number];

export type OpenLoopRecord = ReturnType<typeof mapLoopRow>;
export type DreamJournalEntry = ReturnType<typeof mapJournalRow>;

function mapLoopRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    title: String(row.title),
    summary: String(row.summary),
    scope: String(row.scope),
    world: String(row.world),
    channelId: String(row.channel_id),
    status: row.status as OpenLoopStatus,
    dueAtMs: typeof row.due_at_ms === "number" ? row.due_at_ms : null,
    sourceRef: String(row.source_ref),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    followUpCount: Number(row.follow_up_count || 0),
    lastFollowedUpAtMs:
      typeof row.last_followed_up_at_ms === "number" ? row.last_followed_up_at_ms : null,
  };
}

function mapJournalRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    createdAtMs: Number(row.created_at_ms),
    kind: row.kind as DreamJournalKind,
    scope: String(row.scope),
    mood: String(row.mood),
    title: String(row.title),
    content: String(row.content),
    relatedLoopId: typeof row.related_loop_id === "string" ? row.related_loop_id : null,
    delivered: Number(row.delivered) === 1,
    surfacedAtMs: typeof row.surfaced_at_ms === "number" ? row.surfaced_at_ms : null,
  };
}

/** Acquire only an existing regular SQLite file, and release it before returning. */
export function readHistoryDb<T>(file: string, read: (db: DatabaseSync) => T): T | undefined {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new Error("Expected a regular database file");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("BEGIN");
    const snapshot = read(db);
    db.exec("COMMIT");
    return snapshot;
  } finally {
    db.close();
  }
}

/** The status view needs counts as well as the most recent items, all in one snapshot. */
export function readActivityStoreSnapshot(
  dbPath: string,
  dayStartMs: number,
  dayEndMs: number,
  targetRoute?: RouteKey,
) {
  return readHistoryDb(dbPath, db => {
    const pending = "FROM open_loops WHERE status IN ('open', 'followed_up')";
    const counts = db.prepare(`SELECT
      (SELECT COUNT(*) ${pending}) AS loops, (SELECT COUNT(*) FROM dream_journal) AS journal`).get();
    // The status panel must not receive delivery previews, source references or channel IDs.
    const openLoops = db.prepare(`
      SELECT id, title, status, scope, due_at_ms AS dueAtMs ${pending}
      ORDER BY COALESCE(due_at_ms, created_at_ms) ASC LIMIT 20
    `).all();
    const recentJournal = db.prepare(`
      SELECT id, kind, mood, title, content, delivered, created_at_ms AS createdAtMs
      FROM dream_journal ORDER BY created_at_ms DESC LIMIT 10
    `).all().map(row => ({ ...row, delivered: Number(row.delivered) === 1 }));
    const deliveryStats = queryDeliveryStatsOnDb(db, dayStartMs, dayEndMs, targetRoute);
    return {
      openLoopsCount: Number(counts?.loops ?? 0),
      journalCount: Number(counts?.journal ?? 0),
      openLoops,
      recentJournal,
      deliveryStats,
    };
  });
}

/** The existing backup format exports at most 200 entries per table; one extra row signals truncation. */
export function exportFullActivityBackup(dbPath: string) {
  const limit = 200;
  return readHistoryDb(dbPath, db => {
    const openLoops = db.prepare("SELECT * FROM open_loops ORDER BY created_at_ms ASC LIMIT ?").all(limit + 1);
    const journal = db.prepare("SELECT * FROM dream_journal ORDER BY created_at_ms ASC LIMIT ?").all(limit + 1);
    return {
      openLoops: openLoops.slice(0, limit).map(mapLoopRow),
      dreamJournal: journal.slice(0, limit).map(mapJournalRow),
      openLoopsTruncated: openLoops.length > limit,
      dreamJournalTruncated: journal.length > limit,
    };
  }) ?? { openLoops: [], dreamJournal: [], openLoopsTruncated: false, dreamJournalTruncated: false };
}

const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const millis = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : null;

// Restore both v1 tables together. Keep legacy defaults for sparse snapshots.
export function restoreFullActivityBackup(
  dbPath: string,
  data: {
    openLoops?: ReadonlyArray<Partial<OpenLoopRecord>>;
    dreamJournal?: ReadonlyArray<Partial<DreamJournalEntry>>;
  },
): { restoredOpenLoops: number; restoredDreamJournal: number } {
  if (!data.openLoops?.length && !data.dreamJournal?.length)
    return { restoredOpenLoops: 0, restoredDreamJournal: 0 };
  const db = openActivitiesDb(dbPath);
  let restoredOpenLoops = 0;
  let restoredDreamJournal = 0;
  try {
    const nowMs = Date.now();
    db.exec("BEGIN IMMEDIATE");
    const insertLoop = db.prepare(`
      INSERT OR REPLACE INTO open_loops (
        id, title, summary, scope, world, channel_id,
        due_at_ms, status, follow_up_count, last_followed_up_at_ms,
        source_ref, created_at_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const l of data.openLoops ?? []) {
      const title = clean(l.title), summary = clean(l.summary);
      const scope = clean(l.scope), world = clean(l.world), channel = clean(l.channelId);
      if (!title || !summary || !scope || !world || !channel) continue;
      const created = millis(l.createdAtMs) ?? nowMs;
      const count = l.followUpCount ?? 0;
      insertLoop.run(
        clean(l.id) || `loop_${crypto.randomBytes(6).toString("hex")}`,
        title, summary, scope, world, channel, millis(l.dueAtMs),
        l.status && loopStatuses.includes(l.status) ? l.status : "open",
        Number.isInteger(count) && count >= 0 ? count : 0,
        millis(l.lastFollowedUpAtMs), clean(l.sourceRef) || "restored://backup",
        created, millis(l.updatedAtMs) ?? created,
      );
      restoredOpenLoops++;
    }

    const insertJournal = db.prepare(`
      INSERT OR REPLACE INTO dream_journal (
        id, created_at_ms, kind, scope, mood, title, content,
        related_loop_id, delivered, surfaced_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const j of data.dreamJournal ?? []) {
      const title = clean(j.title), content = clean(j.content);
      if (!title || !content) continue;
      insertJournal.run(
        clean(j.id) || `jrnl_${crypto.randomBytes(6).toString("hex")}`,
        millis(j.createdAtMs) ?? nowMs,
        j.kind && journalKinds.includes(j.kind) ? j.kind : "activity_diary",
        clean(j.scope) || "default", clean(j.mood) || "calm", title, content,
        clean(j.relatedLoopId) || null, j.delivered ? 1 : 0, millis(j.surfacedAtMs),
      );
      restoredDreamJournal++;
    }
    db.exec("COMMIT");
    return { restoredOpenLoops, restoredDreamJournal };
  } finally {
    // Closing the connection rolls back an uncommitted transaction.
    db.close();
  }
}
