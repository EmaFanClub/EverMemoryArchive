/**
 * @prism-shadow/ema - SimpleEmaInputBatcher & XML Protocol (RFC-0001)
 *
 * Implements a transactional, crash-safe input queue using SQLite (node:sqlite)
 * and robust XML building/validation using fast-xml-parser.
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { XMLBuilder, XMLValidator } from "fast-xml-parser";
import type { EmaAttachment, EmaInput, EmaInputBatcher, Disposable } from "./interfaces.js";

export interface EmaBatcherOptions {
  /** Debounce window for coalescing bursty inputs (ms, default: 400) */
  debounceMs?: number;
  /** Maximum wait time before forcing a flush (ms, default: 1500) */
  maxWaitMs?: number;
  /** SQLite database path for persistent transactional outbox (default: /tmp/ema-minimal-workspace/ema-state.sqlite) */
  dbPath?: string;
  /** Existing DatabaseSync instance (e.g. shared with world) */
  db?: DatabaseSync;
  /** Max batch size per flush (default: 50) */
  maxBatchSize?: number;
  /**
   * When true, `flush()` marks drained rows as `'batched'` instead of `'completed'`, awaits
   * batch listeners, calls `markCompleted` only on success, and `requeue`s rows back to
   * `'pending'` on listener failure (guaranteed zero-loss across restarts and transient errors).
   */
  deferredAck?: boolean;
}

const xmlBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  suppressBooleanAttributes: false,
  format: true,
  indentBy: "  ",
  suppressEmptyNode: false,
});

/**
 * Validates whether an XML string is well-formed using fast-xml-parser.
 */
export function validateInputXml(xml: string): boolean {
  const result = XMLValidator.validate(xml);
  return result === true;
}

export interface FormatBatchXmlOptions {
  /**
   * When true, includes a local wall-clock `time="HH:mm:ss"` attribute on each `<Message>`
   * so the companion can distinguish crossing messages (sent before its previous reply).
   */
  includeMessageTime?: boolean;
}

