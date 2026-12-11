/**
 * @prism-shadow/ema - Read-Only Activity Snapshots & Full Backup/Restore
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  mapJournalRow,
  mapLoopRow,
  openActivitiesDb,
  queryDeliveryStatsOnDb,
  type ActivityDeliveryStats,
  type RouteKey,
} from "./store-schema.js";
import { listSelfSchedulesOnDb } from "./self-schedule.js";
import type { DreamJournalEntry, OpenLoopRecord, SelfScheduleRecord } from "./types.js";

/**
 * Strictly read-only status snapshot helper for HTTP inspection:
 * - Never creates a DB file if missing;
 * - Opens existing DB with `{ readOnly: true }` inside a single `BEGIN` snapshot (no DDL/WAL writes).
 */
export function readActivityStoreSnapshot(
  dbPath: string,
  dayStartMs: number,
  dayEndMs: number,
  targetRoute?: RouteKey,
): {
  exists: boolean;
  openLoopsCount: number;
  journalCount: number;
  openLoops: OpenLoopRecord[];
  recentJournal: DreamJournalEntry[];
  pendingSelfSchedules: SelfScheduleRecord[];
  deliveryStats: ActivityDeliveryStats;
} {
  if (dbPath !== ":memory:" && !fs.existsSync(dbPath)) {
    return {
      exists: false,
      openLoopsCount: 0,
      journalCount: 0,
      openLoops: [],
      recentJournal: [],
      pendingSelfSchedules: [],
      deliveryStats: {
        personaSentTodayCount: 0,
        targetLastSentAtMs: null,
        targetUnansweredStreak: 0,
        targetLastInboundAtMs: null,
        targetInboundSeq: 0,
        lastActiveRoute: null,
      },
    };
  }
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
    const hasSelfSchedulesTable = Boolean(
      db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_schedules'`)
        .get(),
    );
    const pendingSelfSchedules = hasSelfSchedulesTable
      ? listSelfSchedulesOnDb(db, {
          ...(targetRoute ? targetRoute : {}),
          statuses: ["pending"],
          limit: 10,
        })
      : [];
    const deliveryStats = queryDeliveryStatsOnDb(db, dayStartMs, dayEndMs, targetRoute);
    db.exec("COMMIT");
    return {
      exists: true,
      openLoopsCount: Number(openLoopsCountRow?.cnt ?? 0),
      journalCount: Number(journalCountRow?.cnt ?? 0),
      openLoops,
      recentJournal,
      pendingSelfSchedules,
      deliveryStats,
    };
  } finally {
    db.close();
  }
}

export interface FullActivityBackupData {
  readonly exists: boolean;
  readonly openLoops: OpenLoopRecord[];
  readonly dreamJournal: DreamJournalEntry[];
  readonly openLoopsTotal: number;
  readonly dreamJournalTotal: number;
  readonly openLoopsTruncated: boolean;
  readonly dreamJournalTruncated: boolean;
}

/**
 * Read-only backup exporter for `activities.sqlite` that exports ALL Open Loops (including
 * `followed_up`, `resolved`, and `expired` rows with exact IDs, counters, and timestamps)
 * and `dream_journal` rows under strict row limits.
 */
export function exportFullActivityBackup(
  dbPath: string,
  options?: { maxOpenLoops?: number; maxJournalEntries?: number },
): FullActivityBackupData {
  if (dbPath !== ":memory:" && !fs.existsSync(dbPath)) {
    return {
      exists: false,
      openLoops: [],
      dreamJournal: [],
      openLoopsTotal: 0,
      dreamJournalTotal: 0,
      openLoopsTruncated: false,
      dreamJournalTruncated: false,
    };
  }
  const maxOpenLoops = Math.max(1, Math.min(500, options?.maxOpenLoops ?? 200));
  const maxJournalEntries = Math.max(1, Math.min(500, options?.maxJournalEntries ?? 200));
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
    const loopCount = Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM open_loops`).get() as { cnt: number })?.cnt ?? 0,
    );
    const journalCount = Number(
      (db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as { cnt: number })?.cnt ?? 0,
    );
    const openLoops = db
      .prepare(`SELECT * FROM open_loops ORDER BY created_at_ms ASC LIMIT ?`)
      .all(maxOpenLoops)
      .map(mapLoopRow);
    const dreamJournal = db
      .prepare(`SELECT * FROM dream_journal ORDER BY created_at_ms ASC LIMIT ?`)
      .all(maxJournalEntries)
      .map(mapJournalRow);
    db.exec("COMMIT");
    return {
      exists: true,
      openLoops,
      dreamJournal,
      openLoopsTotal: loopCount,
      dreamJournalTotal: journalCount,
      openLoopsTruncated: loopCount > openLoops.length,
      dreamJournalTruncated: journalCount > dreamJournal.length,
    };
  } finally {
    db.close();
  }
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
        insertLoop.run(
          id,
          title,
          summary,
          scope,
          world,
          channelId,
          dueAtMs,
          status,
          followUpCount,
          lastFollowedUpAtMs,
          sourceRef,
          createdAtMs,
          updatedAtMs,
        );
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
        insertJournal.run(
          id,
          createdAtMs,
          kind,
          scope,
          mood,
          title,
          content,
          relatedLoopId,
          delivered,
          surfacedAtMs,
        );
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
