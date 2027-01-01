/**
 * Personal notes, todos and bookmarks. A scope guard belongs in SQL, not a
 * post-read check. A snapshot must see the list and its counts at one revision.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { readHistoryDb } from "./activity-archive.js";

export type PersonalItemKind = "todo" | "memo" | "bookmark";
export type PersonalItemStatus = "open" | "done" | "archived";
export type PersonalItemPriority = "low" | "normal" | "high";

export interface PersonalMemoItem {
  readonly id: string;
  readonly kind: PersonalItemKind;
  readonly title: string;
  readonly content: string;
  readonly tags: ReadonlyArray<string>;
  readonly status: PersonalItemStatus;
  readonly priority: PersonalItemPriority;
  readonly dueAtMs: number | null;
  readonly scope: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly completedAtMs: number | null;
}

export interface AddPersonalMemoInput {
  readonly kind?: PersonalItemKind;
  readonly title: string;
  readonly content?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly priority?: PersonalItemPriority;
  readonly dueAtMs?: number | null;
  readonly scope?: string;
}

export interface UpdatePersonalMemoInput {
  readonly title?: string;
  readonly content?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly priority?: PersonalItemPriority;
  readonly status?: PersonalItemStatus;
  readonly dueAtMs?: number | null;
}

export interface ListPersonalMemosQuery {
  readonly kind?: PersonalItemKind;
  readonly status?: PersonalItemStatus | "all";
  readonly tag?: string;
  readonly query?: string;
  /** Exact scope filter (e.g. `"private"`, `"qqbot:c2c:..."`, `"qqbot:group:..."`). */
  readonly scope?: string;
  readonly includeArchived?: boolean;
  readonly limit?: number;
}

export interface PersonalMemoSummary {
  readonly total: number;
  readonly openTodos: number;
  readonly doneTodos: number;
  readonly memos: number;
  readonly bookmarks: number;
  readonly overdueTodos: number;
}

export const VALID_PERSONAL_KINDS: ReadonlySet<PersonalItemKind> = new Set(["todo", "memo", "bookmark"]);
export const VALID_PERSONAL_STATUSES: ReadonlySet<PersonalItemStatus> = new Set(["open", "done", "archived"]);
export const VALID_PERSONAL_PRIORITIES: ReadonlySet<PersonalItemPriority> = new Set(["low", "normal", "high"]);

export const MAX_MEMO_TITLE_CHARS = 200;
export const MAX_MEMO_CONTENT_CHARS = 4000;
export const MAX_MEMO_TAGS = 16;
export const MAX_MEMO_TAG_CHARS = 40;
export const MAX_MEMO_SCOPE_CHARS = 160;
export const MAX_MEMO_QUERY_CHARS = 120;

function invalid(message: string): never {
  throw new Error(`[EMA Personal Memo] ${message}`);
}

function checked<T>(choices: ReadonlySet<T>, value: T, field: string): T {
  if (!choices.has(value)) invalid(`Invalid ${field} '${String(value)}'.`);
  return value;
}

function text(raw: unknown, field: string, max: number, required = false) {
  const value = typeof raw === "string" ? raw.trim() : undefined;
  if (value === undefined || (required && !value)) {
    invalid(`${field} must be a ${required ? "non-empty " : ""}string.`);
  }
  if (Array.from(value).length > max) invalid(`${field} exceeds ${max} characters.`);
  return value;
}

function normalizeTags(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) invalid("tags must be an array of strings.");
  const tags = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") invalid("Each tag must be a string.");
    const tag = item.trim().toLowerCase();
    if (Array.from(tag).length > MAX_MEMO_TAG_CHARS) invalid(`Tag exceeds ${MAX_MEMO_TAG_CHARS} characters.`);
    if (tag) tags.add(tag);
    if (tags.size > MAX_MEMO_TAGS) invalid(`At most ${MAX_MEMO_TAGS} tags are allowed.`);
  }
  return [...tags];
}