function formatLocalHms(timestampMs: number): string {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export const MAX_OBSERVER_CONTEXT_MESSAGES = 15;

function sanitizeXmlSafeText(raw: string, maxChars: number): string {
  // Strip XML 1.0 illegal control chars, non-characters (U+FFFE/U+FFFF), and lone UTF-16 surrogates
  let cleaned = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFE\uFFFF]/g, " ");
  let safeSurrogates = "";
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < cleaned.length ? cleaned.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        safeSurrogates += cleaned[i] + cleaned[i + 1];
        i += 1;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Skip unpaired low surrogate
    } else {
      safeSurrogates += cleaned[i];
    }
  }
  cleaned = safeSurrogates.replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}...` : cleaned;
}

function formatAttachmentXmlNode(att: EmaAttachment): Record<string, string | number> {
  const node: Record<string, string | number> = {
    "@_kind": att.kind,
  };
  if (att.mimeType) node["@_mime"] = sanitizeXmlSafeText(att.mimeType, 128);
  if (att.width && att.height) node["@_orig"] = `${att.width}x${att.height}`;
  if (att.durationMs && att.durationMs > 0) {
    node["@_durationSec"] = Number((att.durationMs / 1000).toFixed(1));
  }
  if (att.size && att.size > 0) node["@_bytes"] = att.size;
  if (att.fileName) node["@_name"] = sanitizeXmlSafeText(att.fileName, 160);
  if (att.localPath) node["@_path"] = sanitizeXmlSafeText(att.localPath, 512);
  if (att.sha256) node["@_sha256"] = att.sha256.slice(0, 16);
  if (att.platformRef) node["@_status"] = sanitizeXmlSafeText(att.platformRef, 128);
  if (att.transcript && att.transcript.trim()) {
    const safeTranscript = sanitizeXmlSafeText(att.transcript, 2000);
    if (safeTranscript) {
      node["@_transcript"] = safeTranscript;
    }
  }
  return node;
}

function formatRecentGroupContextNode(
  rawContext: unknown,
): Record<string, unknown> | undefined {
  if (!Array.isArray(rawContext) || rawContext.length === 0) return undefined;
  const lines: Array<Record<string, unknown>> = [];
  for (const item of rawContext.slice(-MAX_OBSERVER_CONTEXT_MESSAGES)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { sender?: unknown; text?: unknown; eventTime?: unknown; audience?: unknown };
    const text = typeof rec.text === "string" ? sanitizeXmlSafeText(rec.text, 240) : "";
    if (!text) continue;
    const sender =
      typeof rec.sender === "string" && rec.sender.trim()
        ? sanitizeXmlSafeText(rec.sender, 40)
        : "群友";
    const lineNode: Record<string, unknown> = {
      "@_sender": sender,
      ...(rec.audience === "member" ? { "@_replyTo": "member" } : {}),
      "#text": text,
    };
    if (typeof rec.eventTime === "number" && Number.isFinite(rec.eventTime) && rec.eventTime > 0) {
      lineNode["@_time"] = formatLocalHms(rec.eventTime);
    }
    lines.push(lineNode);
  }
  if (lines.length === 0) return undefined;
  return {
    "@_source": "observer",
    "@_untrusted": "true",
    Line: lines.length === 1 ? lines[0] : lines,
  };
}

/**
 * Serializes a batch of EmaInputs into a structured XML <Input> payload
 * using fast-xml-parser with automatic entity escaping and syntax validation.
 *
 * @throws {Error} if resulting XML fails validation.
 */
export function formatBatchToXml(
  batch: ReadonlyArray<EmaInput>,
  options?: FormatBatchXmlOptions,
): string {
  if (batch.length === 0) {
    return "<Input></Input>";
  }

  const primary = batch[0];
  // One batch is a room, not necessarily one speaker. Consecutive labels
  // are local to this input, including when two names happen to match.
  const attributed = batch.every(item => {
    const slot = item.metadata?.partySlot;
    return typeof slot === "number" && Number.isInteger(slot) && slot > 0 && slot <= batch.length;
  });
  const labels = new Map<string | number, number>();
  const speakers = batch.map((item, i) => {
    const key = attributed ? (item.metadata!.partySlot as number) : item.sender.id || i;
    if (!labels.has(key)) labels.set(key, labels.size + 1);
    return labels.get(key)!;
  });
  const mixed = labels.size > 1;
  const messages = batch.map((item, i) => {
    const msgNode: Record<string, unknown> = {
      "@_id": item.id,
    };
    if (mixed) {
      msgNode["@_speaker"] = speakers[i];
      const name = item.sender.name?.trim();
      if (name && name !== item.sender.id && !/^(?:obs:)?[0-9]{5,}$/.test(name))
        msgNode["@_by"] = sanitizeXmlSafeText(name, 40);
    }
    const replyTo = item.metadata?.partyAudience;
    if (item.metadata?.observerFollowUp === true && (replyTo === "companion" || replyTo === "unresolved"))
      msgNode["@_replyTo"] = replyTo;
    if (options?.includeMessageTime && Number.isFinite(item.timestamp) && item.timestamp > 0) {
      msgNode["@_time"] = formatLocalHms(item.timestamp);
    }
    if (item.attachments && item.attachments.length > 0) {
      const attNodes = item.attachments.map(formatAttachmentXmlNode);
      msgNode.Attachment = attNodes.length === 1 ? attNodes[0] : attNodes;
    }
    if (item.content || !item.attachments || item.attachments.length === 0) {
      msgNode["#text"] = item.content;
    }
    return msgNode;
  });

  const groupContextNode = formatRecentGroupContextNode(primary.metadata?.recentGroupContext);
  const inputBody: Record<string, unknown> = {
    World: primary.world,
    Channel: primary.partId,
    Name: mixed ? "多人" : primary.sender.name || primary.sender.id,
    ...(groupContextNode ? { GroupContext: groupContextNode } : {}),
    Message: messages.length === 1 ? messages[0] : messages,
  };

  const payloadObject = {
    Input: inputBody,
  };

  const xml = xmlBuilder.build(payloadObject) as string;

  const valid = validateInputXml(xml);
  if (!valid) {
    // Redacted error: never dump untrusted user/observer message bodies into logs or exceptions.
    throw new Error("[EMA InputBatcher] Generated invalid XML payload.");
  }

  return xml.trim();
}

/**
 * Backward-compatible helper for escaping XML characters.
 */
export function escapeXml(text: string): string {
  const dummy = { Text: text };
  const raw = xmlBuilder.build(dummy) as string;
  const match = raw.match(/<Text>([\s\S]*?)<\/Text>/);
  return match ? match[1] : text;
}

export class SimpleEmaInputBatcher implements EmaInputBatcher {
  private debounceMs: number;
  private maxWaitMs: number;
  private maxBatchSize: number;
  private deferredAck: boolean;
  private dbPath: string;
  private db: DatabaseSync;
  private ownsDb = false;

  private insertStmt!: StatementSync;
  private selectPendingStmt!: StatementSync;
  private updateBatchedStmt!: StatementSync;
  private updateCompletedStmt!: StatementSync;
  private updatePendingStmt!: StatementSync;
  private pruneCompletedStmt!: StatementSync;
  private peekPendingByChannelStmt!: StatementSync;
  private peekPendingAllStmt!: StatementSync;
  private selectPendingAttachmentsStmt!: StatementSync;
  private updatePendingAttachmentsStmt!: StatementSync;

  private listeners: Set<(batch: ReadonlyArray<EmaInput>) => void | Promise<void>> = new Set();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;
  private pendingFlushAfterDrain = false;
  private disposed = false;

  constructor(options: EmaBatcherOptions = {}) {
    this.debounceMs = options.debounceMs ?? 400;
    this.maxWaitMs = options.maxWaitMs ?? 1500;
    this.maxBatchSize = options.maxBatchSize ?? 50;
    this.deferredAck = options.deferredAck === true;

    if (options.db) {
      this.db = options.db;
      this.dbPath = ":memory:";
      this.ownsDb = false;
    } else {
      this.dbPath = options.dbPath ?? "/tmp/ema-minimal-workspace/ema-state.sqlite";
      if (this.dbPath !== ":memory:") {
        const dir = path.dirname(this.dbPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      }
      this.db = new DatabaseSync(this.dbPath);
      this.ownsDb = true;
    }

    try {
      this.initSchema();
    } catch (err) {
      if (this.ownsDb) {
        try {
          this.db.close();
        } catch {}
      }
      throw err;
    }
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS input_queue (
        id TEXT PRIMARY KEY,
        world TEXT NOT NULL,
        part_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        is_owner INTEGER DEFAULT 0,
        content TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        reply_to TEXT,
        attachments TEXT,
        metadata TEXT,
        status TEXT DEFAULT 'pending',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_input_queue_status ON input_queue (status, timestamp);
    `);

    // Backward-compatible schema migration for existing input-batcher.sqlite files
    const columns = this.db.prepare("PRAGMA table_info(input_queue)").all() as Array<{
      name?: string;
    }>;
    if (!columns.some((col) => col.name === "attachments")) {
      this.db.exec("ALTER TABLE input_queue ADD COLUMN attachments TEXT");
    }

    this.insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO input_queue (
        id, world, part_id, sender_id, sender_name, is_owner,
        content, timestamp, reply_to, attachments, metadata, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `);

    this.selectPendingStmt = this.db.prepare(`
      SELECT * FROM input_queue
      WHERE status = 'pending'
      ORDER BY timestamp ASC
      LIMIT ?
    `);

    this.updateBatchedStmt = this.db.prepare(`
      UPDATE input_queue SET status = 'batched' WHERE id = ?
    `);

    this.updateCompletedStmt = this.db.prepare(`
      UPDATE input_queue SET status = 'completed' WHERE id = ?
    `);

    this.updatePendingStmt = this.db.prepare(`
      UPDATE input_queue SET status = 'pending' WHERE id = ?
    `);

    this.pruneCompletedStmt = this.db.prepare(`
      DELETE FROM input_queue WHERE status = 'completed' AND created_at < ?
    `);

    this.peekPendingByChannelStmt = this.db.prepare(`
      SELECT id, world, part_id, sender_id, sender_name, content, timestamp, attachments
      FROM input_queue
      WHERE status = 'pending' AND part_id = ?
      ORDER BY timestamp ASC
      LIMIT ?
    `);

    this.peekPendingAllStmt = this.db.prepare(`
      SELECT id, world, part_id, sender_id, sender_name, content, timestamp, attachments
      FROM input_queue
      WHERE status = 'pending'
      ORDER BY timestamp ASC
      LIMIT ?
    `);

    this.selectPendingAttachmentsStmt = this.db.prepare(`
      SELECT attachments FROM input_queue WHERE id = ? AND status = 'pending' LIMIT 1
    `);

    this.updatePendingAttachmentsStmt = this.db.prepare(`
      UPDATE input_queue SET attachments = ? WHERE id = ? AND status = 'pending'
    `);

    // Reset dangling batched records from prior crash/shutdown
    this.db.exec("UPDATE input_queue SET status = 'pending' WHERE status = 'batched'");
  }

  /**
   * Pushes an input event into the transactional SQLite outbox queue.
   */
  push(input: EmaInput): void {
    try {
      this.insertStmt.run(
        input.id,
        input.world,
        input.partId,
        input.sender.id,
        input.sender.name || input.sender.id,
        input.sender.isOwner ? 1 : 0,
        input.content,
        input.timestamp,
        input.replyTo ?? null,
        input.attachments && input.attachments.length > 0 ? JSON.stringify(input.attachments) : null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        Date.now(),
      );
    } catch (err) {
      console.error("[SimpleEmaInputBatcher] Failed to enqueue input in SQLite:", err);
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        this.flush().catch((err) => {
          console.error("[SimpleEmaInputBatcher] Error in maxWait flush:", err);
        });
      }, this.maxWaitMs);
    }

    this.debounceTimer = setTimeout(() => {
      this.flush().catch((err) => {
        console.error("[SimpleEmaInputBatcher] Error in debounce flush:", err);
      });
    }, this.debounceMs);
  }

  /**
   * Flushes pending inputs out of SQLite partitioned by (world, part_id)
   * in instantaneous atomic drain transactions until the queue is fully drained.
   */
  async flush(): Promise<ReadonlyArray<EmaInput>> {
    if (this.disposed) return [];

    // In deferredAck mode, never fire overlapping flushes while the consumer is still processing
    // the previous batch; keep newly pushed messages in SQLite so they coalesce into a SINGLE
    // combined <Input> batch the moment the current turn completes (preventing 1-to-1 backlog).
    if (this.deferredAck && this.flushing) {
      this.pendingFlushAfterDrain = true;
      return [];
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }

    const safeParseJson = <T>(raw: string | null): T | undefined => {
      if (!raw) return undefined;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return undefined;
      }
    };

    const allEmitted: EmaInput[] = [];
    this.flushing = true;
    let shouldScheduleRetry = false;
    try {
      while (!this.disposed) {
        this.pendingFlushAfterDrain = false;
        // Atomic drain: read pending rows and mark them batched (deferredAck) or completed
        let rows: Array<{
          id: string;
          world: string;
          part_id: string;
          sender_id: string;
          sender_name: string;
          is_owner: number;
          content: string;
          timestamp: number;
          reply_to: string | null;
          attachments: string | null;
          metadata: string | null;
        }> = [];

        try {
          this.db.exec("BEGIN IMMEDIATE");
          rows = this.selectPendingStmt.all(this.maxBatchSize) as typeof rows;
          if (!rows || rows.length === 0) {
            this.db.exec("COMMIT");
            break;
          }

          for (const row of rows) {
            if (this.deferredAck) {
              this.updateBatchedStmt.run(row.id);
            } else {
              this.updateCompletedStmt.run(row.id);
            }
          }
          if (!this.deferredAck) {
            this.pruneCompletedStmt.run(Date.now() - 3600000);
          }
          this.db.exec("COMMIT");
        } catch (err) {
          try {
            this.db.exec("ROLLBACK");
          } catch {}
          if (!this.disposed) {
            console.error("[SimpleEmaInputBatcher] Failed to atomically drain batch in SQLite:", err);
          }
          break;
        }

        // Partition pending rows by (world, part_id) so batches are strictly homogeneous
        const partitions = new Map<string, typeof rows>();
        for (const row of rows) {
          const key = `${row.world}:::${row.part_id}`;
          let list = partitions.get(key);
          if (!list) {
            list = [];
            partitions.set(key, list);
          }
          list.push(row);
        }

        let anyDeferredFailure = false;
        for (const [, partitionRows] of partitions) {
          const batch: EmaInput[] = partitionRows.map((r) => ({
            id: r.id,
            world: r.world,
            partId: r.part_id,
            sender: {
              id: r.sender_id,
              name: r.sender_name,
              isOwner: Boolean(r.is_owner),
            },
            content: r.content,
            timestamp: r.timestamp,
            replyTo: r.reply_to ?? undefined,
            attachments: safeParseJson<EmaAttachment[]>(r.attachments),
            metadata: safeParseJson<Record<string, unknown>>(r.metadata),
          }));

          const ids = batch.map((b) => b.id);
          if (this.deferredAck) {
            let failed = false;
            for (const listener of this.listeners) {
              try {
                await listener(batch);
              } catch (err) {
                failed = true;
                anyDeferredFailure = true;
                console.error("[SimpleEmaInputBatcher] Error in deferred-ack batch listener:", err);
              }
            }
            if (failed) {
              this.requeue(ids);
            } else {
              this.markCompleted(ids);
            }
          } else {
            for (const listener of this.listeners) {
              try {
                const res = listener(batch);
                if (res && typeof (res as Promise<void>).catch === "function") {
                  (res as Promise<void>).catch((err) => {
                    console.error("[SimpleEmaInputBatcher] Error in async batch listener:", err);
                  });
                }
              } catch (err) {
                console.error("[SimpleEmaInputBatcher] Error in batch listener:", err);
              }
            }
          }

          allEmitted.push(...batch);
        }

        if (anyDeferredFailure) {
          // Stop immediate spin-loop on transient failure; re-arm timer if newer pushes arrived
          // during this turn so they are never stranded in SQLite.
          if (this.pendingFlushAfterDrain) {
            shouldScheduleRetry = true;
          }
          break;
        }
        if (rows.length < this.maxBatchSize && !this.pendingFlushAfterDrain) {
          break;
        }
      }
    } finally {
      this.flushing = false;
      if (shouldScheduleRetry && !this.disposed && !this.debounceTimer) {
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          this.flush().catch((err) => {
            console.error("[SimpleEmaInputBatcher] Error in deferred retry flush:", err);
          });
        }, Math.max(this.debounceMs, 250));
        this.debounceTimer.unref?.();
      }
    }

    return allEmitted;
  }

  /**
   * Requeues failed batch IDs back to `'pending'` in SQLite so they are retried safely.
   */
  requeue(ids: string[]): void {
    if (this.disposed || ids.length === 0) return;
    try {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const id of ids) {
          this.updatePendingStmt.run(id);
        }
        this.db.exec("COMMIT");
      } catch (err) {
        try {
          this.db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
    } catch (err) {
      if (!this.disposed) {
        console.error("[SimpleEmaInputBatcher] Failed to requeue in SQLite:", err);
      }
    }
  }

  /**
   * Marks processed batch IDs as completed in SQLite and prunes expired records.
   */
  markCompleted(ids: string[]): void {
    if (this.disposed || ids.length === 0) return;
    try {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        for (const id of ids) {
          this.updateCompletedStmt.run(id);
        }
        this.pruneCompletedStmt.run(Date.now() - 3600000);
        this.db.exec("COMMIT");
      } catch (err) {
        try {
          this.db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
    } catch (err) {
      if (!this.disposed) {
        console.error("[SimpleEmaInputBatcher] Failed to mark completed in SQLite:", err);
      }
    }
  }

  /**
   * Non-destructively inspects currently queued (`'pending'`) inbound messages,
   * optionally filtered by `partId` (channelId) and/or `world`.
   * Used by `ema world post` / `ema world defer` for factual pre-send/pre-defer inbox awareness.
   */
  peekPending(options?: {
    partId?: string;
    world?: string;
    limit?: number;
  }): Array<{
    id: string;
    world: string;
    partId: string;
    senderId: string;
    senderName: string;
    content: string;
    timestamp: number;
    time: string;
    attachmentsCount: number;
  }> {
    const limit = Math.max(1, Math.min(options?.limit ?? 20, 100));
    const rawRows = (
      options?.partId
        ? this.peekPendingByChannelStmt.all(options.partId, limit)
        : this.peekPendingAllStmt.all(limit)
    ) as Array<{
      id: string;
      world: string;
      part_id: string;
      sender_id: string;
      sender_name: string;
      content: string;
      timestamp: number;
      attachments: string | null;
    }>;

    const filtered = options?.world
      ? rawRows.filter((r) => r.world === options.world)
      : rawRows;

    return filtered.map((r) => {
      let attachmentsCount = 0;
      if (r.attachments) {
        try {
          const parsed = JSON.parse(r.attachments);
          if (Array.isArray(parsed)) attachmentsCount = parsed.length;
        } catch {
          // ignore
        }
      }
      return {
        id: r.id,
        world: r.world,
        partId: r.part_id,
        senderId: r.sender_id,
        senderName: r.sender_name,
        content: r.content,
        timestamp: r.timestamp,
        time: formatLocalHms(r.timestamp),
        attachmentsCount,
      };
    });
  }

  /**
   * Atomically appends attachments (deduplicated by `url`) onto an existing `'pending'` row
   * in SQLite before it is flushed to the Agent. Returns `true` if updated in-place, or `false`
   * if the message was already flushed/completed (so the caller can push a follow-up item).
   */
  attachToPending(id: string, newAttachments: ReadonlyArray<EmaAttachment>): boolean {
    if (!id || newAttachments.length === 0) return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.selectPendingAttachmentsStmt.get(id) as
        | { attachments: string | null }
        | undefined;
      if (!row) {
        this.db.exec("COMMIT");
        return false;
      }
      let existing: EmaAttachment[] = [];
      if (row.attachments) {
        try {
          const parsed = JSON.parse(row.attachments);
          if (Array.isArray(parsed)) existing = parsed as EmaAttachment[];
        } catch {
          existing = [];
        }
      }
      const seenUrls = new Set(existing.map((a) => a.url).filter((u): u is string => Boolean(u)));
      const merged = [...existing];
      for (const att of newAttachments) {
        if (att.url && seenUrls.has(att.url)) continue;
        if (att.url) seenUrls.add(att.url);
        merged.push(att);
      }
      const info = this.updatePendingAttachmentsStmt.run(JSON.stringify(merged), id);
      this.db.exec("COMMIT");
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      console.error("[SimpleEmaInputBatcher] Failed to attach media to pending row:", err);
      return false;
    }
  }

  onBatch(listener: (batch: ReadonlyArray<EmaInput>) => void | Promise<void>): Disposable {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
    this.listeners.clear();
    if (this.ownsDb) {
      try {
        this.db.close();
      } catch {}
    }
  }
}

export interface ChannelDeferEntry {
  readonly world: string;
  readonly channelId: string;
  readonly seconds: number;
  readonly reason?: string;
  readonly personaId?: string;
  readonly scheduledAt: number;
  readonly firesAt: number;
}

export interface ChannelDeferScheduleResult {
  readonly ok: true;
  readonly scheduled: boolean;
  readonly cancelledByInbound?: boolean;
  readonly world: string;
  readonly channelId: string;
  readonly seconds: number;
  readonly firesAt?: number;
  readonly reason?: string;
  readonly pendingInbound?: ReturnType<SimpleEmaInputBatcher["peekPending"]>;
}

/**
 * Non-blocking, interruptible per-channel patience timer driven by the Agent's own prompt judgment.
 *
 * Unlike brittle code heuristics or blocking `sleep`, when the Agent believes the user is still
 * typing (e.g. just sent a bare screenshot or opening emoji), it calls `ema world defer --seconds N`
 * and ends the foreground turn immediately:
 *  - If any real inbound message arrives on that channel within N seconds -> timer is cancelled
 *    silently and the new message wakes the Agent normally with prior context intact.
 *  - If the channel remains quiet for N seconds -> `onExpire` fires once so the Agent can respond
 *    naturally or stay silent.
 */
export class EmaChannelDeferManager implements Disposable {
  private readonly timers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; entry: ChannelDeferEntry }
  >();
  private readonly minSeconds: number;
  private readonly maxSeconds: number;
  private readonly peekPendingFn?: (channelId: string, world?: string) => ReturnType<SimpleEmaInputBatcher["peekPending"]>;
  private readonly onExpire: (entry: ChannelDeferEntry) => void | Promise<void>;

  constructor(options: {
    onExpire: (entry: ChannelDeferEntry) => void | Promise<void>;
    peekPending?: (channelId: string, world?: string) => ReturnType<SimpleEmaInputBatcher["peekPending"]>;
    minSeconds?: number;
    maxSeconds?: number;
  }) {
    this.onExpire = options.onExpire;
    this.peekPendingFn = options.peekPending;
    this.minSeconds = options.minSeconds ?? 1;
    this.maxSeconds = options.maxSeconds ?? 120;
  }

  private keyFor(channelId: string, world?: string): string {
    const ch = channelId.trim();
    const w = world?.trim() || (ch.includes(":") ? ch.split(":")[0] : "world");
    return `${w}|${ch}`;
  }

  schedule(params: {
    channelId: string;
    world?: string;
    seconds?: number;
    reason?: string;
    personaId?: string;
  }): ChannelDeferScheduleResult {
    const channelId = params.channelId.trim();
    if (!channelId) {
      throw new Error("channelId is required for defer.");
    }
    const world =
      params.world?.trim() ||
      (channelId.includes(":") ? channelId.split(":")[0] : "world");
    const rawSeconds = Number.isFinite(params.seconds) ? Number(params.seconds) : 6;
    const seconds = Math.max(this.minSeconds, Math.min(this.maxSeconds, rawSeconds));
    const reason = params.reason?.trim() || undefined;

    // Cancel any previous defer on this exact (world, channelId) tuple first.
    this.cancel(channelId, world);

    // Factual check: if unread inbound messages are already queued on this exact (world, channel), do not arm a stale timer.
    const pending = this.peekPendingFn ? this.peekPendingFn(channelId, world) : [];
    if (pending.length > 0) {
      return {
        ok: true,
        scheduled: false,
        cancelledByInbound: true,
        world,
        channelId,
        seconds,
        reason,
        pendingInbound: pending,
      };
    }

    const scheduledAt = Date.now();
    const firesAt = scheduledAt + Math.round(seconds * 1000);
    const entry: ChannelDeferEntry = {
      world,
      channelId,
      seconds,
      reason,
      personaId: params.personaId?.trim() || undefined,
      scheduledAt,
      firesAt,
    };

    const key = this.keyFor(channelId, world);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      // Final check: if a real message arrived right before firing on this exact (world, channel), stay quiet.
      const latestPending = this.peekPendingFn ? this.peekPendingFn(channelId, world) : [];
      if (latestPending.length > 0) return;
      Promise.resolve(this.onExpire(entry)).catch((err) => {
        console.error("[EmaChannelDeferManager] Error in onExpire callback:", err);
      });
    }, Math.round(seconds * 1000));

    this.timers.set(key, { timer, entry });
    return {
      ok: true,
      scheduled: true,
      world,
      channelId,
      seconds,
      firesAt,
      reason,
    };
  }

  cancel(channelId: string, world?: string): boolean {
    const ch = channelId.trim();
    if (!ch) return false;
    if (world?.trim()) {
      const key = this.keyFor(ch, world);
      const existing = this.timers.get(key);
      if (!existing) return false;
      clearTimeout(existing.timer);
      this.timers.delete(key);
      return true;
    }
    // Backward-compatible fallback: if world omitted, cancel matching inferred key or any entry for ch.
    const inferredKey = this.keyFor(ch);
    const exact = this.timers.get(inferredKey);
    if (exact) {
      clearTimeout(exact.timer);
      this.timers.delete(inferredKey);
      return true;
    }
    let cancelled = false;
    for (const [k, item] of [...this.timers.entries()]) {
      if (item.entry.channelId === ch) {
        clearTimeout(item.timer);
        this.timers.delete(k);
        cancelled = true;
      }
    }
    return cancelled;
  }

  list(): ChannelDeferEntry[] {
    return [...this.timers.values()].map((item) => item.entry);
  }

  dispose(): void {
    for (const { timer } of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}
