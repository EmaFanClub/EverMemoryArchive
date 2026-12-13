/**
 * @prism-shadow/ema - Companion Self-Schedule Primitive & SQLite Operations
 *
 * Moves proactive agency from external cron/moment roulette into the companion's own
 * explicit intent (`ema schedule set|ls|cancel`), backed by `activities.sqlite`.
 */

import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "./quiet-policy.js";
import type { RouteKey } from "./store-schema.js";
import type {
  SelfScheduleKind,
  SelfScheduleRecord,
  SelfScheduleStatus,
} from "./types.js";

export const MAX_PENDING_SELF_SCHEDULES_PER_ROUTE = 5;
export const SELF_SCHEDULE_MIN_DELAY_MS = 60_000; // 1 minute
export const SELF_SCHEDULE_MAX_HORIZON_MS = 30 * 24 * 3600_000; // 30 days
export const SELF_SCHEDULE_STALE_EXPIRY_MS = 24 * 3600_000; // 24 hours past fireAtMs
export const SELF_SCHEDULE_MAX_NOTE_CHARS = 240;

const RELATIVE_TOKEN_RE = /(\d+(?:\.\d+)?)\s*(d|h|m|s)/gi;
const LOCAL_DATETIME_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const LOCAL_TIME_ONLY_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

export function normalizeSelfScheduleKind(raw?: string | null): SelfScheduleKind {
  const s = String(raw || "thought").trim().toLowerCase();
  if (s === "thought" || s === "commitment" || s === "self_activity") {
    return s;
  }
  throw new Error(
    `Invalid self-schedule kind "${String(raw)}". Expected one of: thought, commitment, self_activity.`,
  );
}

export function defaultCancelOnUserReply(kind: SelfScheduleKind): boolean {
  return kind === "thought";
}

function formatZonedParts(
  epochMs: number,
  timeZone?: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    ...(timeZone ? { timeZone } : {}),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(new Date(epochMs));
  const pick = (t: string) => Number.parseInt(parts.find((p) => p.type === t)?.value || "0", 10);
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: pick("hour") % 24,
    minute: pick("minute"),
    second: pick("second"),
  };
}

