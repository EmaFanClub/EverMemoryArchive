/**
 * @prism-shadow/ema - SQLite Store for Open Loops, Dream Journal & Proactive Delivery Tracking
 *
 * Hardening guarantees:
 * - Per-route `(world, channel_id, scope)` inbound watermark (monotonically advancing; out-of-order
 *   or cross-scope inbound never clears another route's unanswered streak).
 * - Atomic single-transaction commits for D_0 Open-Loop deltas and proactive delivery accounting.
 * - True read-only cold snapshot (`{ readOnly: true }`) that never creates files or runs DDL on GET.
 * - Exact `COUNT(*)` totals separated from paginated list queries; no `LIMIT 20` streak truncation.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  DreamJournalEntry,
  DreamJournalKind,
  OpenLoopRecord,
  OpenLoopStatus,
  ProactiveDeliveryRecord,
  ProactiveMomentKind,
} from "./types.js";

function openActivitiesDb(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;

      CREATE TABLE IF NOT EXISTS open_loops (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        scope TEXT NOT NULL,
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        status TEXT NOT NULL,
        due_at_ms INTEGER,
        source_ref TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        follow_up_count INTEGER NOT NULL DEFAULT 0,
        last_followed_up_at_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_open_loops_due
        ON open_loops(status, scope, due_at_ms);

      CREATE TABLE IF NOT EXISTS dream_journal (
        id TEXT PRIMARY KEY,
        created_at_ms INTEGER NOT NULL,
        kind TEXT NOT NULL,
        scope TEXT NOT NULL,
        mood TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        related_loop_id TEXT,
        delivered INTEGER NOT NULL DEFAULT 0,
        surfaced_at_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_dream_journal_created
        ON dream_journal(created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS proactive_deliveries (
        id TEXT PRIMARY KEY,
        sent_at_ms INTEGER NOT NULL,
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        loop_id TEXT,
        message_preview TEXT NOT NULL,
        adapter_message_id TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_proactive_deliveries_sent
        ON proactive_deliveries(sent_at_ms DESC);

      CREATE INDEX IF NOT EXISTS idx_proactive_deliveries_route
        ON proactive_deliveries(world, channel_id, scope, sent_at_ms DESC);

      CREATE TABLE IF NOT EXISTS route_inbound_watermarks (
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        last_inbound_at_ms INTEGER NOT NULL,
        inbound_seq INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (world, channel_id, scope)
      );

      CREATE TABLE IF NOT EXISTS d0_applied_batches (
        batch_key TEXT PRIMARY KEY,
        applied_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seen_social_items (
        item_url TEXT PRIMARY KEY,
        seen_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_seen_social_items_seen_at
        ON seen_social_items(seen_at_ms);

      CREATE TABLE IF NOT EXISTS activity_ticks (
        id TEXT PRIMARY KEY,
        evaluated_at_ms INTEGER NOT NULL,
        activity_id TEXT NOT NULL,
        intent_kind TEXT NOT NULL,
        intent_reason TEXT NOT NULL,
        policy_action TEXT NOT NULL,
        policy_reason TEXT NOT NULL,
        delivery_status TEXT,
        delivery_reason TEXT,
        title TEXT NOT NULL,
        message_preview TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_activity_ticks_evaluated
        ON activity_ticks(evaluated_at_ms DESC);
    `);
    // Idempotent migration: add `moment_kind` column to `proactive_deliveries` on existing DBs
    const delCols = db
      .prepare(`PRAGMA table_info(proactive_deliveries)`)
      .all() as Array<{ name?: string }>;
    if (!delCols.some((c) => c.name === "moment_kind")) {
      db.exec(`ALTER TABLE proactive_deliveries ADD COLUMN moment_kind TEXT`);
    }
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

function mapLoopRow(row: any): OpenLoopRecord {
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

function mapJournalRow(row: any): DreamJournalEntry {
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

export interface RouteKey {
  world: string;
  channelId: string;
  scope: string;
}

export interface ActivityDeliveryStats {
  /** Persona-wide proactive deliveries in `[dayStartMs, dayEndMs)`. */
  personaSentTodayCount: number;
  /** Most recent proactive delivery timestamp on `targetRoute` (or null). */
  targetLastSentAtMs: number | null;
  /** Consecutive deliveries on `targetRoute` strictly after `targetRoute`'s last qualified inbound. */
  targetUnansweredStreak: number;
  /** Last qualified user inbound timestamp on `targetRoute` (strictly per-route). */
  targetLastInboundAtMs: number | null;
  /** Monotonic inbound sequence counter on `targetRoute` (used to detect inbound arriving mid-tick). */
  targetInboundSeq: number;
  /** Most recently active route across the persona. */
  lastActiveRoute: RouteKey | null;
}

