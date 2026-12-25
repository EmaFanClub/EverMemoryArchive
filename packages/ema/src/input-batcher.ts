/**
 * @prism-shadow/ema - SimpleEmaInputBatcher & XML Protocol (RFC-0001)
 *
 * Implements a transactional, crash-safe input queue using SQLite (node:sqlite)
 * and robust XML building/validation using fast-xml-parser.
 */

import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { formatLocalHms } from "./input-xml.js";
export { escapeXml, formatBatchToXml, MAX_OBSERVER_CONTEXT_MESSAGES, validateInputXml, type FormatBatchXmlOptions } from "./input-xml.js";
import type { EmaAttachment, EmaInput, EmaInputBatcher, Disposable } from "./interfaces.js";

/** Inbound scheduling is independent of life, ambient attention and outbound
 * grants. Only a mounted host interprets a World envelope. The queue stores
 * a private random receipt, never a copy of the payload in its event log. */
/** Passive delivery and the right to start a turn are separate.
 * A world supplies only the authenticated party, not text, to admission.
 * The returned handle follows the existing in-memory context item. Never
 * enqueue that item and never use a match on words, names or timestamps.
 */
export type ContextNotice = Readonly<{ channel:string; sender:string; reason:"reply-unavailable" }>;
export type ContextStage = "observed"|"included"|"contextReturned"|"contextFailed"|"superseded";
export interface ContextHandle {
  bind(line:object):void;
  supersede():void;
  /** The original ephemeral buffer item was evicted. */
  release?():void;
}
export type ContextSink = (notice:ContextNotice)=>ContextHandle|undefined;
export interface ResponseAction {
  valid(): boolean | Promise<boolean>;
  posted(): void | Promise<void>;
  cancel?(): void;
}
export interface ContextSource {
  bindContextPerception(sink:ContextSink):void;
  /** Only an acknowledged physical precondition can accompany a real outbound action. */
  bindResponseGate?(available:(channel:string)=>boolean|Promise<boolean>,
    prepare:(channel:string,passive:boolean,via?:"phone"|"computer")=>Promise<ResponseAction>):void;
}
export interface ContextTurn {
  include(line:object): boolean;
  submitted():void;
  settled(ok:boolean):void;
}
type Scope=Readonly<{actor:string;world:string;channel:string}>;
type Link={scope:Scope;valid:()=>boolean;state:ContextStage;event:(stage:ContextStage)=>void};

/** One per mounted host. Receipts are sidecars of the actual line objects,
 * not IDs on EmaInput (which can be serialized, copied or forged). */
export class ContextPerception {
  private readonly lines = new WeakMap<object, Link>();
  capture(scope:Scope, record:(stage:ContextStage)=>void, valid:()=>boolean=()=>true):ContextHandle {
    const link:Link={scope:{...scope},state:"observed",valid,event(stage){
      link.state=stage;
      try {record(stage);} catch { /* diagnostics are not a delivery dependency */ }
    }};
    link.event("observed");
    return {
      bind:line=>{this.lines.set(line,link);},
      supersede:()=>{if(link.state==="observed")link.event("superseded");}
    };
  }

  turn(scope:Scope,eligible:boolean):ContextTurn {
    const selected=new Set<Link>(),sent=new Set<Link>();
    let dispatched=false;
    return {
      include:line=>{
        const link=this.lines.get(line);
        if(!link)return true; // established, unrelated World context
        if(!eligible || link.state==="superseded" || scope.actor!==link.scope.actor ||
          scope.world!==link.scope.world || scope.channel!==link.scope.channel)return false;
        try { if(!link.valid())return false; } catch { return false; }
        if(link.state==="observed"&&!dispatched)selected.add(link);
        return true;
      },
      submitted:()=>{
        if(dispatched)return;
        dispatched=true;
        for(const link of selected)if(link.state==="observed"){
          link.event("included");
          sent.add(link);
        }
        selected.clear();
      },
      settled:ok=>{
        for(const link of sent)link.event(ok?"contextReturned":"contextFailed");
        sent.clear();
      },
    };
  }
}