function resolveLocalWallClockToUtcMs(
  wall: { year: number; month: number; day: number; hour: number; minute: number; second: number },
  timeZone?: string,
): number {
  const targetAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
    0,
  );
  let guess = targetAsUtc;
  for (let i = 0; i < 4; i++) {
    const obs = formatZonedParts(guess, timeZone);
    const obsAsUtc = Date.UTC(
      obs.year,
      obs.month - 1,
      obs.day,
      obs.hour,
      obs.minute,
      obs.second,
      0,
    );
    const diff = obsAsUtc - targetAsUtc;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

/**
 * Parses a companion-friendly duration (`--in 2h`, `30m`, `1h30m`, `1d`) into milliseconds.
 */
export function parseRelativeDelayMs(inSpec: string): number {
  const trimmed = inSpec.trim();
  if (!trimmed) {
    throw new Error("Relative duration (--in) must not be empty.");
  }
  if (/^\d+$/.test(trimmed)) {
    const mins = Number.parseInt(trimmed, 10);
    return mins * 60_000;
  }
  let totalMs = 0;
  let matchedChars = 0;
  for (const match of trimmed.matchAll(RELATIVE_TOKEN_RE)) {
    const amount = Number.parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if (!Number.isFinite(amount) || amount < 0) continue;
    matchedChars += match[0].length;
    if (unit === "d") totalMs += amount * 24 * 3600_000;
    else if (unit === "h") totalMs += amount * 3600_000;
    else if (unit === "m") totalMs += amount * 60_000;
    else if (unit === "s") totalMs += amount * 1000;
  }
  const stripped = trimmed.replace(/\s+/g, "");
  if (matchedChars === 0 || stripped.replace(RELATIVE_TOKEN_RE, "").length > 0) {
    throw new Error(
      `Invalid relative duration "${inSpec}". Examples: 30m, 2h, 1h30m, 1d.`,
    );
  }
  return Math.round(totalMs);
}

/**
 * Parses `--in`, `--at`, or explicit `fireAtMs` into a validated future UTC epoch ms.
 * Supports:
 * - `--in`: `30m`, `2h`, `1h30m`, `1d`
 * - `--at`: ISO-8601 (`2026-12-12T09:00:00+08:00`), local wall-clock (`2026-12-12 09:00`),
 *   or time-of-day (`16:30`, resolving to today if still ahead or tomorrow otherwise).
 */
export function parseSelfScheduleTimeSpec(input: {
  inSpec?: string;
  atSpec?: string;
  fireAtMs?: number;
  nowMs?: number;
  timeZone?: string;
}): number {
  const nowMs = input.nowMs ?? Date.now();
  let targetMs: number | null = null;

  if (typeof input.fireAtMs === "number" && Number.isFinite(input.fireAtMs)) {
    targetMs = Math.round(input.fireAtMs);
  } else if (typeof input.inSpec === "string" && input.inSpec.trim().length > 0) {
    const delayMs = parseRelativeDelayMs(input.inSpec);
    targetMs = nowMs + delayMs;
  } else if (typeof input.atSpec === "string" && input.atSpec.trim().length > 0) {
    const raw = input.atSpec.trim();
    const timeOnly = raw.match(LOCAL_TIME_ONLY_RE);
    if (timeOnly) {
      const hour = Number.parseInt(timeOnly[1], 10);
      const minute = Number.parseInt(timeOnly[2], 10);
      const second = timeOnly[3] ? Number.parseInt(timeOnly[3], 10) : 0;
      if (hour > 23 || minute > 59 || second > 59) {
        throw new Error(`Invalid time-of-day "${raw}".`);
      }
      const nowLocal = formatZonedParts(nowMs, input.timeZone);
      let candidate = resolveLocalWallClockToUtcMs(
        { year: nowLocal.year, month: nowLocal.month, day: nowLocal.day, hour, minute, second },
        input.timeZone,
      );
      if (candidate <= nowMs + 15_000) {
        const nextDay = new Date(Date.UTC(nowLocal.year, nowLocal.month - 1, nowLocal.day + 1));
        candidate = resolveLocalWallClockToUtcMs(
          {
            year: nextDay.getUTCFullYear(),
            month: nextDay.getUTCMonth() + 1,
            day: nextDay.getUTCDate(),
            hour,
            minute,
            second,
          },
          input.timeZone,
        );
      }
      targetMs = candidate;
    } else if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) {
      const parsed = Date.parse(raw);
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid ISO timestamp "${raw}".`);
      }
      targetMs = parsed;
    } else {
      const localDt = raw.match(LOCAL_DATETIME_RE);
      if (!localDt) {
        throw new Error(
          `Invalid --at timestamp "${raw}". Use "HH:mm", "YYYY-MM-DD HH:mm", or ISO-8601.`,
        );
      }
      const year = Number.parseInt(localDt[1], 10);
      const month = Number.parseInt(localDt[2], 10);
      const day = Number.parseInt(localDt[3], 10);
      const hour = localDt[4] ? Number.parseInt(localDt[4], 10) : 9;
      const minute = localDt[5] ? Number.parseInt(localDt[5], 10) : 0;
      const second = localDt[6] ? Number.parseInt(localDt[6], 10) : 0;
      if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
        throw new Error(`Out-of-range --at timestamp "${raw}".`);
      }
      targetMs = resolveLocalWallClockToUtcMs(
        { year, month, day, hour, minute, second },
        input.timeZone,
      );
    }
  } else {
    throw new Error("Provide either --in <duration> (e.g. 2h) or --at <time> (e.g. 16:30).");
  }

  if (targetMs === null || !Number.isFinite(targetMs)) {
    throw new Error("Unable to resolve schedule fire time.");
  }
  const deltaMs = targetMs - nowMs;
  if (deltaMs < SELF_SCHEDULE_MIN_DELAY_MS) {
    throw new Error(
      `Self-schedule must be at least 1 minute in the future (got ${Math.round(deltaMs / 1000)}s). Use \`ema world defer\` for short turn-taking waits.`,
    );
  }
  if (deltaMs > SELF_SCHEDULE_MAX_HORIZON_MS) {
    throw new Error("Self-schedule cannot be more than 30 days in the future.");
  }
  return targetMs;
}

