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
  expiresAt: number;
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
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.initSchema();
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
        channel_id TEXT PRIMARY KEY,
        msg_id     TEXT NOT NULL,
        next_seq   INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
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
           updated_at = excluded.updated_at`,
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

  readRecent(partId: string, limit = 30): EmaInput[] {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const rows = this.db
      .prepare(
        `SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at
         FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(partId, safeLimit) as Array<Record<string, unknown>>;

    return rows.reverse().map((row) => ({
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
   * Records (or replaces) the active passive reply window for a channel
   * (e.g. official QQ Bot's 60-minute `msg_id` + monotonically increasing `msg_seq`).
   */
  recordReplyWindow(partId: string, msgId: string, ttlMs = 60 * 60 * 1000, now = Date.now()): void {
    const expiresAt = now + Math.max(1000, ttlMs);
    this.db
      .prepare(
        `INSERT INTO reply_windows (channel_id, msg_id, next_seq, expires_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           msg_id = excluded.msg_id,
           next_seq = CASE WHEN reply_windows.msg_id = excluded.msg_id THEN reply_windows.next_seq ELSE 1 END,
           expires_at = excluded.expires_at`,
      )
      .run(partId, msgId, expiresAt);
  }

  getActiveReplyWindow(partId: string, now = Date.now()): StoredReplyWindow | null {
    const row = this.db
      .prepare(
        `SELECT channel_id, msg_id, next_seq, expires_at
         FROM reply_windows WHERE channel_id = ? AND expires_at > ?`,
      )
      .get(partId, now) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      channelId: String(row.channel_id),
      msgId: String(row.msg_id),
      msgSeq: Number(row.next_seq),
      expiresAt: Number(row.expires_at),
    };
  }

  /**
   * Atomically claims the next `msg_seq` from an active passive reply window.
   * Returns `null` when no unexpired reply window exists.
   */
  consumeReplyWindow(partId: string, now = Date.now()): StoredReplyWindow | null {
    const row = this.db
      .prepare(
        `UPDATE reply_windows
         SET next_seq = next_seq + 1
         WHERE channel_id = ? AND expires_at > ?
         RETURNING channel_id, msg_id, next_seq - 1 AS claimed_seq, expires_at`,
      )
      .get(partId, now) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      channelId: String(row.channel_id),
      msgId: String(row.msg_id),
      msgSeq: Number(row.claimed_seq),
      expiresAt: Number(row.expires_at),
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
