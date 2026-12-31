/** Historical user records in activities.sqlite. Reading never starts a scheduler or creates a store. */
import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { RouteKey } from "@prism-shadow/ema-core/config.js";
import { hasSchedules, openActivitiesDb, queryDeliveryStatsOnDb } from "@prism-shadow/ema-action/delivery-store.js";

type OpenLoopStatus = "open" | "followed_up" | "resolved" | "expired";

type SelfScheduleKind = "thought" | "commitment" | "self_activity";

type SelfScheduleStatus =
  | "failed"
  | "pending"
  | "fired"
  | "cancelled"
  | "superseded_by_inbound"
  | "expired";

interface ScheduledItem extends RouteKey {
  id: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface SelfScheduleRecord extends ScheduledItem {
  /** Reconsideration count, not evidence of delivery. */
  reviewCount?: number;
  personaId: string;
  kind: SelfScheduleKind;
  fireAtMs: number;
  note: string;
  cancelOnUserReply: boolean;
  status: SelfScheduleStatus;
  firedAtMs: number | null;
}

export interface OpenLoopRecord extends ScheduledItem {
  title: string;
  summary: string;
  status: OpenLoopStatus;
  dueAtMs: number | null;
  sourceRef: string;
  followUpCount: number;
  lastFollowedUpAtMs: number | null;
}

type DreamJournalKind =
  | "activity_diary"
  | "suppressed_proactive"
  | "reflection"
  | "open_loop_note";

export interface DreamJournalEntry {
  id: string;
  createdAtMs: number;
  kind: DreamJournalKind;
  scope: string;
  mood: string;
  title: string;
  content: string;
  relatedLoopId: string | null;
  delivered: boolean;
  surfacedAtMs: number | null;
}

function mapLoopRow(row: Record<string, unknown>): OpenLoopRecord {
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

function mapJournalRow(row: Record<string, unknown>): DreamJournalEntry {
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

function mapSelfScheduleRow(row: Record<string, unknown>): SelfScheduleRecord {
  return {
    id: String(row.id),
    personaId: String(row.persona_id),
    world: String(row.world),
    channelId: String(row.channel_id),
    scope: String(row.scope),
    kind: row.kind as SelfScheduleKind,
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

export function readSelfSchedules(dbPath: string, filter: Partial<RouteKey> & { pending?: boolean } = {}): SelfScheduleRecord[] {
  if (!fs.existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    if (!hasSchedules(db)) return [];
    const { world, channelId, scope, pending } = filter;
    return db.prepare(
      "SELECT * FROM self_schedules WHERE (? IS NULL OR world = ?) AND (? IS NULL OR channel_id = ?)" +
      " AND (? IS NULL OR scope = ?) AND (? = 0 OR status = 'pending')" +
      " ORDER BY fire_at_ms ASC, created_at_ms ASC LIMIT 20",
    ).all(world ?? null, world ?? null, channelId ?? null, channelId ?? null, scope ?? null, scope ?? null, pending ? 1 : 0)
      .map(mapSelfScheduleRow);
  } finally { db.close(); }
}

/** The status view needs counts as well as the most recent items, all in one snapshot. */
export function readActivityStoreSnapshot(
  dbPath: string,
  dayStartMs: number,
  dayEndMs: number,
  targetRoute?: RouteKey,
) {
  if (!fs.existsSync(dbPath)) return;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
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
    db.exec("COMMIT");
    return {
      openLoopsCount: Number(openLoopsCountRow?.cnt ?? 0),
      journalCount: Number(journalCountRow?.cnt ?? 0),
      openLoops,
      recentJournal,
      deliveryStats,
    };
  } finally {
    db.close();
  }
}

/** The existing backup format exports at most 200 entries per table; one extra row signals truncation. */
export function exportFullActivityBackup(dbPath: string) {
  if (!fs.existsSync(dbPath)) return { openLoops: [], dreamJournal: [], openLoopsTruncated: false, dreamJournalTruncated: false };
  const limit = 200;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
    const openLoops = db.prepare("SELECT * FROM open_loops ORDER BY created_at_ms ASC LIMIT ?").all(limit + 1);
    const journal = db.prepare("SELECT * FROM dream_journal ORDER BY created_at_ms ASC LIMIT ?").all(limit + 1);
    db.exec("COMMIT");
    return {
      openLoops: openLoops.slice(0, limit).map(mapLoopRow),
      dreamJournal: journal.slice(0, limit).map(mapJournalRow),
      openLoopsTruncated: openLoops.length > limit,
      dreamJournalTruncated: journal.length > limit,
    };
  } finally { db.close(); }
}

/**
 * Losslessly restores validated `open_loops` and `dream_journal` entries into a freshly created
 * `activities.sqlite` store inside a single transaction.
 */
export function restoreFullActivityBackup(
  dbPath: string,
  data: {
    openLoops?: ReadonlyArray<Partial<OpenLoopRecord>>;
    dreamJournal?: ReadonlyArray<Partial<DreamJournalEntry>>;
  },
): { restoredOpenLoops: number; restoredDreamJournal: number } {
  const db = openActivitiesDb(dbPath);
  let restoredOpenLoops = 0;
  let restoredDreamJournal = 0;
  try {
    const validLoopStatuses = new Set(["open", "followed_up", "resolved", "expired"]);
    const validJournalKinds = new Set([
      "activity_diary",
      "suppressed_proactive",
      "reflection",
      "open_loop_note",
    ]);
    const nowMs = Date.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      const insertLoop = db.prepare(`
        INSERT OR REPLACE INTO open_loops (
          id, title, summary, scope, world, channel_id,
          due_at_ms, status, follow_up_count, last_followed_up_at_ms,
          source_ref, created_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of data.openLoops ?? []) {
        const id =
          typeof l.id === "string" && l.id.trim()
            ? l.id.trim()
            : `loop_${crypto.randomBytes(6).toString("hex")}`;
        const title = typeof l.title === "string" ? l.title.trim() : "";
        const summary = typeof l.summary === "string" ? l.summary.trim() : "";
        const scope = typeof l.scope === "string" ? l.scope.trim() : "";
        const world = typeof l.world === "string" ? l.world.trim() : "";
        const channelId = typeof l.channelId === "string" ? l.channelId.trim() : "";
        if (!title || !summary || !scope || !world || !channelId) continue;
        const status =
          typeof l.status === "string" && validLoopStatuses.has(l.status) ? l.status : "open";
        const dueAtMs =
          typeof l.dueAtMs === "number" && Number.isFinite(l.dueAtMs) ? Math.floor(l.dueAtMs) : null;
        const followUpCount =
          typeof l.followUpCount === "number" &&
          Number.isInteger(l.followUpCount) &&
          l.followUpCount >= 0
            ? l.followUpCount
            : 0;
        const lastFollowedUpAtMs =
          typeof l.lastFollowedUpAtMs === "number" && Number.isFinite(l.lastFollowedUpAtMs)
            ? Math.floor(l.lastFollowedUpAtMs)
            : null;
        const sourceRef =
          typeof l.sourceRef === "string" && l.sourceRef.trim()
            ? l.sourceRef.trim()
            : "restored://backup";
        const createdAtMs =
          typeof l.createdAtMs === "number" && Number.isFinite(l.createdAtMs)
            ? Math.floor(l.createdAtMs)
            : nowMs;
        const updatedAtMs =
          typeof l.updatedAtMs === "number" && Number.isFinite(l.updatedAtMs)
            ? Math.floor(l.updatedAtMs)
            : createdAtMs;
        insertLoop.run(id, title, summary, scope, world, channelId, dueAtMs, status, followUpCount,
          lastFollowedUpAtMs, sourceRef, createdAtMs, updatedAtMs);
        restoredOpenLoops += 1;
      }

      const insertJournal = db.prepare(`
        INSERT OR REPLACE INTO dream_journal (
          id, created_at_ms, kind, scope, mood, title, content,
          related_loop_id, delivered, surfaced_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const j of data.dreamJournal ?? []) {
        const id =
          typeof j.id === "string" && j.id.trim()
            ? j.id.trim()
            : `jrnl_${crypto.randomBytes(6).toString("hex")}`;
        const createdAtMs =
          typeof j.createdAtMs === "number" && Number.isFinite(j.createdAtMs)
            ? Math.floor(j.createdAtMs)
            : nowMs;
        const kind =
          typeof j.kind === "string" && validJournalKinds.has(j.kind) ? j.kind : "activity_diary";
        const scope = typeof j.scope === "string" && j.scope.trim() ? j.scope.trim() : "default";
        const mood = typeof j.mood === "string" && j.mood.trim() ? j.mood.trim() : "calm";
        const title = typeof j.title === "string" ? j.title.trim() : "";
        const content = typeof j.content === "string" ? j.content.trim() : "";
        if (!title || !content) continue;
        const relatedLoopId =
          typeof j.relatedLoopId === "string" && j.relatedLoopId.trim()
            ? j.relatedLoopId.trim()
            : null;
        const delivered = j.delivered ? 1 : 0;
        const surfacedAtMs =
          typeof j.surfacedAtMs === "number" && Number.isFinite(j.surfacedAtMs)
            ? Math.floor(j.surfacedAtMs)
            : null;
        insertJournal.run(id, createdAtMs, kind, scope, mood, title, content, relatedLoopId, delivered, surfacedAtMs);
        restoredDreamJournal += 1;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { restoredOpenLoops, restoredDreamJournal };
  } finally {
    db.close();
  }
}
