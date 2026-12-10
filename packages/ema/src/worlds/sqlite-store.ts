/**
 * @prism-shadow/EverMemoryArchive - Shared SQLite World Store
 *
 * Reusable WAL-enabled `node:sqlite` persistence layer for EMA World plugins
 * (`channels`, `messages`, `cursors`, and `reply_windows`), eliminating per-world
 * SQLite boilerplate across official QQ Bot and future horizontal World plugins.
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EmaAttachment, EmaInput } from "../interfaces.js";

export interface StoredWorldChannel {
  channelId: string;
  worldId: string;
  kind: string;
  title?: string;
  meta?: Record<string, unknown>;
  updatedAt: number;
}

export interface StoredReplyWindow {
  channelId: string;
  msgId: string;
  msgSeq: number;
  maxSeq: number;
  expiresAt: number;
}

export interface StoredObserverFace {
  seq: number;
  channelId?: string;
  groupId?: string;
  userId?: string;
  kind: "mface" | "face" | "image" | "sticker";
  summary: string;
  url: string;
  packageId?: string;
  emojiId?: string;
  sourceMsgId?: string;
  matchedMsgId?: string;
  eventTime: number;
  createdAt: number;
}

export class SqliteWorldStore {
  private readonly db: DatabaseSync;
  readonly dbPath: string;
  readonly worldId: string;

  constructor(dbPath: string, worldId: string) {
    this.dbPath = dbPath === ":memory:" ? ":memory:" : path.resolve(dbPath);
    this.worldId = worldId;
    if (this.dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    try {
      this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
      this.initSchema();
    } catch (err) {
      try {
        this.db.close();
      } catch {
        // Ignore close failure
      }
      throw err;
    }
  }

  static open(dbPath: string, worldId: string): SqliteWorldStore {
    return new SqliteWorldStore(dbPath, worldId);
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS channels (
        channel_id TEXT PRIMARY KEY,
        world_id   TEXT NOT NULL,
        kind       TEXT NOT NULL,
        title      TEXT,
        meta_json  TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        item_id          TEXT PRIMARY KEY,
        channel_id       TEXT NOT NULL,
        sender_id        TEXT NOT NULL,
        sender_name      TEXT NOT NULL,
        content          TEXT NOT NULL,
        attachments_json TEXT,
        reply_to         TEXT,
        raw_meta_json    TEXT,
        created_at       INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_channel_time
        ON messages(channel_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS cursors (
        channel_id TEXT PRIMARY KEY,
        cursor     TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reply_windows (
        channel_id TEXT NOT NULL,
        msg_id     TEXT NOT NULL,
        next_seq   INTEGER NOT NULL,
        max_seq    INTEGER NOT NULL DEFAULT 5,
        created_at INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (channel_id, msg_id)
      );

      CREATE TABLE IF NOT EXISTS observer_faces (
        seq            INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id     TEXT,
        group_id       TEXT,
        user_id        TEXT,
        kind           TEXT NOT NULL,
        summary        TEXT NOT NULL,
        url            TEXT NOT NULL,
        package_id     TEXT,
        emoji_id       TEXT,
        source_msg_id  TEXT,
        matched_msg_id TEXT,
        event_time     INTEGER NOT NULL,
        created_at     INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_observer_faces_time
        ON observer_faces(event_time DESC);

      CREATE INDEX IF NOT EXISTS idx_observer_faces_summary_time
        ON observer_faces(summary, event_time DESC);

      CREATE INDEX IF NOT EXISTS idx_reply_windows_channel_created
        ON reply_windows(channel_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS quota_counters (
        scope     TEXT NOT NULL,
        quota_day TEXT NOT NULL,
        used      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scope, quota_day)
      );
    `);

    // Serialize schema upgrades under BEGIN IMMEDIATE so concurrent CLI + host
    // startups against a pre-upgrade DB cannot race on table migration.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const obsCols = this.db.prepare("PRAGMA table_info(observer_faces)").all() as Array<{
        name?: string;
      }>;
      if (!obsCols.some((c) => c.name === "matched_msg_id")) {
        this.db.exec("ALTER TABLE observer_faces ADD COLUMN matched_msg_id TEXT");
      }
      const cols = this.db.prepare(`PRAGMA table_info(reply_windows)`).all() as Array<{
        name?: string;
        pk?: number;
      }>;
      const pkCols = cols.filter((c) => Number(c.pk) > 0).map((c) => c.name);
      const colNames = new Set(cols.map((c) => c.name));
      if (pkCols.length === 1 && pkCols[0] === "channel_id") {
        // Migrate legacy single-PK reply_windows(channel_id) -> composite PK(channel_id, msg_id).
        const maxSeqExpr = colNames.has("max_seq") ? "max_seq" : "5";
        const createdAtExpr = colNames.has("created_at") ? "created_at" : "0";
        this.db.exec(`
          CREATE TABLE reply_windows_v2 (
            channel_id TEXT NOT NULL,
            msg_id     TEXT NOT NULL,
            next_seq   INTEGER NOT NULL,
            max_seq    INTEGER NOT NULL DEFAULT 5,
            created_at INTEGER NOT NULL DEFAULT 0,
            expires_at INTEGER NOT NULL,
            PRIMARY KEY (channel_id, msg_id)
          );
          INSERT OR IGNORE INTO reply_windows_v2 (channel_id, msg_id, next_seq, max_seq, created_at, expires_at)
            SELECT channel_id, msg_id, next_seq, ${maxSeqExpr}, ${createdAtExpr}, expires_at FROM reply_windows;
          DROP TABLE reply_windows;
          ALTER TABLE reply_windows_v2 RENAME TO reply_windows;
          CREATE INDEX IF NOT EXISTS idx_reply_windows_channel_created
            ON reply_windows(channel_id, created_at DESC);
        `);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  upsertChannel(channel: {
    channelId: string;
    kind: string;
    title?: string;
    meta?: Record<string, unknown>;
    updatedAt?: number;
  }): void {
    const now = channel.updatedAt ?? Date.now();
    this.db
      .prepare(
        `INSERT INTO channels (channel_id, world_id, kind, title, meta_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           kind = excluded.kind,
           title = COALESCE(excluded.title, channels.title),
           meta_json = COALESCE(excluded.meta_json, channels.meta_json),
           updated_at = MAX(channels.updated_at, excluded.updated_at)`,
      )
      .run(
        channel.channelId,
        this.worldId,
        channel.kind,
        channel.title ?? null,
        channel.meta ? JSON.stringify(channel.meta) : null,
        now,
      );
  }

  listChannels(): StoredWorldChannel[] {
    const rows = this.db
      .prepare(
        `SELECT channel_id, world_id, kind, title, meta_json, updated_at
         FROM channels WHERE world_id = ? ORDER BY updated_at DESC`,
      )
      .all(this.worldId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      channelId: String(row.channel_id),
      worldId: String(row.world_id),
      kind: String(row.kind),
      title: typeof row.title === "string" ? row.title : undefined,
      meta: typeof row.meta_json === "string" ? safeJsonParse(row.meta_json) : undefined,
      updatedAt: Number(row.updated_at),
    }));
  }

  appendMessage(partId: string, input: EmaInput): boolean {
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO messages
           (item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        partId,
        input.sender.id,
        input.sender.name,
        input.content,
        input.attachments && input.attachments.length > 0
          ? JSON.stringify(input.attachments)
          : null,
        input.replyTo ?? null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        input.timestamp,
      );
    return Number(info.changes) > 0;
  }

  readRecent(partId: string, limit = 30, options?: { includeRecalled?: boolean }): EmaInput[] {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const rows = this.db
      .prepare(
        `SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at
         FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(partId, safeLimit) as Array<Record<string, unknown>>;

    const mapped = rows.reverse().map((row) => ({
      id: String(row.item_id),
      world: this.worldId,
      partId: String(row.channel_id),
      sender: {
        id: String(row.sender_id),
        name: String(row.sender_name),
      },
      content: String(row.content),
      timestamp: Number(row.created_at),
      replyTo: typeof row.reply_to === "string" ? row.reply_to : undefined,
      attachments:
        typeof row.attachments_json === "string"
          ? (safeJsonParse(row.attachments_json) as EmaAttachment[] | undefined)
          : undefined,
      metadata: typeof row.raw_meta_json === "string" ? safeJsonParse(row.raw_meta_json) : undefined,
    }));

    if (options?.includeRecalled) {
      return mapped;
    }
    return mapped.filter((m) => m.metadata?.recalled !== true);
  }

  getChannelMessageById(partId: string, itemId: string): EmaInput | null {
    const row = this.db
      .prepare(
        `SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at
         FROM messages WHERE channel_id = ? AND item_id = ?`,
      )
      .get(partId, itemId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.item_id),
      world: this.worldId,
      partId: String(row.channel_id),
      sender: {
        id: String(row.sender_id),
        name: String(row.sender_name),
      },
      content: String(row.content),
      timestamp: Number(row.created_at),
      replyTo: typeof row.reply_to === "string" ? row.reply_to : undefined,
      attachments:
        typeof row.attachments_json === "string"
          ? (safeJsonParse(row.attachments_json) as EmaAttachment[] | undefined)
          : undefined,
      metadata: typeof row.raw_meta_json === "string" ? safeJsonParse(row.raw_meta_json) : undefined,
    };
  }

  markMessageRecalled(partId: string, itemId: string, recalledAt = Date.now()): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.getChannelMessageById(partId, itemId);
      if (!existing) {
        this.db.exec("COMMIT");
        return false;
      }
      const nextMeta = {
        ...(existing.metadata ?? {}),
        recalled: true,
        recalledAt,
      };
      const info = this.db
        .prepare(
          `UPDATE messages SET raw_meta_json = ? WHERE channel_id = ? AND item_id = ?`,
        )
        .run(JSON.stringify(nextMeta), partId, itemId);
      this.db.exec("COMMIT");
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {}
      throw err;
    }
  }

  getCursor(partId: string): string | null {
    const row = this.db
      .prepare(`SELECT cursor FROM cursors WHERE channel_id = ?`)
      .get(partId) as { cursor?: string } | undefined;
    return typeof row?.cursor === "string" ? row.cursor : null;
  }

  advanceCursor(partId: string, cursor: string, updatedAt = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO cursors (channel_id, cursor, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           cursor = excluded.cursor,
           updated_at = excluded.updated_at`,
      )
      .run(partId, cursor, updatedAt);
  }

  /**
   * Atomically ingests an inbound message along with its channel upsert, cursor advance,
   * and passive reply window update inside a single `BEGIN IMMEDIATE` transaction.
   *
   * - Duplicate `item_id`s return `{ inserted: false, windowUpdated: false }` without
   *   rewinding cursors or reopening passive reply windows.
   * - Out-of-order older deliveries (`input.timestamp < existing.created_at`) persist
   *   to history without rewinding the current newer passive reply window.
   * - Passive expiry is anchored to the message timestamp (clamped to `nowMs` against
   *   future clock skew) and enforces `maxReplies` per message.
   */
  ingestInboundMessage(
    channel: {
      channelId: string;
      kind: string;
      title?: string;
      meta?: Record<string, unknown>;
      updatedAt?: number;
    },
    input: EmaInput,
    replyWindow?: { ttlMs: number; maxReplies?: number; nowMs?: number },
  ): { inserted: boolean; windowUpdated: boolean } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = this.appendMessage(channel.channelId, input);
      if (!inserted) {
        this.db.exec("COMMIT");
        return { inserted: false, windowUpdated: false };
      }

      this.upsertChannel({
        ...channel,
        updatedAt: channel.updatedAt ?? input.timestamp,
      });

      let windowUpdated = false;
      if (replyWindow) {
        const nowMs = replyWindow.nowMs ?? Date.now();
        const anchorMs = Math.min(nowMs, input.timestamp);
        const expiresAt = anchorMs + Math.max(1000, replyWindow.ttlMs);
        const maxReplies = Math.max(1, Math.floor(replyWindow.maxReplies ?? 5));
        windowUpdated = this.recordReplyWindow(
          channel.channelId,
          input.id,
          replyWindow.ttlMs,
          anchorMs,
          { maxReplies, eventTimestamp: input.timestamp, expiresAtOverride: expiresAt },
        );
        if (windowUpdated) {
          this.advanceCursor(channel.channelId, input.id, input.timestamp);
        }
      } else {
        this.advanceCursor(channel.channelId, input.id, input.timestamp);
      }

      this.db.exec("COMMIT");
      return { inserted: true, windowUpdated };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  /**
   * Records a passive reply window keyed by `(channel_id, msg_id)` so concurrent
   * messages in the same channel each retain their own independent 5-reply allowance.
   * Ignores duplicate `msg_id` entries so redeliveries never reset `next_seq` or reopen expiry.
   */
  recordReplyWindow(
    partId: string,
    msgId: string,
    ttlMs = 60 * 60 * 1000,
    now = Date.now(),
    options: { maxReplies?: number; eventTimestamp?: number; expiresAtOverride?: number } = {},
  ): boolean {
    const eventTs = options.eventTimestamp ?? now;
    const expiresAt = options.expiresAtOverride ?? now + Math.max(1000, ttlMs);
    const maxSeq = Math.max(1, Math.floor(options.maxReplies ?? 5));
    // Prune already-expired windows for this channel to keep the table bounded.
    this.db
      .prepare(`DELETE FROM reply_windows WHERE channel_id = ? AND expires_at <= ?`)
      .run(partId, now);
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO reply_windows (channel_id, msg_id, next_seq, max_seq, created_at, expires_at)
         VALUES (?, ?, 1, ?, ?, ?)`,
      )
      .run(partId, msgId, maxSeq, eventTs, expiresAt);
    return Number(info.changes) > 0;
  }

  getActiveReplyWindow(
    partId: string,
    now = Date.now(),
    targetMsgId?: string,
  ): StoredReplyWindow | null {
    const row = (
      targetMsgId
        ? this.db
            .prepare(
              `SELECT channel_id, msg_id, next_seq, max_seq, expires_at
               FROM reply_windows
               WHERE channel_id = ? AND msg_id = ? AND expires_at > ? AND next_seq <= max_seq`,
            )
            .get(partId, targetMsgId, now)
        : this.db
            .prepare(
              `SELECT channel_id, msg_id, next_seq, max_seq, expires_at
               FROM reply_windows
               WHERE channel_id = ? AND expires_at > ? AND next_seq <= max_seq
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(partId, now)
    ) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      channelId: String(row.channel_id),
      msgId: String(row.msg_id),
      msgSeq: Number(row.next_seq),
      maxSeq: Number(row.max_seq),
      expiresAt: Number(row.expires_at),
    };
  }

  /**
   * Atomically claims the next `msg_seq` from an active passive reply window, enforcing
   * both expiry and per-message reply capacity (`max_seq`).
   * When `targetMsgId` is provided, claims strictly from that triggering message's window
   * so concurrent auto-replies never steal another message's allowance.
   */
  consumeReplyWindow(
    partId: string,
    now = Date.now(),
    targetMsgId?: string,
  ): StoredReplyWindow | null {
    const row = (
      targetMsgId
        ? this.db
            .prepare(
              `UPDATE reply_windows
               SET next_seq = next_seq + 1
               WHERE channel_id = ? AND msg_id = ? AND expires_at > ? AND next_seq <= max_seq
               RETURNING channel_id, msg_id, next_seq - 1 AS claimed_seq, max_seq, expires_at`,
            )
            .get(partId, targetMsgId, now)
        : this.db
            .prepare(
              `UPDATE reply_windows
               SET next_seq = next_seq + 1
               WHERE rowid = (
                 SELECT rowid FROM reply_windows
                 WHERE channel_id = ? AND expires_at > ? AND next_seq <= max_seq
                 ORDER BY created_at DESC LIMIT 1
               )
               RETURNING channel_id, msg_id, next_seq - 1 AS claimed_seq, max_seq, expires_at`,
            )
            .get(partId, now)
    ) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      channelId: String(row.channel_id),
      msgId: String(row.msg_id),
      msgSeq: Number(row.claimed_seq),
      maxSeq: Number(row.max_seq),
      expiresAt: Number(row.expires_at),
    };
  }

  /**
   * Atomically reserves 1 unit of a persistent daily quota counter (e.g. proactive QQ Bot sends),
   * shared across hosted plugin and one-shot CLI invocations.
   */
  reserveDailyQuota(scope: string, quotaDay: string, limit: number): boolean {
    if (limit <= 0) return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO quota_counters (scope, quota_day, used) VALUES (?, ?, 0)`,
        )
        .run(scope, quotaDay);
      const info = this.db
        .prepare(
          `UPDATE quota_counters
           SET used = used + 1
           WHERE scope = ? AND quota_day = ? AND used < ?`,
        )
        .run(scope, quotaDay, limit);
      this.db.exec("COMMIT");
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  /**
   * Refunds a previously claimed passive reply sequence when a failure occurs locally
   * (e.g. TTS synthesis error) before the outbound request reaches the platform API.
   */
  refundReplyWindow(partId: string, msgId: string, claimedSeq: number): void {
    this.db
      .prepare(
        `UPDATE reply_windows
         SET next_seq = next_seq - 1
         WHERE channel_id = ? AND msg_id = ? AND next_seq = ?`,
      )
      .run(partId, msgId, claimedSeq + 1);
  }

  /**
   * Refunds 1 unit of a reserved daily quota counter when a local pre-send failure occurs.
   */
  refundDailyQuota(scope: string, quotaDay: string): void {
    this.db
      .prepare(
        `UPDATE quota_counters
         SET used = CASE WHEN used > 0 THEN used - 1 ELSE 0 END
         WHERE scope = ? AND quota_day = ?`,
      )
      .run(scope, quotaDay);
  }

  /**
   * Looks up a persisted message row by its `item_id` (used as cursor/time anchor for observer face queries).
   */
  getMessageById(itemId: string): {
    itemId: string;
    channelId: string;
    senderId: string;
    senderName: string;
    content: string;
    createdAt: number;
  } | null {
    const row = this.db
      .prepare(
        `SELECT item_id, channel_id, sender_id, sender_name, content, created_at
         FROM messages WHERE item_id = ? LIMIT 1`,
      )
      .get(itemId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      itemId: String(row.item_id),
      channelId: String(row.channel_id),
      senderId: String(row.sender_id),
      senderName: String(row.sender_name),
      content: String(row.content),
      createdAt: Number(row.created_at),
    };
  }

  /**
   * Persists a pushed observer face/sticker event (e.g. SnowLuma / OneBot 11 `mface` push)
   * and prunes rows older than `retentionMs` (default 24h) to keep SQLite bounded.
   */
  recordObserverFace(
    entry: Omit<StoredObserverFace, "seq" | "createdAt">,
    options: { nowMs?: number; retentionMs?: number } = {},
  ): StoredObserverFace {
    const nowMs = options.nowMs ?? Date.now();
    const retentionMs = options.retentionMs ?? 24 * 60 * 60 * 1000;
    const info = this.db
      .prepare(
        `INSERT INTO observer_faces (
          channel_id, group_id, user_id, kind, summary, url,
          package_id, emoji_id, source_msg_id, event_time, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.channelId ?? null,
        entry.groupId ?? null,
        entry.userId ?? null,
        entry.kind,
        entry.summary,
        entry.url,
        entry.packageId ?? null,
        entry.emojiId ?? null,
        entry.sourceMsgId ?? null,
        entry.eventTime,
        nowMs,
      );
    this.db
      .prepare(`DELETE FROM observer_faces WHERE created_at < ?`)
      .run(nowMs - retentionMs);
    return {
      ...entry,
      seq: Number(info.lastInsertRowid),
      createdAt: nowMs,
    };
  }

  private mapObserverFaceRow(row: Record<string, unknown>): StoredObserverFace {
    return {
      seq: Number(row.seq),
      channelId: typeof row.channel_id === "string" ? row.channel_id : undefined,
      groupId: typeof row.group_id === "string" ? row.group_id : undefined,
      userId: typeof row.user_id === "string" ? row.user_id : undefined,
      kind: String(row.kind) as StoredObserverFace["kind"],
      summary: String(row.summary),
      url: String(row.url),
      packageId: typeof row.package_id === "string" ? row.package_id : undefined,
      emojiId: typeof row.emoji_id === "string" ? row.emoji_id : undefined,
      sourceMsgId: typeof row.source_msg_id === "string" ? row.source_msg_id : undefined,
      matchedMsgId: typeof row.matched_msg_id === "string" ? row.matched_msg_id : undefined,
      eventTime: Number(row.event_time),
      createdAt: Number(row.created_at),
    };
  }

  markObserverFaceMatched(seq: number, msgId: string): void {
    this.db
      .prepare(`UPDATE observer_faces SET matched_msg_id = ? WHERE seq = ?`)
      .run(msgId, seq);
  }

  /**
   * Finds a recent inbound official message that contained the given `<faceType=4>` summary
   * label (e.g. `[呆]`) within `aroundTimestamp ± windowMs` and has not yet received that
   * attachment URL (for zero-timeout, push-driven late enrichment).
   */
  findRecentUnmatchedFaceMessage(options: {
    summary: string;
    aroundTimestamp: number;
    windowMs?: number;
    url?: string;
  }): {
    itemId: string;
    channelId: string;
    senderId: string;
    senderName: string;
    content: string;
    createdAt: number;
    targetPersona?: string;
  } | null {
    const windowMs = options.windowMs ?? 20_000;
    const minT = options.aroundTimestamp - windowMs;
    const maxT = options.aroundTimestamp + windowMs;
    const rows = this.db
      .prepare(
        `SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, raw_meta_json, created_at
         FROM messages
         WHERE created_at BETWEEN ? AND ?
           AND sender_id != 'ema-bot'
         ORDER BY ABS(created_at - ?) ASC
         LIMIT 20`,
      )
      .all(minT, maxT, options.aroundTimestamp) as Array<Record<string, unknown>>;

    for (const row of rows) {
      const content = String(row.content ?? "");
      const meta =
        typeof row.raw_meta_json === "string" ? safeJsonParse(row.raw_meta_json) : undefined;
      const rawLabels = Array.isArray(meta?.rawMarketFaceLabels)
        ? (meta.rawMarketFaceLabels as unknown[]).map(String)
        : [];
      const matchesLabel =
        rawLabels.includes(options.summary) || content.includes(options.summary);
      if (!matchesLabel) continue;

      if (options.url && typeof row.attachments_json === "string") {
        if (row.attachments_json.includes(options.url)) continue;
      }

      return {
        itemId: String(row.item_id),
        channelId: String(row.channel_id),
        senderId: String(row.sender_id),
        senderName: String(row.sender_name),
        content,
        createdAt: Number(row.created_at),
        targetPersona:
          typeof meta?.targetPersona === "string" ? meta.targetPersona : undefined,
      };
    }
    return null;
  }

  /**
   * Appends attachments (deduplicated by `url`) to an existing persisted `messages` row.
   */
  appendMessageAttachments(itemId: string, newAttachments: ReadonlyArray<EmaAttachment>): boolean {
    if (!itemId || newAttachments.length === 0) return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(`SELECT attachments_json FROM messages WHERE item_id = ? LIMIT 1`)
        .get(itemId) as { attachments_json?: string | null } | undefined;
      if (!row) {
        this.db.exec("COMMIT");
        return false;
      }
      let existing: EmaAttachment[] = [];
      if (typeof row.attachments_json === "string") {
        try {
          const parsed = JSON.parse(row.attachments_json);
          if (Array.isArray(parsed)) existing = parsed as EmaAttachment[];
        } catch {
          existing = [];
        }
      }
      const seen = new Set(existing.map((a) => a.url).filter((u): u is string => Boolean(u)));
      const merged = [...existing];
      for (const att of newAttachments) {
        if (att.url && seen.has(att.url)) continue;
        if (att.url) seen.add(att.url);
        merged.push(att);
      }
      const info = this.db
        .prepare(`UPDATE messages SET attachments_json = ? WHERE item_id = ?`)
        .run(JSON.stringify(merged), itemId);
      this.db.exec("COMMIT");
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {}
      throw err;
    }
  }

  /**
   * Queries pushed observer faces arriving at or after an anchor message ID (or timestamp).
   */
  queryObserverFacesAfter(options: {
    afterMessageId?: string;
    afterTimestamp?: number;
    channelId?: string;
    summary?: string;
    limit?: number;
  }): {
    foundAnchor: boolean;
    anchorMessageId?: string;
    anchorTimestamp: number;
    faces: StoredObserverFace[];
  } {
    const limit = Math.max(1, Math.min(options.limit ?? 30, 200));
    let anchorTimestamp = Number.isFinite(options.afterTimestamp)
      ? Number(options.afterTimestamp)
      : 0;
    let foundAnchor = true;

    if (options.afterMessageId) {
      const msg = this.getMessageById(options.afterMessageId);
      if (!msg) {
        return {
          foundAnchor: false,
          anchorMessageId: options.afterMessageId,
          anchorTimestamp: 0,
          faces: [],
        };
      }
      anchorTimestamp = msg.createdAt;
    }

    const clauses: string[] = ["event_time >= ?"];
    const params: Array<string | number> = [anchorTimestamp];
    if (options.channelId) {
      clauses.push("(channel_id = ? OR channel_id IS NULL)");
      params.push(options.channelId);
    }
    if (options.summary) {
      clauses.push("summary = ?");
      params.push(options.summary);
    }
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT seq, channel_id, group_id, user_id, kind, summary, url,
                package_id, emoji_id, source_msg_id, matched_msg_id, event_time, created_at
         FROM observer_faces
         WHERE ${clauses.join(" AND ")}
         ORDER BY event_time ASC, seq ASC
         LIMIT ?`,
      )
      .all(...params) as Array<Record<string, unknown>>;

    return {
      foundAnchor,
      ...(options.afterMessageId ? { anchorMessageId: options.afterMessageId } : {}),
      anchorTimestamp,
      faces: rows.map((r) => this.mapObserverFaceRow(r)),
    };
  }

  /**
   * Finds the closest pushed observer face matching `summary` around `aroundTimestamp` (±windowMs).
   */
  findRecentObserverFace(options: {
    summary: string;
    aroundTimestamp: number;
    windowMs?: number;
    channelId?: string;
  }): StoredObserverFace | null {
    const windowMs = options.windowMs ?? 15_000;
    const minT = options.aroundTimestamp - windowMs;
    const maxT = options.aroundTimestamp + windowMs;
    const rows = this.db
      .prepare(
        `SELECT seq, channel_id, group_id, user_id, kind, summary, url,
                package_id, emoji_id, source_msg_id, matched_msg_id, event_time, created_at
         FROM observer_faces
         WHERE summary = ? AND event_time BETWEEN ? AND ?
         ORDER BY (matched_msg_id IS NOT NULL) ASC, ABS(event_time - ?) ASC, seq DESC
         LIMIT 10`,
      )
      .all(options.summary, minT, maxT, options.aroundTimestamp) as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const mapped = rows.map((r) => this.mapObserverFaceRow(r));
    if (options.channelId) {
      const exactChannel = mapped.find((f) => f.channelId === options.channelId);
      if (exactChannel) return exactChannel;
    }
    return mapped[0];
  }

  getObserverStats(): { cachedFacesCount: number; lastPushAt: number | null } {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt, MAX(created_at) AS last_at FROM observer_faces`)
      .get() as { cnt?: number; last_at?: number | null } | undefined;
    return {
      cachedFacesCount: Number(row?.cnt ?? 0),
      lastPushAt: typeof row?.last_at === "number" ? row.last_at : null,
    };
  }

  close(): void {
    this.db.close();
  }
}

function safeJsonParse(raw: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
