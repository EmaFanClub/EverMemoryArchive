/**
 * @prism-shadow/ema - SQLite Store for Open Loops, Dream Journal & Proactive Delivery Tracking
 *
 * Hardening guarantees:
 * - Per-route `(world, channel_id, scope)` inbound watermark (monotonically advancing; out-of-order
 *   or cross-scope inbound never clears another route's unanswered streak).
 * - Record each confirmed delivery and its journal entry in the same transaction.
 * - True read-only cold snapshot (`{ readOnly: true }`) that never creates files or runs DDL on GET.
 * - Exact `COUNT(*)` totals separated from paginated list queries; no `LIMIT 20` streak truncation.
 */

import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  mapJournalRow,
  openActivitiesDb,
  queryDeliveryStatsOnDb,
  type ActivityDeliveryStats,
  type RouteKey,
} from "./store-schema.js";
import {
  cancelSelfScheduleOnDb,
  countPendingSelfSchedulesOnDb,
  createSelfScheduleOnDb,
  expireStaleSelfSchedulesOnDb,
  getNextPendingSelfScheduleOnDb,
  getSelfScheduleByIdOnDb,
  listDueSelfSchedulesOnDb,
  listSelfSchedulesOnDb,
  markSelfScheduleFiredOnDb,
  postponeSelfScheduleOnDb,
  supersedeSelfSchedulesOnInboundOnDb,
} from "./self-schedule.js";
import type {
  DreamJournalEntry,
  OpenLoopStatus,
  ProactiveDeliveryRecord,
  SelfScheduleKind,
  SelfScheduleRecord,
  SelfScheduleStatus,
} from "./types.js";