export function normalizeMemoScope(raw: unknown, options?: { required?: boolean }): string {
  if (raw != null && typeof raw !== "string") invalid("scope must be a string.");
  const scope = raw?.trim();
  if (!scope) {
    if (options?.required) invalid("Explicit non-empty scope is required.");
    return "private";
  }
  if (scope.length > MAX_MEMO_SCOPE_CHARS || /[\x00-\x1f\x7f]/.test(scope)) invalid("Invalid scope.");
  return scope;
}

function due(ms: number): number {
  if (!Number.isSafeInteger(ms) || ms < Date.UTC(2000, 0, 1) || ms > Date.UTC(2100, 0, 1)) {
    invalid("dueAtMs must be a safe integer epoch ms between 2000-01-01 and 2100-01-01 (or null).");
  }
  return ms;
}

/** CLI: an explicit time zone or a relative offset such as +30m. */
export function parseDueExpression(raw: string, nowMs: number = Date.now()): number {
  const value = raw.trim();
  const relative = /^\+(\d{1,5})([mhdw])$/i.exec(value);
  if (relative) {
    const minutes: Record<string, number> = { m: 1, h: 60, d: 1440, w: 10080 };
    const amount = Number(relative[1]);
    if (!amount) invalid("Relative due offset must be a positive integer.");
    return due(nowMs + amount * minutes[relative[2].toLowerCase()] * 60_000);
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    invalid(`Invalid due expression '${value}'. Use ISO-8601 with explicit timezone (e.g. 2026-12-08T09:00:00+08:00 or ...Z) or +30m/+2h/+3d/+1w.`);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) invalid(`Invalid ISO-8601 due timestamp '${value}'.`);
  return due(parsed);
}

// The caller supplies values only. Keep the writable column names here.
function fields(input: UpdatePersonalMemoInput, creating = false) {
  const values: Record<string, string | number | null> = {};
  if (creating || input.title !== undefined) {
    values.title = text(input.title, "title", MAX_MEMO_TITLE_CHARS, true);
  }
  if (input.content !== undefined) {
    values.content = text(input.content ?? "", "content", MAX_MEMO_CONTENT_CHARS);
  }
  if (input.tags !== undefined) values.tags_json = JSON.stringify(normalizeTags(input.tags));
  const priority = creating ? input.priority ?? "normal" : input.priority;
  if (priority !== undefined) values.priority = checked(VALID_PERSONAL_PRIORITIES, priority, "priority");
  if (input.dueAtMs !== undefined) values.due_at_ms = input.dueAtMs === null ? null : due(input.dueAtMs);
  if (!creating && input.status !== undefined) values.status = checked(VALID_PERSONAL_STATUSES, input.status, "status");
  return values;
}

// Reject links before SQLite opens the path. A competing creator must pass the same check.
function prepareFile(file: string) {
  const parent = path.dirname(file);
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(parent).isDirectory()) {
    invalid("Refusing symlink or non-directory parent for private DB.");
  }
  let stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) {
    try {
      const fd = fs.openSync(file, "wx+", 0o600);
      try {
        if (process.platform !== "win32") fs.fchmodSync(fd, 0o600);
      } finally {
        fs.closeSync(fd);
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      stat = fs.lstatSync(file);
    }
  }
  if (!stat.isFile()) invalid("Refusing symlink or non-regular file for private DB.");
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
}

function rowToItem(row: Record<string, unknown>): PersonalMemoItem {
  let tags: string[] = [];
  try {
    const raw = typeof row.tags_json === "string" ? JSON.parse(row.tags_json) : [];
    if (Array.isArray(raw)) tags = raw.filter(tag => typeof tag === "string");
  } catch { /* Keep the entry readable if older tags are malformed. */ }
  return {
    id: String(row.id),
    kind: String(row.kind) as PersonalItemKind,
    title: String(row.title),
    content: String(row.content ?? ""),
    tags,
    status: String(row.status) as PersonalItemStatus,
    priority: String(row.priority) as PersonalItemPriority,
    dueAtMs: typeof row.due_at_ms === "number" ? row.due_at_ms : null,
    scope: String(row.scope || "private"),
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    completedAtMs: typeof row.completed_at_ms === "number" ? row.completed_at_ms : null,
  };
}

