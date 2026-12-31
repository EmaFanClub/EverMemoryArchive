/** Per-persona delivery receipts, exact-route inbound watermarks and legacy archive access. */
import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  openActivitiesDb,
  queryDeliveryStatsOnDb,
  type ActivityDeliveryStats,
  type RouteKey,
} from "./store-schema.js";
import {
  cancelSelfScheduleOnDb,
  listSelfSchedulesOnDb,
  type ScheduleFilter,
} from "./self-schedule.js";
import { getLocalTimeParts } from "../local-clock.js";
import { evaluateQuietPolicy } from "./quiet-policy.js";
import type {
  ProactiveDeliveryRecord,
  QuietPolicyConfig,
  QuietPolicyDecision,
  SelfScheduleRecord,
} from "./types.js";

export type { ActivityDeliveryStats, RouteKey } from "./store-schema.js";
export {
  exportFullActivityBackup,
  readActivityStoreSnapshot,
  restoreFullActivityBackup,
  type FullActivityBackupData,
} from "./store-backup.js";

export function deliveryRoute(world: string, channelId: string, pin?: RouteKey): RouteKey {
  const scope = pin && pin.world === world && pin.channelId === channelId ? pin.scope : channelId;
  return { world, channelId, scope };
}

/** Check a real outbound request, never choose an audience or schedule a send. */
export function evaluateProactiveOutbound(
  store: EmaActivityStore,
  route: RouteKey,
  { policy, pinnedRoute: pin }: { policy?: Partial<QuietPolicyConfig>; pinnedRoute?: RouteKey },
  nowMs = Date.now(),
): QuietPolicyDecision {
  if (pin && (pin.world !== route.world || pin.channelId !== route.channelId || pin.scope !== route.scope)) {
    return { allow: false, action: "drop", reason: "route_mismatch" };
  }
  const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, policy?.timeZone);
  const stats = store.getDeliveryStats(dayStartMs, dayEndMs, route);
  return evaluateQuietPolicy({
    scope: route.scope,
    nowMs,
    policy,
    sentTodayCount: stats.personaSentTodayCount,
    lastSentAtMs: stats.targetLastSentAtMs,
    consecutiveUnansweredCount: stats.targetUnansweredStreak,
    lastUserInboundAtMs: stats.targetLastInboundAtMs,
  });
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

  countJournalEntries(): number {
    this.assertOpen();
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM dream_journal`).get() as { cnt: number };
    return Number(row?.cnt ?? 0);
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

  listRecentProactiveDeliveries(
    limit = 6,
    route?: RouteKey,
  ): ProactiveDeliveryRecord[] {
    this.assertOpen();
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const rows = this.db.prepare(`
      SELECT * FROM proactive_deliveries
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

  listSelfSchedules(filter?: ScheduleFilter): SelfScheduleRecord[] {
    this.assertOpen();
    return listSelfSchedulesOnDb(this.db, filter);
  }

  cancelSelfSchedule(id: string, nowMs = Date.now()): boolean {
    this.assertOpen();
    return cancelSelfScheduleOnDb(this.db, id, nowMs);
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