export type { ActivityDeliveryStats, RouteKey } from "./store-schema.js";
export {
  exportFullActivityBackup,
  readActivityStoreSnapshot,
  restoreFullActivityBackup,
  type FullActivityBackupData,
} from "./store-backup.js";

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

  nextOpenLoopDueAtMs(route: RouteKey, afterMs: number): number | null {
    this.assertOpen();
    const row = this.db
      .prepare(`
        SELECT MIN(due_at_ms) AS due FROM open_loops
        WHERE status IN ('open', 'followed_up')
          AND world = ? AND channel_id = ? AND scope = ? AND due_at_ms > ?
      `)
      .get(route.world, route.channelId, route.scope, afterMs);
    return row?.due == null ? null : Number(row.due);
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
    return this.transaction(() => {
      const updated = this.db.prepare(`
        UPDATE open_loops SET status = ?, updated_at_ms = ?
        WHERE id = ? AND status IN ('open', 'followed_up')
      `).run(status, nowMs, id);
      if (updated.changes) return "updated";
      const existing = this.db.prepare("SELECT status FROM open_loops WHERE id = ?").get(id);
      if (!existing) return "not_found";
      return existing.status === status ? "already_same" : "conflict_terminal";
    });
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

  /**
   * Atomically records a confirmed proactive delivery ACK, updates its related Open Loop (if any),
   * and appends the corresponding delivered journal entry in ONE SQLite transaction.
   */
  commitProactiveDelivery(input: RouteKey & {
    intentId: string;
    activityId: string;
    loopId?: string | null;
    mood: string;
    title: string;
    messagePreview: string;
    diaryNote: string;
    adapterMessageId?: string | null;
    sentAtMs?: number;
    nowMs?: number;
  }): { delivery: ProactiveDeliveryRecord; journalEntry: DreamJournalEntry } {
    const nowMs = input.nowMs ?? Date.now();
    const sentAtMs = input.sentAtMs ?? nowMs;
    const deliveryId = input.intentId || `pro_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;
    const journalId = `jrnl_${nowMs}_${crypto.randomBytes(3).toString("hex")}`;

    return this.transaction(() => {
      let loopId: string | null = null;
      if (input.loopId) {
        const updated = this.db
          .prepare(`
            UPDATE open_loops
            SET status = 'followed_up',
                follow_up_count = follow_up_count + 1,
                last_followed_up_at_ms = ?,
                updated_at_ms = ?
            WHERE id = ? AND world = ? AND channel_id = ? AND scope = ? AND status IN ('open', 'followed_up')
          `)
          .run(nowMs, nowMs, input.loopId, input.world, input.channelId, input.scope);
        if (updated.changes) loopId = input.loopId;
      }

      const delivery = {
        id: deliveryId, sentAtMs, world: input.world, channelId: input.channelId, scope: input.scope,
        activityId: input.activityId, loopId,
        messagePreview: input.messagePreview.slice(0, 240),
        adapterMessageId: input.adapterMessageId ?? null,
      };
      this.db.prepare(`
        INSERT INTO proactive_deliveries (
          id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, message_preview, adapter_message_id
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `).run(
        delivery.id, delivery.sentAtMs, delivery.world, delivery.channelId, delivery.scope,
        delivery.activityId, delivery.loopId, delivery.messagePreview, delivery.adapterMessageId,
      );

      const journal = this.db.prepare(`
        INSERT INTO dream_journal (
          id, created_at_ms, kind, scope, mood, title, content, related_loop_id, delivered, surfaced_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL)
        RETURNING *
      `).get(
        journalId, nowMs, loopId ? "open_loop_note" : "activity_diary", input.scope,
        input.mood.trim().slice(0, 60) || "calm",
        input.title.trim().slice(0, 120),
        (input.diaryNote || input.messagePreview).trim().slice(0, 1200),
        loopId,
      );
      return { delivery, journalEntry: mapJournalRow(journal) };
    });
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
    supersedeSelfSchedulesOnInboundOnDb(this.db, input, nowMs);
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
    const rows = this.db.prepare(`
      SELECT id, sent_at_ms, world, channel_id, scope, activity_id, loop_id, moment_kind, message_preview, adapter_message_id
      FROM proactive_deliveries
      ${route ? "WHERE world = ? AND channel_id = ? AND scope = ?" : ""}
      ORDER BY sent_at_ms DESC LIMIT ?
    `).all(...(route ? [route.world, route.channelId, route.scope] : []), safeLimit);
    return rows.map((r) => ({
      id: String(r.id),
      sentAtMs: Number(r.sent_at_ms),
      world: String(r.world),
      channelId: String(r.channel_id),
      scope: String(r.scope),
      activityId: String(r.activity_id),
      loopId: r.loop_id ? String(r.loop_id) : null,
      momentKind: r.moment_kind ? String(r.moment_kind) : null,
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
    const safeMaxRows = Math.max(1, Math.min(50_000, Math.floor(maxRows)));
    const cutoffMs = nowMs - 14 * 86_400_000;
    this.transaction(() => {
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
      this.db.prepare(`
        DELETE FROM seen_social_items WHERE item_url IN (
          SELECT item_url FROM seen_social_items ORDER BY seen_at_ms DESC, item_url DESC LIMIT -1 OFFSET ?
        )
      `).run(safeMaxRows);
    });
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
    const id = `tick_${input.evaluatedAtMs}_${crypto.randomBytes(3).toString("hex")}`;
    const safeMax = Math.max(10, Math.min(2000, Math.floor(maxRows)));
    this.transaction(() => {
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
    });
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
    const row = this.db.prepare(`
      SELECT (SELECT COUNT(*) FROM proactive_deliveries) AS total,
             (SELECT MAX(sent_at_ms) FROM proactive_deliveries) AS last_sent,
             (SELECT MAX(evaluated_at_ms) FROM activity_ticks) AS last_tick,
             (SELECT MAX(last_inbound_at_ms) FROM route_inbound_watermarks
              ${target ? "WHERE world = ? AND channel_id = ? AND scope = ?" : ""}) AS last_in
    `).get(...(target ? [target.world, target.channelId, target.scope] : []))!;
    return {
      totalProactiveDeliveries: Number(row.total),
      lastDeliveryAtMs: typeof row.last_sent === "number" ? row.last_sent : null,
      lastTickAtMs: typeof row.last_tick === "number" ? row.last_tick : null,
      lastInboundAtMs: typeof row.last_in === "number" ? row.last_in : null,
    };
  }

  createSelfSchedule(input: RouteKey & {
    id?: string;
    personaId: string;
    kind?: SelfScheduleKind;
    fireAtMs: number;
    note: string;
    cancelOnUserReply?: boolean;
    nowMs?: number;
  }): SelfScheduleRecord {
    this.assertOpen();
    return createSelfScheduleOnDb(this.db, input);
  }

  getSelfScheduleById(id: string): SelfScheduleRecord | null {
    this.assertOpen();
    return getSelfScheduleByIdOnDb(this.db, id);
  }

  listSelfSchedules(filter?: Partial<RouteKey> & {
    statuses?: SelfScheduleStatus[];
    limit?: number;
  }): SelfScheduleRecord[] {
    this.assertOpen();
    return listSelfSchedulesOnDb(this.db, filter);
  }

  getNextPendingSelfSchedule(route?: RouteKey): SelfScheduleRecord | null {
    this.assertOpen();
    return getNextPendingSelfScheduleOnDb(this.db, route);
  }

  listDueSelfSchedules(route: RouteKey, dueBeforeMs: number, limit = 5): SelfScheduleRecord[] {
    this.assertOpen();
    return listDueSelfSchedulesOnDb(this.db, route, dueBeforeMs, limit);
  }

  cancelSelfSchedule(id: string, nowMs = Date.now()): boolean {
    this.assertOpen();
    return cancelSelfScheduleOnDb(this.db, id, nowMs);
  }

  /** Reassess a missed promise once. Never re-open a cancelled or replaced intention. */
  reviewMissedCommitment(id: string, nowMs: number): void {
    this.assertOpen();
    this.db.prepare(`
      UPDATE self_schedules SET
        status = CASE WHEN review_count = 0 THEN 'pending' ELSE 'failed' END,
        fire_at_ms = CASE WHEN review_count = 0 THEN ? ELSE fire_at_ms END,
        review_count = review_count + 1, updated_at_ms = ?
      WHERE id = ? AND kind = 'commitment' AND status = 'pending'
    `).run(nowMs + 5 * 60_000, nowMs, id);
  }

  markSelfScheduleFired(id: string, nowMs = Date.now()): boolean {
    this.assertOpen();
    return markSelfScheduleFiredOnDb(this.db, id, nowMs);
  }

  postponeSelfSchedule(id: string, newFireAtMs: number, nowMs = Date.now()): boolean {
    this.assertOpen();
    return postponeSelfScheduleOnDb(this.db, id, newFireAtMs, nowMs);
  }

  expireStaleSelfSchedules(nowMs = Date.now()): number {
    this.assertOpen();
    return expireStaleSelfSchedulesOnDb(this.db, nowMs);
  }

  countPendingSelfSchedules(route?: RouteKey): number {
    this.assertOpen();
    return countPendingSelfSchedulesOnDb(this.db, route);
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
