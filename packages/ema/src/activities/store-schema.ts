/**
 * @prism-shadow/ema - Activities SQLite Schema, Row Mappers & Delivery Stats Queries
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  DreamJournalEntry,
  DreamJournalKind,
  OpenLoopRecord,
  OpenLoopStatus,
} from "./types.js";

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

export function openActivitiesDb(dbPath: string): DatabaseSync {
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

      CREATE TABLE IF NOT EXISTS self_schedules (
        id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        world TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        kind TEXT NOT NULL,
        fire_at_ms INTEGER NOT NULL,
        note TEXT NOT NULL,
        cancel_on_user_reply INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        fired_at_ms INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_self_schedules_route_fire
        ON self_schedules(status, world, channel_id, scope, fire_at_ms);
    `);
    const scheduleCols = db.prepare("PRAGMA table_info(self_schedules)").all() as Array<{ name: string }>;
    if (!scheduleCols.some((c) => c.name === "review_count")) {
      db.exec("ALTER TABLE self_schedules ADD COLUMN review_count INTEGER NOT NULL DEFAULT 0");
    }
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

export function mapLoopRow(row: any): OpenLoopRecord {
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

export function mapJournalRow(row: any): DreamJournalEntry {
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

export function queryDeliveryStatsOnDb(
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
