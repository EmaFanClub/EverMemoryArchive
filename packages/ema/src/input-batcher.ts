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

/** Inbound scheduling is independent of attention and outbound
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
  /** A remote sink confirms admission asynchronously. A local handle is already accepted. */
  readonly accepted?: Promise<boolean>;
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
  /** Optional, for a host with a foreground queue per actor. */
  attention?: InboxAttention;
  /** Debounce window for coalescing bursty inputs (ms, default: 400) */
  debounceMs?: number;
  /** Maximum wait time before forcing a flush (ms, default: 1500) */
  maxWaitMs?: number;
  /** Supply a SQLite path for persistence. SDK callers without one use an isolated in-memory queue. */
  dbPath?: string;
  /** Existing DatabaseSync instance (e.g. shared with world) */
  db?: DatabaseSync;
  /** Max batch size per flush (default: 50) */
  maxBatchSize?: number;
  /**
   * When true, `flush()` marks drained rows as `'batched'` instead of `'completed'`, awaits
   * batch listeners, and retries failures only if no post succeeded or remains uncertain.
   * Restart recovery requires persistent storage.
   */
  deferredAck?: boolean;
}

type QueueKey = Pick<EmaInput, "world" | "id">;
type QueueStatus = "pending" | "batched" | "handoff" | "completed";
const COMPLETED_TTL_MS = 3600000;

function channelWorld(channelId: string, world?: string): string {
  return world?.trim() || (channelId.includes(":") ? channelId.split(":")[0] : "world");
}

type MessageSource = QueueKey & Pick<EmaInput, "partId">;
type PendingRow = QueueKey & {
  part_id: string;
  sender_id: string;
  sender_name: string;
  content: string;
  timestamp: number;
  attachments: string | null;
};
type QueueRow = PendingRow & {
  is_owner: number;
  reply_to: string | null;
  metadata: string | null;
  inbox_ticket?: string | null;
};

function safeParseJson<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function storedAttachments(raw: string | null): EmaAttachment[] {
  const parsed = safeParseJson<EmaAttachment[]>(raw);
  return Array.isArray(parsed) ? parsed : [];
}

// A FIFO page may span several conversations; a priority query already selects one.
function partitionFifo(rows: QueueRow[]) {
  const groups = new Map<string, QueueRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.world, row.part_id]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups.values();
}

