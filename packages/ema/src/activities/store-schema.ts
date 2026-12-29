import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  DreamJournalEntry,
  DreamJournalKind,
  OpenLoopRecord,
  OpenLoopStatus,
  RouteKey,
} from "./types.js";

export type { RouteKey } from "./types.js";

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
    // Only these two historical tables predate their final column.
    for (const [table, column, definition] of [
      ["self_schedules", "review_count", "INTEGER NOT NULL DEFAULT 0"],
      ["proactive_deliveries", "moment_kind", "TEXT"],
    ]) {
      if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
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
  // One SQLite snapshot: the day is persona-wide; the watermark, last ACK
  // and unanswered count must all refer to the same exact route.
  const route = explicitRoute ? [explicitRoute.world, explicitRoute.channelId, explicitRoute.scope] : [];
  const onTarget = "(world, channel_id, scope) = (t.world, t.channel_id, t.scope)";
  const row = db.prepare(`
    WITH latest AS (
      SELECT world, channel_id, scope FROM route_inbound_watermarks
      ORDER BY last_inbound_at_ms DESC LIMIT 1
    ), target(world, channel_id, scope) AS (
      ${explicitRoute ? "VALUES (?, ?, ?)" : "SELECT * FROM latest"}
    )
    SELECT l.world, l.channel_id AS channelId, l.scope,
           (SELECT COUNT(*) FROM proactive_deliveries WHERE sent_at_ms >= ? AND sent_at_ms < ?) AS sentToday,
           w.last_inbound_at_ms AS lastInbound, COALESCE(w.inbound_seq, 0) AS seq,
           (SELECT MAX(sent_at_ms) FROM proactive_deliveries WHERE ${onTarget}) AS lastSent,
           (SELECT COUNT(*) FROM proactive_deliveries WHERE ${onTarget}
             AND sent_at_ms > COALESCE(w.last_inbound_at_ms, ?)) AS unanswered
    FROM (SELECT 1) LEFT JOIN target t ON TRUE
    LEFT JOIN route_inbound_watermarks w USING (world, channel_id, scope)
    LEFT JOIN latest l ON TRUE
  `).get(...route, dayStartMs, dayEndMs, -Infinity)!;

  return {
    personaSentTodayCount: Number(row.sentToday),
    targetLastSentAtMs: typeof row.lastSent === "number" ? row.lastSent : null,
    targetUnansweredStreak: Number(row.unanswered),
    targetLastInboundAtMs: typeof row.lastInbound === "number" ? row.lastInbound : null,
    targetInboundSeq: Number(row.seq),
    lastActiveRoute: row.world === null ? null : {
      world: String(row.world), channelId: String(row.channelId), scope: String(row.scope),
    },
  };
}