export type InboxMode = "prompt" | "balanced" | "arrival";
export type InboxBasis = "direct" | "reply" | "owner" | "contact" | "ordinary";
export type InboxStage = ContextStage | "queued" | "batched" | "session" | "submitted" | "returned" |
  "phone" | "posted" | "done" | "failed" | "unrouted" | "changed";
export type InboxRoute = { actor: string; basis: InboxBasis; mode: InboxMode };
type Ticket = InboxRoute & { ref: string; queued: number };
export type InboxEvent = Ticket & { stage: InboxStage; at: number; count: number };
export interface InboxAttention {
  classify(input: EmaInput): InboxRoute | undefined;
  record(event: InboxEvent): void;
}

function validRoute(t?: InboxRoute): t is InboxRoute {
  return !!t && typeof t.actor === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(t.actor)
    && ["prompt","balanced","arrival"].includes(t.mode)
    && ["direct","reply","owner","contact","ordinary"].includes(t.basis);
}
function ticketFrom(value: string | null): Ticket | undefined {
  if (!value) return;
  try {
    const t = JSON.parse(value) as Ticket;
    if (validRoute(t) && typeof t.ref === "string" && /^[a-f0-9-]{36}$/.test(t.ref)
        && Number.isSafeInteger(t.queued) && t.queued > 0)
      return { ref:t.ref, queued:t.queued, actor:t.actor, mode:t.mode, basis:t.basis };
  } catch { /* capture is optional; never drop an input */ }
  return undefined;
}

export interface EmaBatcherOptions {
  /** Optional, only on a serialized foreground consumer. */
  attention?: InboxAttention;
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

export class SimpleEmaInputBatcher implements EmaInputBatcher {
  private debounceMs: number;
  private maxWaitMs: number;
  private maxBatchSize: number;
  private deferredAck: boolean;
  private dbPath: string;
  private db: DatabaseSync;
  private ownsDb = false;

  private attention?: InboxAttention;
  private pickRoute?: StatementSync;
  private expedited = 0;
  private fastDeadline = 0;
  private readonly confirmed = new WeakSet<ReadonlyArray<EmaInput>>();
  private readonly tickets = new WeakMap<ReadonlyArray<EmaInput>, Ticket[]>();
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
    this.attention = this.deferredAck ? options.attention : undefined;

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

    if (this.attention) {
      // Migration is additive. Outstanding rows from older releases retain FIFO
      // and have no invented receipt. Nothing extra enters EmaInput or the XML.
      if (!columns.some(col => col.name === "inbox_ticket"))
        this.db.exec("ALTER TABLE input_queue ADD COLUMN inbox_ticket TEXT");
      // Choose ONE route at each safe boundary. A fast follow-up pulls earlier
      // messages in that conversation along in the original order. After three
      // expedited batches, the oldest waiting route always gets its turn.
      this.pickRoute = this.db.prepare(`
        WITH next_route AS (
          SELECT world,part_id,json_extract(inbox_ticket,'$.actor') AS who
          FROM input_queue q WHERE q.status='pending'
          AND NOT EXISTS (SELECT 1 FROM input_queue busy WHERE busy.status='batched'
            AND busy.world=q.world AND busy.part_id=q.part_id
            AND json_extract(busy.inbox_ticket,'$.actor') IS json_extract(q.inbox_ticket,'$.actor'))
          ORDER BY CASE WHEN ?=1 AND json_extract(inbox_ticket,'$.mode') IN ('prompt','balanced')
             AND json_extract(inbox_ticket,'$.basis') IN ('direct','reply','contact','owner')
             THEN 0 ELSE 1 END,created_at,rowid LIMIT 1
        )
        SELECT q.* FROM input_queue q JOIN next_route r ON q.world=r.world AND q.part_id=r.part_id
          AND json_extract(q.inbox_ticket,'$.actor') IS r.who
        WHERE q.status='pending' ORDER BY q.timestamp,q.rowid LIMIT ?`);
    }

    this.insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO input_queue (
        id, world, part_id, sender_id, sender_name, is_owner,
        content, timestamp, reply_to, attachments, metadata, status, created_at${this.attention ? ', inbox_ticket' : ''}
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?${this.attention ? ', ?' : ''})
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

