/** Historical user records in activities.sqlite. Reading never starts a scheduler or creates a store. */
import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { RouteKey } from "@prism-shadow/ema-core/config.js";
import { hasSchedules, openActivitiesDb, queryDeliveryStatsOnDb } from "@prism-shadow/ema-action/delivery-store.js";

const loopStatuses = ["open", "followed_up", "resolved", "expired"] as const;
const journalKinds = ["activity_diary", "suppressed_proactive", "reflection", "open_loop_note"] as const;
type OpenLoopStatus = typeof loopStatuses[number];
type DreamJournalKind = typeof journalKinds[number];
type SelfScheduleKind = "thought" | "commitment" | "self_activity";

type SelfScheduleStatus =
  | "failed"
  | "pending"
  | "fired"
  | "cancelled"
  | "superseded_by_inbound"
  | "expired";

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

function mapSelfScheduleRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    personaId: String(row.persona_id),
    world: String(row.world),
    channelId: String(row.channel_id),
    scope: String(row.scope),
    kind: row.kind as SelfScheduleKind,
    // Reconsideration is not evidence of delivery.
    ...(Number(row.review_count) > 0 ? { reviewCount: Number(row.review_count) } : {}),
    fireAtMs: Number(row.fire_at_ms),
    note: String(row.note),
    cancelOnUserReply: Number(row.cancel_on_user_reply) === 1,
    status: row.status as SelfScheduleStatus,
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    firedAtMs: typeof row.fired_at_ms === "number" ? Number(row.fired_at_ms) : null,
  };
}

/** Missing histories are normal. Reject links rather than following them outside the persona. */
export function readHistoryDb<T>(file: string, read: (db: DatabaseSync) => T): T | undefined {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new Error("Expected a regular history file");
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

export function readSelfSchedules(dbPath: string, filter: Partial<RouteKey> & { pending?: boolean } = {}) {
  return readHistoryDb(dbPath, db => {
    if (!hasSchedules(db)) return [];
    const { world, channelId, scope, pending } = filter;
    return db.prepare(
      "SELECT * FROM self_schedules WHERE (? IS NULL OR world = ?) AND (? IS NULL OR channel_id = ?)" +
      " AND (? IS NULL OR scope = ?) AND (? = 0 OR status = 'pending')" +
      " ORDER BY fire_at_ms ASC, created_at_ms ASC LIMIT 20",
    ).all(world ?? null, world ?? null, channelId ?? null, channelId ?? null, scope ?? null, scope ?? null, pending ? 1 : 0)
      .map(mapSelfScheduleRow);
  }) ?? [];
}

/** The status view needs counts as well as the most recent items, all in one snapshot. */
export function readActivityStoreSnapshot(
  dbPath: string,
  dayStartMs: number,
  dayEndMs: number,
  targetRoute?: RouteKey,
) {
  return readHistoryDb(dbPath, db => {
    const openLoopsCountRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM open_loops WHERE status IN ('open', 'followed_up')`)
      .get() as { cnt: number };
    const journalCountRow = db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as {
      cnt: number;
    };
    const openLoops = db
      .prepare(
        `SELECT * FROM open_loops WHERE status IN ('open', 'followed_up') ORDER BY COALESCE(due_at_ms, created_at_ms) ASC LIMIT 20`,
      )
      .all()
      .map(mapLoopRow);
    const recentJournal = db
      .prepare(`SELECT * FROM dream_journal ORDER BY created_at_ms DESC LIMIT 10`)
      .all()
      .map(mapJournalRow);
    const deliveryStats = queryDeliveryStatsOnDb(db, dayStartMs, dayEndMs, targetRoute);
    return {
      openLoopsCount: Number(openLoopsCountRow?.cnt ?? 0),
      journalCount: Number(journalCountRow?.cnt ?? 0),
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