// The database may be shared. Inspect and upgrade only our table, after
// acquiring the writer, so a second opener observes the already-upgraded key.
function openQueue(db: DatabaseSync) {
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE");
  try {
    const columns = db.prepare("PRAGMA table_info(input_queue)").all();
    if (!columns.some(c => c.name === "world" && c.pk)) {
      db.exec(`CREATE TABLE ${columns.length ? "input_queue_v2" : "input_queue"} (
        id TEXT NOT NULL, world TEXT NOT NULL, part_id TEXT NOT NULL,
        sender_id TEXT NOT NULL, sender_name TEXT NOT NULL, is_owner INTEGER DEFAULT 0,
        content TEXT NOT NULL, timestamp INTEGER NOT NULL, reply_to TEXT,
        attachments TEXT, metadata TEXT, status TEXT DEFAULT 'pending',
        created_at INTEGER NOT NULL, inbox_ticket TEXT, PRIMARY KEY (id, world)
      )`);
      if (columns.length) {
        // Preserve rowid (FIFO tie-breaker). Older tables may lack attachments
        // or tickets; an unknown column must abort the copy, never be discarded.
        const names = columns.map(c => '"' + String(c.name).replaceAll('"', '""') + '"').join(",");
        db.exec(`
          INSERT INTO input_queue_v2(rowid,${names}) SELECT rowid,* FROM input_queue;
          DROP TABLE input_queue;
          ALTER TABLE input_queue_v2 RENAME TO input_queue;
        `);
      }
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_input_queue_status ON input_queue (status, timestamp);
      UPDATE input_queue SET status = 'pending' WHERE status = 'batched';
      UPDATE input_queue SET status = 'completed' WHERE status = 'handoff';
      COMMIT;
    `);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export class SimpleEmaInputBatcher implements EmaInputBatcher {
  private debounceMs: number;
  private maxWaitMs: number;
  private maxBatchSize: number;
  private deferredAck: boolean;
  private db: DatabaseSync;
  private ownsDb = false;

  private attention?: InboxAttention;
  private fastDeadline = 0;
  // Only active reads are tracked here. All waiting messages stay in SQLite.
  private readonly drains = new Map<string | null, { done: Promise<void>; wake: boolean }>();
  readonly #batches = new Map<ReadonlyArray<EmaInput>, { keys: QueueKey[]; tickets: Ticket[] }>();
  private insertStmt!: StatementSync;
  private pendingActorsStmt?: StatementSync;
  private selectPendingStmt!: StatementSync;
  private setStatusStmt!: StatementSync;
  private retryStmt?: StatementSync;
  private legacySourceStmt!: StatementSync;
  private pruneCompletedStmt!: StatementSync;
  private unansweredStmt?: StatementSync;
  private latestRecipientStmt?: StatementSync;
  private peekPendingStmt!: StatementSync;
  private selectPendingAttachmentsStmt!: StatementSync;
  private updatePendingAttachmentsStmt!: StatementSync;

  private listeners: Set<(batch: ReadonlyArray<EmaInput>) => void | Promise<void>> = new Set();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private disposed = false;

  constructor(options: EmaBatcherOptions = {}) {
    this.debounceMs = options.debounceMs ?? 400;
    this.maxWaitMs = options.maxWaitMs ?? 1500;
    this.maxBatchSize = options.maxBatchSize ?? 50;
    this.deferredAck = options.deferredAck === true;
    this.attention = this.deferredAck ? options.attention : undefined;

    if (options.db) {
      this.db = options.db;
    } else {
      const file = options.dbPath ?? ":memory:";
      if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
      this.db = new DatabaseSync(file);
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
    openQueue(this.db);
    if (this.attention) {
      this.pendingActorsStmt = this.db.prepare(`
        SELECT DISTINCT json_extract(inbox_ticket,'$.actor') AS actor FROM input_queue WHERE status='pending'`);
      // Choose one route per actor at each safe boundary. A fast follow-up pulls earlier
      // messages in that conversation along in the original order. After three
      // expedited batches, the oldest waiting route always gets its turn.
      this.selectPendingStmt = this.db.prepare(`
        WITH next_route AS (
          SELECT world,part_id,json_extract(inbox_ticket,'$.actor') AS who
          FROM input_queue q WHERE q.status='pending' AND json_extract(q.inbox_ticket,'$.actor') IS ?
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
    } else {
      this.selectPendingStmt = this.db.prepare(`
        SELECT * FROM input_queue WHERE status = 'pending' ORDER BY timestamp, rowid LIMIT ?
      `);
    }

    this.insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO input_queue (
        id, world, part_id, sender_id, sender_name, is_owner,
        content, timestamp, reply_to, attachments, metadata, status, created_at, inbox_ticket
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `);

    this.setStatusStmt = this.db.prepare(`
      UPDATE input_queue SET status = ? WHERE world = ? AND id = ? AND status = coalesce(?, status) AND status <> ?
    `);
    // Only an unsubmitted claim can go back. A lost transport response is terminal.
    if (this.deferredAck) this.retryStmt = this.db.prepare(`
      UPDATE input_queue SET status = CASE status WHEN 'batched' THEN 'pending' ELSE 'completed' END
      WHERE world = ? AND id = ? AND status IN ('batched', 'handoff') RETURNING status
    `);

    this.legacySourceStmt = this.db.prepare(`
      SELECT world, part_id AS partId, id FROM input_queue WHERE id = ? LIMIT 2
    `);

    this.pruneCompletedStmt = this.db.prepare(`
      DELETE FROM input_queue WHERE status = 'completed' AND created_at < ?
    `);

    this.peekPendingStmt = this.db.prepare(`
      SELECT id, world, part_id, sender_id, sender_name, content, timestamp, attachments
      FROM input_queue
      WHERE status = 'pending' AND ($world IS NULL OR world = $world)
        AND ($part IS NULL OR part_id = $part)
      ORDER BY timestamp, rowid
      LIMIT ?
    `);

    this.selectPendingAttachmentsStmt = this.db.prepare(`
      SELECT attachments FROM input_queue WHERE world = ? AND part_id = ? AND id = ? AND status = 'pending'
    `);

    this.updatePendingAttachmentsStmt = this.db.prepare(`
      UPDATE input_queue SET attachments = ? WHERE world = ? AND part_id = ? AND id = ? AND status = 'pending'
    `);
  }

  private observe(ticket: Ticket, stage: InboxStage, count: number): void {
    try { this.attention?.record({...ticket, stage, at: Date.now(), count}); }
    catch { /* telemetry must not strand a message or cause a second post */ }
  }

  /** Requires the exact batch delivered to the foreground listener. */
  note(batch: ReadonlyArray<EmaInput>, stage: InboxStage | "handoff" | "refused" | "uncertain"): void {
    const current = this.#batches.get(batch);
    if (stage === "handoff") {
      // Revoke automatic retry before POST, not when the reply finally arrives.
      if (!current || this.stopped) throw Error("Inactive inbox batch");
      if (!this.finish(current.keys, "handoff", "batched")) {
        this.#batches.delete(batch);
        throw Error("Inbox batch no longer owned");
      }
      return;
    }
    if (!current) return;
    if (stage === "refused") {
      this.finish(current.keys, "batched", "handoff");
      return;
    }
    if (stage === "posted" || stage === "uncertain") {
      this.markCompleted(current.keys);
      if (stage === "uncertain") return; // No assertion of delivery.
    }
    for (const t of current.tickets) this.observe(t, stage, batch.length);
  }
  recipient(batch: ReadonlyArray<EmaInput>): string | undefined {
    return this.#batches.get(batch)?.tickets[0]?.actor;
  }

  /** An arrival-order hint, not a grant. Never route by listener completion order. */
  latestRecipient(world: string | undefined, channelId: string): string | undefined {
    const channel = channelId.trim();
    this.latestRecipientStmt ??= this.db.prepare(`SELECT inbox_ticket FROM input_queue
      WHERE world = ? AND part_id = ? AND (status IN ('pending','batched','handoff') OR
        (status = 'completed' AND created_at >= ?))
      ORDER BY rowid DESC LIMIT 1`);
    const row = this.latestRecipientStmt.get(channelWorld(channel, world), channel, Date.now() - COMPLETED_TTL_MS);
    return ticketFrom(row?.inbox_ticket as string | null)?.actor;
  }

  private offer(input: EmaInput, queued: number): Ticket | undefined {
    try {
      const route = this.attention?.classify(input);
      if (validRoute(route)) return { actor:route.actor, basis:route.basis, mode:route.mode,
        ref:randomUUID(), queued };
    } catch { /* an unavailable policy must not make a World deaf */ }
    return undefined;
  }

  /** Only a new, persisted arrival should update the host's channel routing. */
  push(input: EmaInput): boolean {
    if (this.stopped) return false;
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
        ticket ? JSON.stringify(ticket) : null,
      );
      if (!write.changes) return false;
      if (ticket) this.observe(ticket,"queued",1);
    } catch (err) {
      console.error("[SimpleEmaInputBatcher] Failed to enqueue input in SQLite:", err);
      return false;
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
    return true;
  }

  /** An elapsed debounce wakes each occupied mailbox, never waits behind another actor. */
  async flush(): Promise<ReadonlyArray<EmaInput>> {
    if (this.stopped) return [];
    this.clearTimers();
    this.fastDeadline = 0;
    let actors: { actor: string | null }[];
    try {
      actors = this.pendingActorsStmt ? this.pendingActorsStmt.all() as typeof actors : [{ actor: null }];
    } catch (err) {
      console.error("[SimpleEmaInputBatcher] Failed to locate pending actors:", err);
      return [];
    }
    const allEmitted: EmaInput[] = [];
    await Promise.all(actors.map(({ actor }) => this.drain(actor, allEmitted)));
    return allEmitted;
  }

  private async drain(actor: string | null, allEmitted: EmaInput[]): Promise<void> {
    if (this.stopped) return;
    const active = this.drains.get(actor);
    if (active) {
      active.wake = true;
      return;
    }
    let settle!: () => void;
    const drain = { done: new Promise<void>(resolve => { settle = resolve; }), wake: false };
    if (this.deferredAck) this.drains.set(actor, drain);
    let expedited = 0;
    const retry: QueueKey[] = [];
    try {
      // Before the host mounts its consumer, deferred mail stays in SQLite.
      while (!this.stopped && (!this.deferredAck || this.listeners.size > 0)) {
        // Preserve a wake that arrived while a failed route is still reserved.
        if (!retry.length) drain.wake = false;
        // Atomic drain: read pending rows and mark them batched (deferredAck) or completed
        let rows: QueueRow[];
        try {
          this.db.exec("BEGIN IMMEDIATE");
          rows = (this.attention
            ? this.selectPendingStmt.all(actor, Number(expedited < 3), this.maxBatchSize)
            : this.selectPendingStmt.all(this.maxBatchSize)) as QueueRow[];
          if (rows.length) this.writeStatus(rows, this.deferredAck ? "batched" : "completed");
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

        if (!rows.length) break;
        const partitions = this.attention ? [rows] : partitionFifo(rows);
        for (const partitionRows of partitions) {
          // A FIFO page may also contain routes whose listener has not started.
          if (this.stopped) break;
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

          if (this.deferredAck) {
            const tickets = this.attention ? partitionRows.flatMap(r => ticketFrom(r.inbox_ticket ?? null) ?? []) : [];
            this.#batches.set(batch, { keys: partitionRows, tickets });
            expedited = expedited < 3 && tickets.some(t => t.mode !== "arrival" && t.basis !== "ordinary")
              ? expedited + 1 : 0;
            this.note(batch,"batched");
            if (this.stopped || !this.listeners.size) {
              this.#batches.delete(batch);
              if (this.stopped) break;
              // The preceding FIFO partition may have detached the last listener.
              this.requeue(partitionRows);
              continue;
            }
          }
          allEmitted.push(...batch);
          let failed = false;
          for (const listener of this.listeners) {
            try {
              const result = listener(batch);
              if (this.deferredAck) await result;
              else if (result && typeof result.catch === "function") {
                result.catch((err) => console.error("[SimpleEmaInputBatcher] Error in async batch listener:", err));
              }
            } catch (err) {
              if (this.deferredAck) {
                failed = true;
                console.error("[SimpleEmaInputBatcher] Error in deferred-ack batch listener:", err);
              } else {
                console.error("[SimpleEmaInputBatcher] Error in batch listener:", err);
              }
            }
          }
          if (this.deferredAck) {
            this.note(batch, failed ? "failed" : "done");
            if (!this.#batches.delete(batch)) return; // disposed or lost the claim
            if (!failed) this.markCompleted(partitionRows);
            else if (this.attention || this.finish(partitionRows, "pending")) retry.push(...partitionRows);
          }
        }

        // FIFO must yield after requeue; priority can still drain other routes.
        if (!this.attention && (retry.length || (rows.length < this.maxBatchSize && !drain.wake))) {
          break;
        }
      }
    } finally {
      const requeued = this.attention ? this.finish(retry, "pending") : retry.length > 0;
      this.drains.delete(actor);
      settle();
      if (requeued && drain.wake && !this.stopped && !this.debounceTimer) {
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          this.flush().catch((err) => {
            console.error("[SimpleEmaInputBatcher] Error in deferred retry flush:", err);
          });
        }, Math.max(this.debounceMs, 250));
        this.debounceTimer.unref?.();
      }
    }
  }

  // Older SDK users supplied a bare id. Never guess between Worlds, even
  // when just one row still looks pending. Called inside the write transaction.
  private legacySource(id: string): MessageSource | undefined {
    const rows = this.legacySourceStmt.all(id);
    return rows.length === 1 ? rows[0] as MessageSource : undefined;
  }

  requeue(keys: readonly (QueueKey | string)[]): void {
    this.finish(keys, "pending");
  }

  markCompleted(keys: readonly (QueueKey | string)[]): void {
    this.finish(keys, "completed");
  }

  // The caller owns the write transaction, including the read in flush().
  private writeStatus(keys: readonly (QueueKey | string)[], status: QueueStatus, from?: QueueStatus): number {
    let changed = 0;
    for (const value of keys) {
      const key = typeof value === "string" ? this.legacySource(value) : value;
      if (!key) continue;
      if (status === "pending" && this.retryStmt) {
        if (this.retryStmt.get(key.world, key.id)?.status === "pending") changed++;
      } else if (this.setStatusStmt.run(status, key.world, key.id, from ?? null, status).changes) changed++;
    }
    if (status === "completed" && changed) this.pruneCompletedStmt.run(Date.now() - COMPLETED_TTL_MS);
    return changed;
  }

  private finish(keys: readonly (QueueKey | string)[], status: QueueStatus, from?: QueueStatus): boolean {
    if (this.disposed || !keys.length) return false;
    try {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const changed = this.writeStatus(keys, status, from);
        if (from && changed !== keys.length) {
          this.db.exec("ROLLBACK");
          return false;
        }
        this.db.exec("COMMIT");
        return changed > 0;
      } catch (err) {
        try {
          this.db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
    } catch (err) {
      if (from) throw err;
      if (!this.disposed) {
        console.error("[SimpleEmaInputBatcher] Failed to update input status:", err);
      }
      return false;
    }
  }

  /** Relinquishing retry is not a reply. Wait for the active transport before a proactive send. */
  hasUnanswered(world: string, channelId: string): boolean {
    this.unansweredStmt ??= this.db.prepare(`SELECT 1 FROM input_queue
      WHERE world = ? AND part_id = ? AND status IN ('pending', 'batched', 'handoff') LIMIT 1`);
    return !!this.unansweredStmt.get(world, channelId);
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
    const rows = this.peekPendingStmt.all({
      $part: options?.partId || null, $world: options?.world || null,
    }, limit) as PendingRow[];

    return rows.map((r) => ({
      id: r.id,
      world: r.world,
      partId: r.part_id,
      senderId: r.sender_id,
      senderName: r.sender_name,
      content: r.content,
      timestamp: r.timestamp,
      time: formatLocalHms(r.timestamp),
      attachmentsCount: storedAttachments(r.attachments).length,
    }));
  }

  /**
   * Atomically appends attachments (deduplicated by `url`) onto an existing `'pending'` row
   * of the original World and channel. A missing, ambiguous or drained row
   * cannot be updated in-place.
   */
  attachToPending(source: MessageSource | string, newAttachments: ReadonlyArray<EmaAttachment>): boolean {
    if (this.stopped || !source || newAttachments.length === 0) return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const key = typeof source === "string" ? this.legacySource(source) : source;
      const row = key && this.selectPendingAttachmentsStmt.get(key.world, key.partId, key.id) as
        | { attachments: string | null }
        | undefined;
      if (!row) {
        this.db.exec("COMMIT");
        return false;
      }
      const merged = storedAttachments(row.attachments);
      const seenUrls = new Set(merged.map((a) => a.url).filter((u): u is string => Boolean(u)));
      for (const att of newAttachments) {
        if (att.url && seenUrls.has(att.url)) continue;
        if (att.url) seenUrls.add(att.url);
        merged.push(att);
      }
      const info = this.updatePendingAttachmentsStmt.run(JSON.stringify(merged), key.world, key.partId, key.id);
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

  private clearTimers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
  }

  /** Stop admission immediately. Keep current batches addressable until their listeners settle. */
  stop(): Promise<void> | undefined {
    this.stopped = true;
    this.clearTimers();
    this.listeners.clear();
    if (!this.drains.size) return;
    return Promise.all([...this.drains.values()].map(drain => drain.done)).then(() => {});
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.#batches.clear();
    this.disposed = true;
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
    return `${channelWorld(ch, world)}|${ch}`;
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
    const world = channelWorld(channelId, params.world);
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