  private observe(ticket: Ticket, stage: InboxStage, count: number): void {
    try { this.attention?.record({...ticket, stage, at: Date.now(), count}); }
    catch { /* telemetry must not strand a message or cause a second post */ }
  }

  /** Requires the exact batch delivered to the foreground listener. */
  note(batch: ReadonlyArray<EmaInput>, stage: InboxStage): void {
    if (stage==="posted") this.confirmed.add(batch);
    for (const t of this.tickets.get(batch) ?? []) this.observe(t, stage, batch.length);
  }
  recipient(batch: ReadonlyArray<EmaInput>): string | undefined {
    return this.tickets.get(batch)?.[0]?.actor;
  }

  private offer(input: EmaInput, queued: number): Ticket | undefined {
    try {
      const route = this.attention?.classify(input);
      if (validRoute(route)) return { actor:route.actor, basis:route.basis, mode:route.mode,
        ref:randomUUID(), queued };
    } catch { /* an unavailable policy must not make a World deaf */ }
    return undefined;
  }

  /**
   * Pushes an input event into the transactional SQLite outbox queue.
   */
  push(input: EmaInput): void {
    if (this.disposed) return;
    const queued = Date.now(), ticket = this.offer(input,queued);
    try {
      const write = this.insertStmt.run(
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
        queued,
        ...(this.attention ? [ticket ? JSON.stringify(ticket) : null] : []),
      );
      if (!write.changes) return;
      if (ticket) this.observe(ticket,"queued",1);
    } catch (err) {
      console.error("[SimpleEmaInputBatcher] Failed to enqueue input in SQLite:", err);
      return;
    }
    // Bound debounce without generating an extra turn per message. Subsequent
    // ordinary arrivals cannot reset a direct message to the slower clock.
    if (ticket?.mode==="prompt" && ticket.basis!=="ordinary" && !this.fastDeadline)
      this.fastDeadline = queued + Math.min(700,this.maxWaitMs);
    const delay = this.fastDeadline
      ? Math.max(0,Math.min(260,this.debounceMs,this.fastDeadline-Date.now()))
      : this.debounceMs;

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
    }, delay);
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

    this.fastDeadline = 0;
    const allEmitted: EmaInput[] = [];
    this.flushing = true;
    let shouldScheduleRetry = false;
    const waitingForRetry: string[] = [];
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
          inbox_ticket?: string | null;
        }> = [];

        try {
          this.db.exec("BEGIN IMMEDIATE");
          rows = (this.pickRoute ? this.pickRoute.all(Number(this.expedited < 3),this.maxBatchSize)
            : this.selectPendingStmt.all(this.maxBatchSize)) as typeof rows;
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

          if (this.attention) {
            const tickets=partitionRows.flatMap(r=>ticketFrom(r.inbox_ticket ?? null) ?? []);
            this.tickets.set(batch,tickets);
            this.expedited=this.expedited<3 && tickets.some(t=>t.mode!=="arrival" && t.basis!=="ordinary")
              ? this.expedited+1 : 0;
            this.note(batch,"batched");
          }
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
              this.note(batch,"failed");
              // A post on the actual route has already happened. Never replay
              // it merely because bookkeeping after the session failed.
              if (this.confirmed.has(batch)) this.markCompleted(ids);
              else if (this.pickRoute) waitingForRetry.push(...ids);
              else this.requeue(ids);
            } else {
              this.note(batch,"done");
              this.markCompleted(ids);
            }
            this.tickets.delete(batch);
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
          if (this.pendingFlushAfterDrain) shouldScheduleRetry = true;
          if (!this.pickRoute) break;
          // With priority enabled, let other conversations run. Failed rows
          // stay reserved until the drain finishes, not an eager retry loop.
        }
        if (!this.pickRoute && rows.length < this.maxBatchSize && !this.pendingFlushAfterDrain) {
          break;
        }
      }
    } finally {
      if (waitingForRetry.length) this.requeue(waitingForRetry);
      this.fastDeadline = 0;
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

  /** A batch waiting for the actor is still incoming, even after debounce. */
  hasUnanswered(world: string, channelId: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM input_queue
      WHERE world = ? AND part_id = ? AND status IN ('pending', 'batched') LIMIT 1`).get(world, channelId);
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