function queryDeliveryStatsOnDb(
  db: DatabaseSync,
  dayStartMs: number,
  dayEndMs: number,
  explicitRoute?: RouteKey,
): ActivityDeliveryStats {
  const todayRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM proactive_deliveries WHERE sent_at_ms >= ? AND sent_at_ms < ?`,
    )
    .get(dayStartMs, dayEndMs) as { cnt: number };

  const latestRouteRow = db
    .prepare(
      `SELECT world, channel_id, scope, last_inbound_at_ms, inbound_seq
       FROM route_inbound_watermarks
       ORDER BY last_inbound_at_ms DESC
       LIMIT 1`,
    )
    .get() as
    | {
        world: string;
        channel_id: string;
        scope: string;
        last_inbound_at_ms: number;
        inbound_seq: number;
      }
    | undefined;

  const lastActiveRoute: RouteKey | null = latestRouteRow
    ? {
        world: String(latestRouteRow.world),
        channelId: String(latestRouteRow.channel_id),
        scope: String(latestRouteRow.scope),
      }
    : null;

  const target = explicitRoute || lastActiveRoute;
  if (!target) {
    return {
      personaSentTodayCount: Number(todayRow?.cnt ?? 0),
      targetLastSentAtMs: null,
      targetUnansweredStreak: 0,
      targetLastInboundAtMs: null,
      targetInboundSeq: 0,
      lastActiveRoute: null,
    };
  }

  const wmRow = db
    .prepare(
      `SELECT last_inbound_at_ms, inbound_seq
       FROM route_inbound_watermarks
       WHERE world = ? AND channel_id = ? AND scope = ?`,
    )
    .get(target.world, target.channelId, target.scope) as
    | { last_inbound_at_ms: number; inbound_seq: number }
    | undefined;

  const targetLastInboundAtMs = wmRow ? Number(wmRow.last_inbound_at_ms) : null;
  const targetInboundSeq = wmRow ? Number(wmRow.inbound_seq) : 0;

  const lastSentRow = db
    .prepare(
      `SELECT MAX(sent_at_ms) AS max_sent
       FROM proactive_deliveries
       WHERE world = ? AND channel_id = ? AND scope = ?`,
    )
    .get(target.world, target.channelId, target.scope) as { max_sent: number | null };

  const streakRow = (
    targetLastInboundAtMs !== null
      ? db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM proactive_deliveries
             WHERE world = ? AND channel_id = ? AND scope = ? AND sent_at_ms > ?`,
          )
          .get(target.world, target.channelId, target.scope, targetLastInboundAtMs)
      : db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM proactive_deliveries
             WHERE world = ? AND channel_id = ? AND scope = ?`,
          )
          .get(target.world, target.channelId, target.scope)
  ) as { cnt: number };

  return {
    personaSentTodayCount: Number(todayRow?.cnt ?? 0),
    targetLastSentAtMs:
      typeof lastSentRow?.max_sent === "number" ? Number(lastSentRow.max_sent) : null,
    targetUnansweredStreak: Number(streakRow?.cnt ?? 0),
    targetLastInboundAtMs,
    targetInboundSeq,
    lastActiveRoute,
  };
}

export class EmaActivityStore {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = openActivitiesDb(dbPath);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("EmaActivityStore is closed.");
    }
  }

  upsertOpenLoop(input: {
    id?: string;
    title: string;
    summary: string;
    scope: string;
    world: string;
    channelId: string;
    dueAtMs?: number | null;
    sourceRef: string;
    nowMs?: number;
  }): OpenLoopRecord {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    const normalizedTitle = input.title.trim().slice(0, 120);
    // Include sourceRef in deterministic ID so same-title NEW events don't collide with resolved ones,
    // while replaying the exact same D_0 sourceRef remains strictly idempotent!
    const id =
      input.id?.trim() ||
      `loop_${crypto
        .createHash("sha256")
        .update(`${input.world}|${input.channelId}|${input.scope}|${input.sourceRef}|${normalizedTitle.toLowerCase()}`)
        .digest("hex")
        .slice(0, 12)}`;

    const existing = this.db.prepare(`SELECT scope, world, channel_id FROM open_loops WHERE id = ?`).get(id) as
      | { scope: string; world: string; channel_id: string }
      | undefined;
    if (
      existing &&
      (existing.scope !== input.scope ||
        existing.world !== input.world ||
        existing.channel_id !== input.channelId)
    ) {
      throw new Error(
        `OpenLoop ID "${id}" belongs to a different route (${existing.world}/${existing.channel_id}/${existing.scope}).`,
      );
    }

    this.db
      .prepare(`
        INSERT INTO open_loops (
          id, title, summary, scope, world, channel_id, status, due_at_ms,
          source_ref, created_at_ms, updated_at_ms, follow_up_count, last_followed_up_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, 0, NULL)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          summary = excluded.summary,
          due_at_ms = COALESCE(excluded.due_at_ms, open_loops.due_at_ms),
          source_ref = excluded.source_ref,
          updated_at_ms = excluded.updated_at_ms
      `)
      .run(
        id,
        normalizedTitle,
        input.summary.trim().slice(0, 500),
        input.scope,
        input.world,
        input.channelId,
        input.dueAtMs ?? null,
        input.sourceRef,
        nowMs,
        nowMs,
      );

    const row = this.db.prepare(`SELECT * FROM open_loops WHERE id = ?`).get(id);
    return mapLoopRow(row);
  }

  /**
   * Atomically applies a D_0 batch's Open-Loop resolutions and extractions in ONE transaction,
   * deduplicated by `batchKey` (`${sourceRef}|${scope}`) so retries never double-apply.
   */
  applyD0OpenLoopDelta(params: {
    batchKey: string;
    world: string;
    channelId: string;
    scope: string;
    sourceRef: string;
    eventTimestampMs: number;
    extracted: ReadonlyArray<{ title: string; summary: string; dueInMinutes?: number }>;
    resolvedLoopIds: ReadonlyArray<string>;
  }): { applied: boolean; upsertedCount: number; resolvedCount: number } {
    this.assertOpen();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const already = this.db
        .prepare(`SELECT 1 FROM d0_applied_batches WHERE batch_key = ?`)
        .get(params.batchKey);
      if (already) {
        this.db.exec("COMMIT");
        return { applied: false, upsertedCount: 0, resolvedCount: 0 };
      }

      let resolvedCount = 0;
      const resolveStmt = this.db.prepare(`
        UPDATE open_loops
        SET status = 'resolved', updated_at_ms = ?
        WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
      `);
      for (const loopId of params.resolvedLoopIds) {
        const res = resolveStmt.run(
          params.eventTimestampMs,
          loopId,
          params.world,
          params.channelId,
          params.scope,
        );
        if (Number(res.changes) > 0) resolvedCount += 1;
      }

      let upsertedCount = 0;
      for (const draft of params.extracted) {
        const dueAtMs =
          typeof draft.dueInMinutes === "number" &&
          Number.isFinite(draft.dueInMinutes) &&
          draft.dueInMinutes > 0
            ? params.eventTimestampMs + draft.dueInMinutes * 60_000
            : null;
        this.upsertOpenLoop({
          title: draft.title,
          summary: draft.summary,
          scope: params.scope,
          world: params.world,
          channelId: params.channelId,
          dueAtMs,
          sourceRef: params.sourceRef,
          nowMs: params.eventTimestampMs,
        });
        upsertedCount += 1;
      }

      this.db
        .prepare(`INSERT INTO d0_applied_batches (batch_key, applied_at_ms) VALUES (?, ?)`)
        .run(params.batchKey, Date.now());
      this.db.exec("COMMIT");
      return { applied: true, upsertedCount, resolvedCount };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  getOpenLoop(id: string): OpenLoopRecord | null {
    this.assertOpen();
    const row = this.db.prepare(`SELECT * FROM open_loops WHERE id = ?`).get(id);
    return row ? mapLoopRow(row) : null;
  }

  countOpenLoops(statuses: ReadonlyArray<OpenLoopStatus> = ["open", "followed_up"]): number {
    this.assertOpen();
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM open_loops WHERE status IN (${statuses.map(() => "?").join(",")})`)
      .get(...statuses) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  countJournalEntries(): number {
    this.assertOpen();
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  /**
   * Lists genuinely due loops (`due_at_ms IS NOT NULL AND due_at_ms <= dueBeforeMs`) separately
   * from undated/upcoming loops so old undated loops can never crowd out due hooks.
   */
  listDueOpenLoops(params: {
    world: string;
    channelId: string;
    scope: string;
    dueBeforeMs: number;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const limit = Math.max(1, Math.min(100, params.limit ?? 10));
    const rows = this.db
      .prepare(`
        SELECT * FROM open_loops
        WHERE status IN ('open', 'followed_up')
          AND world = ? AND channel_id = ? AND scope = ?
          AND due_at_ms IS NOT NULL AND due_at_ms <= ?
        ORDER BY due_at_ms ASC
        LIMIT ?
      `)
      .all(params.world, params.channelId, params.scope, params.dueBeforeMs, limit);
    return rows.map(mapLoopRow);
  }

  listUpcomingOpenLoops(params: {
    world: string;
    channelId: string;
    scope: string;
    dueAfterMs: number;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const limit = Math.max(1, Math.min(100, params.limit ?? 10));
    const rows = this.db
      .prepare(`
        SELECT * FROM open_loops
        WHERE status IN ('open', 'followed_up')
          AND world = ? AND channel_id = ? AND scope = ?
          AND (due_at_ms IS NULL OR due_at_ms > ?)
        ORDER BY CASE WHEN due_at_ms IS NULL THEN 1 ELSE 0 END ASC,
                 COALESCE(due_at_ms, created_at_ms) ASC
        LIMIT ?
      `)
      .all(params.world, params.channelId, params.scope, params.dueAfterMs, limit);
    return rows.map(mapLoopRow);
  }

  listOpenLoops(filter?: {
    statuses?: ReadonlyArray<OpenLoopStatus>;
    scope?: string;
    world?: string;
    channelId?: string;
    limit?: number;
  }): OpenLoopRecord[] {
    this.assertOpen();
    const clauses: string[] = [];
    const params: any[] = [];
    if (filter?.statuses && filter.statuses.length > 0) {
      clauses.push(`status IN (${filter.statuses.map(() => "?").join(",")})`);
      params.push(...filter.statuses);
    }
    if (filter?.world) {
      clauses.push(`world = ?`);
      params.push(filter.world);
    }
    if (filter?.channelId) {
      clauses.push(`channel_id = ?`);
      params.push(filter.channelId);
    }
    if (filter?.scope) {
      clauses.push(`scope = ?`);
      params.push(filter.scope);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(200, filter?.limit ?? 50));
    const rows = this.db
      .prepare(
        `SELECT * FROM open_loops ${where} ORDER BY COALESCE(due_at_ms, created_at_ms) ASC LIMIT ?`,
      )
      .all(...params, limit);
    return rows.map(mapLoopRow);
  }

  resolveOpenLoop(id: string, route: RouteKey, nowMs = Date.now()): boolean {
    this.assertOpen();
    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET status = 'resolved', updated_at_ms = ?
        WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
      `)
      .run(nowMs, id, route.world, route.channelId, route.scope);
    return Number(res.changes) > 0;
  }

  /**
   * Owner-initiated resolution or dismissal from Studio ArchiveView.
   * Distinguishes updated / already-same-terminal (idempotent) / conflict-opposite-terminal / not-found.
   */
  setOpenLoopTerminalStatusById(
    id: string,
    status: "resolved" | "expired",
    nowMs = Date.now(),
  ): "updated" | "already_same" | "conflict_terminal" | "not_found" {
    this.assertOpen();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare(`SELECT status FROM open_loops WHERE id = ?`)
        .get(id) as { status?: string } | undefined;
      if (!existing) {
        this.db.exec("COMMIT");
        return "not_found";
      }
      if (existing.status === status) {
        this.db.exec("COMMIT");
        return "already_same";
      }
      if (existing.status !== "open" && existing.status !== "followed_up") {
        this.db.exec("COMMIT");
        return "conflict_terminal";
      }
      this.db
        .prepare(`
          UPDATE open_loops
          SET status = ?, updated_at_ms = ?
          WHERE id = ? AND status IN ('open', 'followed_up')
        `)
        .run(status, nowMs, id);
      this.db.exec("COMMIT");
      return "updated";
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  expireStaleOpenLoops(nowMs = Date.now(), maxOpenAgeMs = 14 * 24 * 3600_000): number {
    this.assertOpen();
    const cutoff = nowMs - maxOpenAgeMs;
    const overdueCutoff = nowMs - 48 * 3600_000;
    const res = this.db
      .prepare(`
        UPDATE open_loops
        SET status = 'expired', updated_at_ms = ?
        WHERE status IN ('open', 'followed_up')
          AND (
            (due_at_ms IS NOT NULL AND due_at_ms < ?)
            OR (due_at_ms IS NULL AND updated_at_ms < ?)
          )
      `)
      .run(nowMs, overdueCutoff, cutoff);
    return Number(res.changes);
  }

  appendJournalEntry(input: {
    kind: DreamJournalKind;
    scope: string;
    mood: string;
    title: string;
    content: string;
    relatedLoopId?: string | null;
    delivered?: boolean;
    nowMs?: number;
  }): DreamJournalEntry {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    const id = `jrnl_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;
    this.db
      .prepare(`
        INSERT INTO dream_journal (
          id, created_at_ms, kind, scope, mood, title, content, related_loop_id, delivered, surfaced_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `)
      .run(
        id,
        nowMs,
        input.kind,
        input.scope,
        input.mood.trim().slice(0, 60) || "calm",
        input.title.trim().slice(0, 120),
        input.content.trim().slice(0, 1200),
        input.relatedLoopId ?? null,
        input.delivered ? 1 : 0,
      );
    const row = this.db.prepare(`SELECT * FROM dream_journal WHERE id = ?`).get(id);
    return mapJournalRow(row);
  }

  /**
   * Atomically records a confirmed proactive delivery ACK, updates its related Open Loop (if any),
   * and appends the corresponding delivered journal entry in ONE SQLite transaction.
   */
  commitProactiveDelivery(input: {
    intentId: string;
    world: string;
    channelId: string;
    scope: string;
    activityId: string;
    loopId?: string | null;
    momentKind?: ProactiveMomentKind | null;
    mood: string;
    title: string;
    messagePreview: string;
    diaryNote: string;
    adapterMessageId?: string | null;
    nowMs?: number;
  }): { delivery: ProactiveDeliveryRecord; journalEntry: DreamJournalEntry } {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    const deliveryId = input.intentId || `pro_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;
    const journalId = `jrnl_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(`
          INSERT INTO proactive_deliveries (
            id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          deliveryId,
          nowMs,
          input.world,
          input.channelId,
          input.scope,
          input.activityId,
          input.loopId ?? null,
          input.momentKind ?? null,
          input.messagePreview.slice(0, 240),
          input.adapterMessageId ?? null,
        );

      if (input.loopId) {
        this.db
          .prepare(`
            UPDATE open_loops
            SET status = 'followed_up',
                follow_up_count = follow_up_count + 1,
                last_followed_up_at_ms = ?,
                updated_at_ms = ?
            WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
          `)
          .run(nowMs, nowMs, input.loopId, input.world, input.channelId, input.scope);
      }

      this.db
        .prepare(`
          INSERT INTO dream_journal (
            id, created_at_ms, kind, scope, mood, title, content, related_loop_id, delivered, surfaced_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)
        `)
        .run(
          journalId,
          nowMs,
          input.loopId ? "open_loop_note" : "activity_diary",
          input.scope,
          input.mood.trim().slice(0, 60) || "calm",
          input.title.trim().slice(0, 120),
          (input.diaryNote || input.messagePreview).trim().slice(0, 1200),
          input.loopId ?? null,
        );

      const jRow = this.db.prepare(`SELECT * FROM dream_journal WHERE id = ?`).get(journalId);
      this.db.exec("COMMIT");

      return {
        delivery: {
          id: deliveryId,
          sentAtMs: nowMs,
          world: input.world,
          channelId: input.channelId,
          scope: input.scope,
          activityId: input.activityId,
          loopId: input.loopId ?? null,
          messagePreview: input.messagePreview.slice(0, 240),
          adapterMessageId: input.adapterMessageId ?? null,
        },
        journalEntry: mapJournalRow(jRow),
      };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  listJournalEntries(filter?: {
    scope?: string;
    unsurfacedOnly?: boolean;
    limit?: number;
  }): DreamJournalEntry[] {
    this.assertOpen();
    const clauses: string[] = [];
    const params: any[] = [];
    if (filter?.scope) {
      clauses.push(`scope = ?`);
      params.push(filter.scope);
    }
    if (filter?.unsurfacedOnly) {
      clauses.push(`surfaced_at_ms IS NULL AND delivered = 0`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(100, filter?.limit ?? 20));
    const rows = this.db
      .prepare(`SELECT * FROM dream_journal ${where} ORDER BY created_at_ms DESC LIMIT ?`)
      .all(...params, limit);
    return rows.map(mapJournalRow);
  }

  markJournalEntriesSurfaced(ids: ReadonlyArray<string>, scope: string, nowMs = Date.now()): void {
    this.assertOpen();
    if (ids.length === 0) return;
    const stmt = this.db.prepare(
      `UPDATE dream_journal SET surfaced_at_ms = ? WHERE id = ? AND scope = ? AND surfaced_at_ms IS NULL`,
    );
    for (const id of ids) {
      stmt.run(nowMs, id, scope);
    }
  }

  /**
   * Monotonically advances the inbound watermark for `(world, channelId, scope)`.
   * Out-of-order timestamps older than the stored watermark do not regress it;
   * only deliveries strictly before `last_inbound_at_ms` are considered answered.
   */
  recordUserInbound(input: RouteKey & { nowMs?: number }): void {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    this.db
      .prepare(`
        INSERT INTO route_inbound_watermarks (world, channel_id, scope, last_inbound_at_ms, inbound_seq)
        VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(world, channel_id, scope) DO UPDATE SET
          last_inbound_at_ms = MAX(route_inbound_watermarks.last_inbound_at_ms, excluded.last_inbound_at_ms),
          inbound_seq = route_inbound_watermarks.inbound_seq + 1
      `)
      .run(input.world, input.channelId, input.scope, nowMs);
  }

  getDeliveryStats(
    dayStartMs: number,
    dayEndMs: number,
    targetRoute?: RouteKey,
  ): ActivityDeliveryStats {
    this.assertOpen();
    return queryDeliveryStatsOnDb(this.db, dayStartMs, dayEndMs, targetRoute);
  }

  listRecentProactiveDeliveries(
    limit = 6,
    route?: RouteKey,
  ): ProactiveDeliveryRecord[] {
    this.assertOpen();
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows = route
      ? (this.db
          .prepare(
            `SELECT id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
             FROM proactive_deliveries
             WHERE world = ? AND channel_id = ? AND scope = ?
             ORDER BY sent_at_ms DESC
             LIMIT ?`,
          )
          .all(route.world, route.channelId, route.scope, safeLimit) as Array<Record<string, any>>)
      : (this.db
          .prepare(
            `SELECT id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
             FROM proactive_deliveries
             ORDER BY sent_at_ms DESC
             LIMIT ?`,
          )
          .all(safeLimit) as Array<Record<string, any>>);
    return rows.map((r) => ({
      id: String(r.id),
      sentAtMs: Number(r.sent_at_ms),
      world: String(r.world),
      channelId: String(r.channel_id),
      scope: String(r.scope),
      activityId: String(r.activity_id),
      loopId: r.loop_id ? String(r.loop_id) : null,
      momentKind: r.moment_kind ? (String(r.moment_kind) as ProactiveMomentKind) : null,
      messagePreview: String(r.message_preview || ""),
      adapterMessageId: r.adapter_message_id ? String(r.adapter_message_id) : null,
    }));
  }

  private normalizeSeenUrlKey(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    if (Buffer.byteLength(trimmed, "utf8") <= 512) return trimmed;
    return `sha256:${crypto.createHash("sha256").update(trimmed, "utf8").digest("hex")}`;
  }

  /**
   * Filters a candidate URL list down to URLs not yet seen within the 14-day retention window.
   */
  filterUnseenSocialUrls(urls: ReadonlyArray<string>, nowMs = Date.now()): string[] {
    this.assertOpen();
    const cutoffMs = nowMs - 14 * 86_400_000;
    const stmt = this.db.prepare(
      `SELECT 1 FROM seen_social_items WHERE item_url = ? AND seen_at_ms >= ?`,
    );
    const out: string[] = [];
    const seenInBatch = new Set<string>();
    for (const raw of urls.slice(0, 100)) {
      const trimmed = raw.trim();
      const key = this.normalizeSeenUrlKey(trimmed);
      if (!key || seenInBatch.has(key)) continue;
      seenInBatch.add(key);
      if (!stmt.get(key, cutoffMs)) {
        out.push(trimmed);
      }
    }
    return out;
  }

  /**
   * Marks browsed social URLs as seen, prunes records older than 14 days,
   * and enforces a hard row cap (`maxRows`, default 5000) inside one atomic transaction.
   */
  markSocialItemsSeen(
    urls: ReadonlyArray<string>,
    nowMs = Date.now(),
    maxRows = 5000,
  ): void {
    this.assertOpen();
    const safeMaxRows = Math.max(1, Math.min(50_000, Math.floor(maxRows)));
    const cutoffMs = nowMs - 14 * 86_400_000;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const upsert = this.db.prepare(
        `INSERT INTO seen_social_items (item_url, seen_at_ms)
         VALUES (?, ?)
         ON CONFLICT(item_url) DO UPDATE SET seen_at_ms = excluded.seen_at_ms`,
      );
      for (const raw of urls.slice(0, 50)) {
        const key = this.normalizeSeenUrlKey(raw);
        if (key) upsert.run(key, nowMs);
      }
      this.db.prepare(`DELETE FROM seen_social_items WHERE seen_at_ms < ?`).run(cutoffMs);
      const countRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM seen_social_items`)
        .get() as { cnt?: number };
      const totalRows = Number(countRow?.cnt ?? 0);
      if (totalRows > safeMaxRows) {
        const excess = totalRows - safeMaxRows;
        this.db
          .prepare(
            `DELETE FROM seen_social_items
             WHERE item_url IN (
               SELECT item_url FROM seen_social_items
               ORDER BY seen_at_ms ASC, item_url ASC
               LIMIT ?
             )`,
          )
          .run(excess);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  /**
   * Persists a structured audit log of every activity scheduler tick (intent, style/policy decision,
   * and delivery outcome) capped to the latest `maxRows` entries so silent failures are never hidden.
   */
  appendActivityTick(
    input: {
      evaluatedAtMs: number;
      activityId: string;
      intentKind: string;
      intentReason?: string;
      policyAction: string;
      policyReason: string;
      deliveryStatus?: string | null;
      deliveryReason?: string | null;
      title?: string;
      messagePreview?: string;
    },
    maxRows = 200,
  ): void {
    this.assertOpen();
    const id = `tick_${input.evaluatedAtMs}_${crypto.randomBytes(3).toString("hex")}`;
    const safeMax = Math.max(10, Math.min(2000, Math.floor(maxRows)));
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO activity_ticks (
            id, evaluated_at_ms, activity_id, intent_kind, intent_reason,
            policy_action, policy_reason, delivery_status, delivery_reason,
            title, message_preview
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          Math.floor(input.evaluatedAtMs),
          input.activityId || "unknown",
          input.intentKind || "noop",
          (input.intentReason || "").slice(0, 200),
          input.policyAction || "noop",
          (input.policyReason || "").slice(0, 200),
          input.deliveryStatus ?? null,
          input.deliveryReason ? input.deliveryReason.slice(0, 300) : null,
          (input.title || "").slice(0, 80),
          (input.messagePreview || "").slice(0, 160),
        );
      this.db
        .prepare(
          `DELETE FROM activity_ticks
           WHERE id NOT IN (
             SELECT id FROM activity_ticks
             ORDER BY evaluated_at_ms DESC, id DESC
             LIMIT ?
           )`,
        )
        .run(safeMax);
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  listRecentActivityTicks(limit = 15): Array<{
    id: string;
    evaluatedAtMs: number;
    at: string;
    activityId: string;
    intentKind: string;
    intentReason: string;
    policyAction: string;
    policyReason: string;
    deliveryStatus: string | null;
    deliveryReason: string | null;
    title: string;
    messagePreview: string;
  }> {
    this.assertOpen();
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, evaluated_at_ms, activity_id, intent_kind, intent_reason,
                policy_action, policy_reason, delivery_status, delivery_reason,
                title, message_preview
         FROM activity_ticks
         ORDER BY evaluated_at_ms DESC, id DESC
         LIMIT ?`,
      )
      .all(safeLimit) as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: String(r.id),
      evaluatedAtMs: Number(r.evaluated_at_ms),
      at: new Date(Number(r.evaluated_at_ms)).toISOString(),
      activityId: String(r.activity_id),
      intentKind: String(r.intent_kind),
      intentReason: String(r.intent_reason || ""),
      policyAction: String(r.policy_action || ""),
      policyReason: String(r.policy_reason || ""),
      deliveryStatus: r.delivery_status ? String(r.delivery_status) : null,
      deliveryReason: r.delivery_reason ? String(r.delivery_reason) : null,
      title: String(r.title || ""),
      messagePreview: String(r.message_preview || ""),
    }));
  }

  /**
   * Returns lightweight historical timestamps for startup wake pacing (first-run warmup vs restart catch-up).
   */
  getStartupPacingHints(target?: RouteKey): {
    totalProactiveDeliveries: number;
    lastTickAtMs: number | null;
    lastDeliveryAtMs: number | null;
    lastInboundAtMs: number | null;
  } {
    this.assertOpen();
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt, MAX(sent_at_ms) AS last_sent FROM proactive_deliveries`)
      .get() as { cnt?: number; last_sent?: number | null };
    const tickRow = this.db
      .prepare(`SELECT MAX(evaluated_at_ms) AS last_tick FROM activity_ticks`)
      .get() as { last_tick?: number | null };
    const inboundRow = target
      ? (this.db
          .prepare(
            `SELECT last_inbound_at_ms AS last_in FROM route_inbound_watermarks
             WHERE world = ? AND channel_id = ? AND scope = ?`,
          )
          .get(target.world, target.channelId, target.scope) as { last_in?: number | null } | undefined)
      : (this.db
          .prepare(`SELECT MAX(last_inbound_at_ms) AS last_in FROM route_inbound_watermarks`)
          .get() as { last_in?: number | null } | undefined);

    return {
      totalProactiveDeliveries: Number(totalRow?.cnt ?? 0),
      lastDeliveryAtMs: typeof totalRow?.last_sent === "number" ? totalRow.last_sent : null,
      lastTickAtMs: typeof tickRow?.last_tick === "number" ? tickRow.last_tick : null,
      lastInboundAtMs: typeof inboundRow?.last_in === "number" ? inboundRow.last_in : null,
    };
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}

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
  deliveryStats: ActivityDeliveryStats;
} {
  if (dbPath !== ":memory:" && !fs.existsSync(dbPath)) {
    return {
      exists: false,
      openLoopsCount: 0,
      journalCount: 0,
      openLoops: [],
      recentJournal: [],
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
    const deliveryStats = queryDeliveryStatsOnDb(db, dayStartMs, dayEndMs, targetRoute);
    db.exec("COMMIT");
    return {
      exists: true,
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
 * Losslessly restores validated `open_loops` (preserving exact `id`, `status`, `followUpCount`,
 * `createdAtMs`, `updatedAtMs`, `dueAtMs`, `lastFollowedUpAtMs`, `sourceRef`) and `dream_journal`
 * entries into a freshly created `activities.sqlite` store inside a single transaction.
 */
export function restoreFullActivityBackup(
  dbPath: string,
  data: {
    openLoops?: ReadonlyArray<Partial<OpenLoopRecord>>;
    dreamJournal?: ReadonlyArray<Partial<DreamJournalEntry>>;
  },
): { restoredOpenLoops: number; restoredDreamJournal: number } {
  const store = new EmaActivityStore(dbPath);
  let restoredOpenLoops = 0;
  let restoredDreamJournal = 0;
  try {
    const db = (store as unknown as { db: DatabaseSync }).db;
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
        const id = typeof l.id === "string" && l.id.trim() ? l.id.trim() : `loop_${crypto.randomBytes(6).toString("hex")}`;
        const title = typeof l.title === "string" ? l.title.trim() : "";
        const summary = typeof l.summary === "string" ? l.summary.trim() : "";
        const scope = typeof l.scope === "string" ? l.scope.trim() : "";
        const world = typeof l.world === "string" ? l.world.trim() : "";
        const channelId = typeof l.channelId === "string" ? l.channelId.trim() : "";
        if (!title || !summary || !scope || !world || !channelId) continue;
        const status = typeof l.status === "string" && validLoopStatuses.has(l.status) ? l.status : "open";
        const dueAtMs = typeof l.dueAtMs === "number" && Number.isFinite(l.dueAtMs) ? Math.floor(l.dueAtMs) : null;
        const followUpCount =
          typeof l.followUpCount === "number" && Number.isInteger(l.followUpCount) && l.followUpCount >= 0
            ? l.followUpCount
            : 0;
        const lastFollowedUpAtMs =
          typeof l.lastFollowedUpAtMs === "number" && Number.isFinite(l.lastFollowedUpAtMs)
            ? Math.floor(l.lastFollowedUpAtMs)
            : null;
        const sourceRef =
          typeof l.sourceRef === "string" && l.sourceRef.trim() ? l.sourceRef.trim() : "restored://backup";
        const createdAtMs =
          typeof l.createdAtMs === "number" && Number.isFinite(l.createdAtMs) ? Math.floor(l.createdAtMs) : nowMs;
        const updatedAtMs =
          typeof l.updatedAtMs === "number" && Number.isFinite(l.updatedAtMs) ? Math.floor(l.updatedAtMs) : createdAtMs;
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
        const id = typeof j.id === "string" && j.id.trim() ? j.id.trim() : `jrnl_${crypto.randomBytes(6).toString("hex")}`;
        const createdAtMs =
          typeof j.createdAtMs === "number" && Number.isFinite(j.createdAtMs) ? Math.floor(j.createdAtMs) : nowMs;
        const kind = typeof j.kind === "string" && validJournalKinds.has(j.kind) ? j.kind : "activity_diary";
        const scope = typeof j.scope === "string" && j.scope.trim() ? j.scope.trim() : "default";
        const mood = typeof j.mood === "string" && j.mood.trim() ? j.mood.trim() : "calm";
        const title = typeof j.title === "string" ? j.title.trim() : "";
        const content = typeof j.content === "string" ? j.content.trim() : "";
        if (!title || !content) continue;
        const relatedLoopId =
          typeof j.relatedLoopId === "string" && j.relatedLoopId.trim() ? j.relatedLoopId.trim() : null;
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
    store.dispose();
  }
}
