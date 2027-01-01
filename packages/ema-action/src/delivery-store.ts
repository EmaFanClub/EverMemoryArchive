import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { warnNonFatal, type RouteKey } from "@prism-shadow/ema-core/config.js";
import { evaluateQuietPolicy, type QuietPolicyConfig, type QuietPolicyDecision } from "./quiet-policy.js";

export interface ActivityDeliveryStats {
  /** Persona-wide proactive deliveries in `[dayStartMs, dayEndMs)`. */
  personaSentTodayCount: number;
  /** Most recent proactive delivery timestamp on `targetRoute` (or null). */
  targetLastSentAtMs: number | null;
  /** Consecutive deliveries on `targetRoute` strictly after `targetRoute`'s last qualified inbound. */
  targetUnansweredStreak: number;
  /** Last qualified user inbound timestamp on `targetRoute` (strictly per-route). */
  targetLastInboundAtMs: number | null;
  /** Most recently active route across the persona. */
  lastActiveRoute: RouteKey | null;
}

export const activityFile = (directory: string) => path.join(directory, "activities.sqlite");

export function openActivitiesDb(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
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
        PRIMARY KEY (world, channel_id, scope)
      );
    `);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

function hasSchedules(db: DatabaseSync) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='self_schedules'").get();
}

// Only the cancellation and read paths need the archived schedule table.
// Reading a persona must never install a scheduler or create its database.
type SelfScheduleKind = "thought" | "commitment" | "self_activity";

type SelfScheduleStatus =
  | "failed"
  | "pending"
  | "fired"
  | "cancelled"
  | "superseded_by_inbound"
  | "expired";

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

export function readSelfSchedules(dbPath: string, filter: Partial<RouteKey> & { pending?: boolean } = {}) {
  const file = fs.lstatSync(dbPath, { throwIfNoEntry: false });
  if (!file) return [];
  if (!file.isFile()) throw new Error("Expected a regular activity file");
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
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
  } finally {
    db.close();
  }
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
           w.last_inbound_at_ms AS lastInbound,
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
    lastActiveRoute: row.world === null ? null : {
      world: String(row.world), channelId: String(row.channelId), scope: String(row.scope),
    },
  };
}

export function deliveryRoute(world: string, channelId: string, pin?: RouteKey): RouteKey {
  const scope = pin && pin.world === world && pin.channelId === channelId ? pin.scope : channelId;
  return { world, channelId, scope };
}

/** Check a real outbound request, never choose an audience or schedule a send. */
export function evaluateProactiveOutbound(
  store: EmaActivityStore,
  route: RouteKey,
  { policy, pinnedRoute: pin }: { policy?: Partial<QuietPolicyConfig>; pinnedRoute?: RouteKey },
  { nowMs, minuteOfDay, dayStartMs, dayEndMs }: {
    nowMs: number; minuteOfDay: number; dayStartMs: number; dayEndMs: number;
  },
): QuietPolicyDecision {
  if (pin && (pin.world !== route.world || pin.channelId !== route.channelId || pin.scope !== route.scope)) {
    return { allow: false, reason: "route_mismatch" };
  }
  const stats = store.getDeliveryStats(dayStartMs, dayEndMs, route);
  return evaluateQuietPolicy({
    minuteOfDay,
    nowMs,
    policy,
    sentTodayCount: stats.personaSentTodayCount,
    lastSentAtMs: stats.targetLastSentAtMs,
    consecutiveUnansweredCount: stats.targetUnansweredStreak,
    lastUserInboundAtMs: stats.targetLastInboundAtMs,
  });
}

/** One activities.sqlite per persona: receipt facts and user changes to archived entries. */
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

  private transaction<T>(write: () => T): T {
    this.assertOpen();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // SQLite may already have rolled back the transaction.
      }
      throw err;
    }
  }

  /** A missing archive is not an invitation to create an empty activity database. */
  static closeLoop(directory: string, id: string, action: "resolve" | "dismiss") {
    const file = activityFile(directory);
    if (!fs.existsSync(file)) return "not_found";
    const store = new EmaActivityStore(file), status = action === "resolve" ? "resolved" : "expired";
    try {
      return store.transaction(() => {
        const updated = store.db.prepare(`
          UPDATE open_loops SET status = ?, updated_at_ms = ?
          WHERE id = ? AND status IN ('open', 'followed_up')
        `).run(status, Date.now(), id);
        if (updated.changes) return "updated";
        const row = store.db.prepare("SELECT status FROM open_loops WHERE id = ?").get(id);
        return !row ? "not_found" : row.status === status ? "already_same" : "conflict_terminal";
      });
    } finally {
      try { store.dispose(); } catch (e) { warnNonFatal("close-loop", e); }
    }
  }

  /** One accepted World receipt, independent of the time its callback arrived. */
  commitProactiveDelivery(input: RouteKey & {
    messagePreview: string;
    adapterMessageId: string;
    nowMs?: number;
  }): void {
    this.assertOpen();
    const { world, channelId, scope, adapterMessageId, nowMs = Date.now() } = input;
    const id = crypto.createHash("sha256")
      .update(JSON.stringify([world, channelId, scope, adapterMessageId])).digest("hex");
    this.db.prepare(`
      INSERT INTO proactive_deliveries
        (id, sent_at_ms, world, channel_id, scope, activity_id, message_preview, adapter_message_id)
      VALUES (?, ?, ?, ?, ?, 'outbound-proactive', ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).run(id, nowMs, world, channelId, scope, input.messagePreview.slice(0, 240), adapterMessageId);
  }

  /**
   * Monotonically advances the inbound watermark for `(world, channelId, scope)`.
   * Out-of-order timestamps older than the stored watermark do not regress it;
   * only deliveries strictly after `last_inbound_at_ms` count as unanswered.
   */
  recordUserInbound(input: RouteKey & { nowMs?: number }): void {
    this.assertOpen();
    const nowMs = input.nowMs ?? Date.now();
    this.db
      .prepare(`
        INSERT INTO route_inbound_watermarks (world, channel_id, scope, last_inbound_at_ms)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(world, channel_id, scope) DO UPDATE SET
          last_inbound_at_ms = MAX(last_inbound_at_ms, excluded.last_inbound_at_ms)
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

  cancelSelfSchedule(id: string, nowMs = Date.now()): boolean {
    this.assertOpen();
    if (!hasSchedules(this.db)) return false;
    const res = this.db
      .prepare(
        `UPDATE self_schedules
         SET status = 'cancelled', updated_at_ms = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(nowMs, id.trim());
    return Number(res.changes ?? 0) > 0;
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
