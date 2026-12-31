import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { localClock } from "../local-clock.js";
import type { RouteKey } from "./store-schema.js";
import type {
  SelfScheduleKind,
  SelfScheduleRecord,
  SelfScheduleStatus,
} from "./types.js";

export type ScheduleFilter = Partial<RouteKey> & {
  statuses?: SelfScheduleStatus[];
  limit?: number;
};

/** Legacy schedules are history. Reading never creates a store or wakes the actor. */
export function readSelfSchedules(dbPath: string, filter?: ScheduleFilter): SelfScheduleRecord[] {
  if (!existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return listSelfSchedulesOnDb(db, filter);
  } finally {
    db.close();
  }
}

function hasSchedules(db: DatabaseSync) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='self_schedules'").get();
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

export function listSelfSchedulesOnDb(db: DatabaseSync, filter?: ScheduleFilter): SelfScheduleRecord[] {
  if (!hasSchedules(db)) return [];
  const where: string[] = [];
  const params: Array<string | number> = [];
  for (const [field, value] of [
    ["world", filter?.world],
    ["channel_id", filter?.channelId],
    ["scope", filter?.scope],
  ]) {
    if (value) {
      where.push(`${field} = ?`);
      params.push(value);
    }
  }
  if (filter?.statuses && filter.statuses.length > 0) {
    where.push(`status IN (${filter.statuses.map(() => "?").join(", ")})`);
    params.push(...filter.statuses);
  }
  const limit = Math.max(1, Math.min(100, filter?.limit ?? 20));
  const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT * FROM self_schedules ${clause}
       ORDER BY fire_at_ms ASC, created_at_ms ASC
       LIMIT ?`,
    )
    .all(...params, limit);
  return rows.map(mapSelfScheduleRow);
}

export function cancelSelfScheduleOnDb(
  db: DatabaseSync,
  id: string,
  nowMs = Date.now(),
): boolean {
  if (!hasSchedules(db)) return false;
  const res = db
    .prepare(
      `UPDATE self_schedules
       SET status = 'cancelled', updated_at_ms = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(nowMs, id.trim());
  return Number(res.changes ?? 0) > 0;
}

export function formatSelfScheduleLocalTime(epochMs: number, timeZone?: string): string {
  return localClock(timeZone).read(epochMs).localTimeText;
}