export function mapSelfScheduleRow(row: any): SelfScheduleRecord {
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

export function createSelfScheduleOnDb(
  db: DatabaseSync,
  input: {
    id?: string;
    personaId: string;
    world: string;
    channelId: string;
    scope: string;
    kind?: SelfScheduleKind;
    fireAtMs: number;
    note: string;
    cancelOnUserReply?: boolean;
    nowMs?: number;
    maxPendingPerRoute?: number;
  },
): SelfScheduleRecord {
  const nowMs = input.nowMs ?? Date.now();
  const kind = normalizeSelfScheduleKind(input.kind);
  const note = String(input.note || "").trim().slice(0, SELF_SCHEDULE_MAX_NOTE_CHARS);
  if (!note) {
    throw new Error("Self-schedule note must not be empty.");
  }
  if (!Number.isFinite(input.fireAtMs)) {
    throw new Error("Self-schedule fireAtMs must be finite.");
  }
  const world = input.world.trim();
  const channelId = input.channelId.trim();
  const scope = input.scope.trim();
  if (!world || !channelId || !scope) {
    throw new Error("Self-schedule requires non-empty world, channelId, and scope.");
  }

  const cancelOnUserReply =
    typeof input.cancelOnUserReply === "boolean"
      ? input.cancelOnUserReply
      : defaultCancelOnUserReply(kind);

  const maxPending = Math.max(1, input.maxPendingPerRoute ?? MAX_PENDING_SELF_SCHEDULES_PER_ROUTE);
  const pendingRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM self_schedules
       WHERE status = 'pending' AND world = ? AND channel_id = ? AND scope = ?`,
    )
    .get(world, channelId, scope) as { cnt: number };
  if (Number(pendingRow?.cnt ?? 0) >= maxPending) {
    throw new Error(
      `Pending self-schedule limit reached (${maxPending}) for this channel. Cancel or wait for an existing one first.`,
    );
  }

  const id = input.id?.trim() || `sch_${crypto.randomBytes(6).toString("hex")}`;
  db.prepare(`
    INSERT INTO self_schedules (
      id, persona_id, world, channel_id, scope, kind, fire_at_ms, note,
      cancel_on_user_reply, status, created_at_ms, updated_at_ms, fired_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)
  `).run(
    id,
    input.personaId.trim() || "default",
    world,
    channelId,
    scope,
    kind,
    Math.round(input.fireAtMs),
    note,
    cancelOnUserReply ? 1 : 0,
    nowMs,
    nowMs,
  );

  const row = db.prepare(`SELECT * FROM self_schedules WHERE id = ?`).get(id);
  return mapSelfScheduleRow(row);
}

export function getSelfScheduleByIdOnDb(
  db: DatabaseSync,
  id: string,
): SelfScheduleRecord | null {
  const row = db.prepare(`SELECT * FROM self_schedules WHERE id = ?`).get(id.trim());
  return row ? mapSelfScheduleRow(row) : null;
}

export function listSelfSchedulesOnDb(
  db: DatabaseSync,
  filter?: {
    world?: string;
    channelId?: string;
    scope?: string;
    statuses?: SelfScheduleStatus[];
    limit?: number;
  },
): SelfScheduleRecord[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filter?.world) {
    where.push("world = ?");
    params.push(filter.world);
  }
  if (filter?.channelId) {
    where.push("channel_id = ?");
    params.push(filter.channelId);
  }
  if (filter?.scope) {
    where.push("scope = ?");
    params.push(filter.scope);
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

export function getNextPendingSelfScheduleOnDb(
  db: DatabaseSync,
  route?: RouteKey,
): SelfScheduleRecord | null {
  const row = route
    ? db
        .prepare(
          `SELECT * FROM self_schedules
           WHERE status = 'pending' AND world = ? AND channel_id = ? AND scope = ?
           ORDER BY fire_at_ms ASC, created_at_ms ASC
           LIMIT 1`,
        )
        .get(route.world, route.channelId, route.scope)
    : db
        .prepare(
          `SELECT * FROM self_schedules
           WHERE status = 'pending'
           ORDER BY fire_at_ms ASC, created_at_ms ASC
           LIMIT 1`,
        )
        .get();
  return row ? mapSelfScheduleRow(row) : null;
}

export function listDueSelfSchedulesOnDb(
  db: DatabaseSync,
  route: RouteKey,
  dueBeforeMs: number,
  limit = 5,
): SelfScheduleRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM self_schedules
       WHERE status = 'pending'
         AND world = ? AND channel_id = ? AND scope = ?
         AND fire_at_ms <= ?
       ORDER BY
         CASE WHEN kind = 'commitment' THEN 0 ELSE 1 END ASC,
         fire_at_ms ASC
       LIMIT ?`,
    )
    .all(route.world, route.channelId, route.scope, dueBeforeMs, Math.max(1, Math.min(20, limit)));
  return rows.map(mapSelfScheduleRow);
}