function list(db: DatabaseSync, query: ListPersonalMemosQuery) {
  const where: string[] = [];
  const args: string[] = [];
  const { kind, status, scope } = query;
  if (kind !== undefined) {
    where.push("kind = ?");
    args.push(checked(VALID_PERSONAL_KINDS, kind, "kind filter"));
  }
  if (status && status !== "all") {
    where.push("status = ?");
    args.push(checked(VALID_PERSONAL_STATUSES, status, "status filter"));
  } else if (!query.includeArchived && status !== "all") {
    where.push("status != 'archived'");
  }
  if (scope !== undefined && scope.trim()) {
    where.push("scope = ?");
    args.push(normalizeMemoScope(scope));
  }
  const tag = query.tag?.trim().toLowerCase();
  const term = query.query?.trim();
  // Test decoded tags, not JSON syntax. A comma or quote can be part of a tag.
  const tagMatch = (condition: string) =>
    `(json_valid(tags_json) AND EXISTS (SELECT 1 FROM json_each(tags_json) WHERE value ${condition}))`;
  if (tag) {
    if (Array.from(tag).length > MAX_MEMO_TAG_CHARS) {
      invalid(`Tag filter exceeds ${MAX_MEMO_TAG_CHARS} chars.`);
    }
    where.push(tagMatch("= ?"));
    args.push(tag);
  }
  if (term) {
    if (Array.from(term).length > MAX_MEMO_QUERY_CHARS) {
      invalid(`Search query exceeds ${MAX_MEMO_QUERY_CHARS} chars.`);
    }
    const like = "LIKE ? ESCAPE '\\'";
    const pattern = "%" + term.replace(/[\\%_]/g, "\\$&") + "%";
    where.push(`(title ${like} OR content ${like} OR ${tagMatch(like)})`);
    args.push(pattern, pattern, pattern);
  }
  const limit = Math.max(1, Math.min(Math.floor(query.limit ?? 50), 200));
  const rows = db.prepare(`
    SELECT * FROM personal_memos
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY
      CASE status WHEN 'open' THEN 0 WHEN 'done' THEN 1 ELSE 2 END,
      CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
      due_at_ms IS NULL, due_at_ms, updated_at_ms DESC
    LIMIT ?`).all(...args, limit);
  return rows.map(rowToItem);
}

// Only the scope filter applies to totals, not the current page, query or tag.
function summary(db: DatabaseSync, now: number, scope?: string): PersonalMemoSummary {
  const scoped = scope?.trim() ? [normalizeMemoScope(scope)] : [];
  const row = db.prepare(`
    SELECT count(*) FILTER (WHERE kind = 'todo' AND status = 'open') AS openTodos,
           count(*) FILTER (WHERE kind = 'todo' AND status = 'done') AS doneTodos,
           count(*) FILTER (WHERE kind = 'memo' AND status != 'archived') AS memos,
           count(*) FILTER (WHERE kind = 'bookmark' AND status != 'archived') AS bookmarks,
           count(*) FILTER (WHERE kind = 'todo' AND status = 'open' AND due_at_ms <= ?) AS overdueTodos
    FROM personal_memos
    ${scoped.length ? "WHERE scope = ?" : ""}
  `).get(now, ...scoped) as Record<string, number>;
  const { openTodos, doneTodos, memos, bookmarks, overdueTodos } = row;
  const total = openTodos + doneTodos + memos + bookmarks;
  return { total, openTodos, doneTodos, memos, bookmarks, overdueTodos };
}

function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch { /* Keep the original error if SQLite already rolled back. */ }
    throw error;
  }
}

export const personalMemoPath = (directory: string) => path.resolve(directory, "personal-memo.sqlite");

/** Read only: missing stores and databases without the memo table stay untouched. */
function storedMemos(dbPath: string, query: ListPersonalMemosQuery, nowMs: number) {
  return readHistoryDb(path.resolve(dbPath), db => {
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='personal_memos'").get();
    return table ? { items: list(db, query), summary: summary(db, nowMs, query.scope) } : emptyPersonalMemoSnapshot();
  });
}

export function readPersonalMemoSnapshot(dbPath: string, query: ListPersonalMemosQuery = {}, nowMs = Date.now()) {
  return storedMemos(dbPath, query, nowMs) ?? emptyPersonalMemoSnapshot();
}

export function memoView(directory: string, limit: number) {
  try {
    const saved = storedMemos(personalMemoPath(directory), { limit }, Date.now());
    return saved ? { state: "ready", ...saved } : { state: "empty", ...emptyPersonalMemoSnapshot() };
  } catch { return { state: "read_error", items: [], summary: null }; }
}

export function emptyPersonalMemoSnapshot(): { items: PersonalMemoItem[]; summary: PersonalMemoSummary } {
  return {
    items: [], summary: { total: 0, openTodos: 0, doneTodos: 0, memos: 0, bookmarks: 0, overdueTodos: 0 },
  };
}

function newMemo(input: Partial<AddPersonalMemoInput>) {
  const kind = checked(VALID_PERSONAL_KINDS, input.kind ?? "todo", "kind");
  return { kind, values: fields(input, true), scope: normalizeMemoScope(input.scope) };
}

export class EmaPersonalMemoStore {
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private closed = false;