export function cancelSelfScheduleOnDb(
  db: DatabaseSync,
  id: string,
  nowMs = Date.now(),
): boolean {
  const res = db
    .prepare(
      `UPDATE self_schedules
       SET status = 'cancelled', updated_at_ms = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(nowMs, id.trim());
  return Number(res.changes ?? 0) > 0;
}

export function markSelfScheduleFiredOnDb(
  db: DatabaseSync,
  id: string,
  nowMs = Date.now(),
): boolean {
  const res = db
    .prepare(
      `UPDATE self_schedules
       SET status = 'fired', fired_at_ms = ?, updated_at_ms = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(nowMs, nowMs, id.trim());
  return Number(res.changes ?? 0) > 0;
}

export function postponeSelfScheduleOnDb(
  db: DatabaseSync,
  id: string,
  newFireAtMs: number,
  nowMs = Date.now(),
): boolean {
  const res = db
    .prepare(
      `UPDATE self_schedules
       SET fire_at_ms = ?, updated_at_ms = ?
       WHERE id = ? AND status = 'pending'`,
    )
    .run(Math.round(newFireAtMs), nowMs, id.trim());
  return Number(res.changes ?? 0) > 0;
}

export function supersedeSelfSchedulesOnInboundOnDb(
  db: DatabaseSync,
  route: RouteKey,
  nowMs = Date.now(),
): number {
  const res = db
    .prepare(
      `UPDATE self_schedules
       SET status = 'superseded_by_inbound', updated_at_ms = ?
       WHERE status = 'pending'
         AND cancel_on_user_reply = 1
         AND world = ? AND channel_id = ? AND scope = ?
         AND created_at_ms <= ?`,
    )
    .run(nowMs, route.world, route.channelId, route.scope, nowMs);
  return Number(res.changes ?? 0);
}

export function expireStaleSelfSchedulesOnDb(
  db: DatabaseSync,
  nowMs = Date.now(),
  maxOverdueMs = SELF_SCHEDULE_STALE_EXPIRY_MS,
): number {
  const cutoff = nowMs - Math.max(60_000, maxOverdueMs);
  const res = db
    .prepare(
      `UPDATE self_schedules
       SET status = 'expired', updated_at_ms = ?
       WHERE status = 'pending'
         AND kind != 'commitment'
         AND fire_at_ms < ?`,
    )
    .run(nowMs, cutoff);
  return Number(res.changes ?? 0);
}

export function countPendingSelfSchedulesOnDb(db: DatabaseSync, route?: RouteKey): number {
  const row = route
    ? (db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM self_schedules
           WHERE status = 'pending' AND world = ? AND channel_id = ? AND scope = ?`,
        )
        .get(route.world, route.channelId, route.scope) as { cnt: number })
    : (db
        .prepare(`SELECT COUNT(*) AS cnt FROM self_schedules WHERE status = 'pending'`)
        .get() as { cnt: number });
  return Number(row?.cnt ?? 0);
}

export function formatSelfScheduleLocalTime(epochMs: number, timeZone?: string): string {
  return getLocalTimeParts(epochMs, timeZone).localTimeText;
}