  constructor(dbPath: string, options?: { now?: () => number }) {
    this.dbPath = dbPath;
    this.now = options?.now ?? (() => Date.now());
    const disk = dbPath !== ":memory:";
    if (disk) prepareFile(path.resolve(dbPath));
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    this.db = new DatabaseSync(dbPath);
    try {
      if (disk) this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA busy_timeout = 5000");
      this.initSchema();
      if (disk && process.platform !== "win32") {
        for (const file of [dbPath + "-wal", dbPath + "-shm"]) {
          try {
            if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) fs.chmodSync(file, 0o600);
          } catch { /* SQLite can remove a sidecar when another writer closes. */ }
        }
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  static change(directory: string, input: Partial<AddPersonalMemoInput> & UpdatePersonalMemoInput, id: string, action: string) {
    const file = personalMemoPath(directory);
    const draft = id ? null : newMemo(input);
    if (id && !["complete", "reopen", "archive", "update", "delete"].includes(action)) {
      throw new Error(`Invalid action '${action}'. Expected complete, reopen, archive, update, or delete.`);
    }
    const scope = draft?.scope ?? normalizeMemoScope(input.scope, { required: true });
    if (id && !fs.lstatSync(file, { throwIfNoEntry: false })) {
      if (action === "update") fields(input);
      return null;
    }
    using store = new EmaPersonalMemoStore(file);
    if (draft) return store.insert(draft);
    if (action === "delete") return store.deleteItem(id, scope);
    if (action === "complete") return store.completeItem(id, scope);
    if (action === "reopen") return store.reopenItem(id, scope);
    if (action === "archive") return store.archiveItem(id, scope);
    return store.updateItem(id, input, scope);
  }

  /** A portable snapshot carries values and scope, not local item IDs. */
  static restoreSnapshot(directory: string, items: readonly unknown[]): number {
    if (!items.length) return 0;
    using store = new EmaPersonalMemoStore(personalMemoPath(directory));
    return transaction(store.db, () => {
      let restored = 0;
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const m = item as Partial<PersonalMemoItem>;
        if (typeof m.title !== "string" || !m.title.trim() || typeof m.scope !== "string" || !m.scope.trim()) continue;
        const created = store.addItem({
          title: m.title, scope: m.scope,
          kind: m.kind && VALID_PERSONAL_KINDS.has(m.kind) ? m.kind : "memo",
          content: typeof m.content === "string" ? m.content : undefined,
          tags: Array.isArray(m.tags) ? m.tags.map(String) : undefined,
          priority: m.priority && VALID_PERSONAL_PRIORITIES.has(m.priority) ? m.priority : undefined,
          dueAtMs: Number.isFinite(m.dueAtMs) ? m.dueAtMs : undefined,
        });
        if (m.status === "done" || m.status === "archived")
          store.updateItem(created.id, { status: m.status }, created.scope);
        restored++;
      }
      return restored;
    });
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS personal_memos (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('todo', 'memo', 'bookmark')),
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'done', 'archived')),
        priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low', 'normal', 'high')),
        due_at_ms INTEGER,
        scope TEXT NOT NULL DEFAULT 'private',
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        completed_at_ms INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_personal_memos_scope_status
        ON personal_memos (scope, status, updated_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_personal_memos_due
        ON personal_memos (status, due_at_ms);
    `);
  }

  addItem(input: AddPersonalMemoInput): PersonalMemoItem {
    return this.insert(newMemo(input));
  }

  private insert({ kind, values, scope }: ReturnType<typeof newMemo>): PersonalMemoItem {
    const now = this.now();
    const id = `memo_${crypto.randomBytes(6).toString("hex")}`;
    const columns = Object.keys(values);
    const row = this.db.prepare(`INSERT INTO personal_memos
      (id, kind, scope, created_at_ms, updated_at_ms, ${columns.join(", ")})
      VALUES (?, ?, ?, ?, ?, ${columns.map(() => "?").join(", ")}) RETURNING *`)
      .get(id, kind, scope, now, now, ...Object.values(values));
    return rowToItem(row!);
  }

  getItem(id: string, scope?: string): PersonalMemoItem | null {
    if (!id.trim()) return null;
    const guard = scope === undefined ? [] : [normalizeMemoScope(scope, { required: true })];
    const sql = "SELECT * FROM personal_memos WHERE id = ?" + (guard.length ? " AND scope = ?" : "");
    const row = this.db.prepare(sql).get(id.trim(), ...guard);
    return row ? rowToItem(row) : null;
  }

  listItems(query: ListPersonalMemosQuery = {}): PersonalMemoItem[] {
    return list(this.db, query);
  }

  // Only update supplied fields. An out-of-scope ID behaves just like a missing one.
  updateItem(id: string, patch: UpdatePersonalMemoInput, scopeGuard: string): PersonalMemoItem | null {
    if (!id.trim()) return null;
    const scope = normalizeMemoScope(scopeGuard, { required: true });
    const now = this.now();
    const values = fields(patch);
    values.updated_at_ms = now;
    const sets = Object.keys(values).map(column => column + " = ?");
    const args = Object.values(values);
    if (patch.status === "done") {
      sets.push("completed_at_ms = coalesce(completed_at_ms, ?)");
      args.push(now);
    } else if (patch.status === "open") {
      sets.push("completed_at_ms = NULL");
    }
    const row = this.db.prepare(`UPDATE personal_memos SET ${sets.join(", ")}
      WHERE id = ? AND scope = ? RETURNING *`).get(...args, id.trim(), scope);
    return row ? rowToItem(row) : null;
  }

  completeItem(id: string, scopeGuard: string): PersonalMemoItem | null {
    return this.updateItem(id, { status: "done" }, scopeGuard);
  }

  reopenItem(id: string, scopeGuard: string): PersonalMemoItem | null {
    return this.updateItem(id, { status: "open" }, scopeGuard);
  }

  archiveItem(id: string, scopeGuard: string): PersonalMemoItem | null {
    return this.updateItem(id, { status: "archived" }, scopeGuard);
  }

  deleteItem(id: string, scopeGuard: string): boolean {
    if (!id.trim()) return false;
    const scope = normalizeMemoScope(scopeGuard, { required: true });
    const result = this.db.prepare("DELETE FROM personal_memos WHERE id = ? AND scope = ?").run(id.trim(), scope);
    return result.changes > 0;
  }

  getSummary(options?: { scope?: string; nowMs?: number }): PersonalMemoSummary {
    return summary(this.db, options?.nowMs ?? this.now(), options?.scope);
  }

  [Symbol.dispose]() {
    this.dispose();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}
