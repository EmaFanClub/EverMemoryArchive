/**
 * @prism-shadow/ema - SQLite Personal Memo, Todo & Bookmark Store
 *
 * Security & correctness invariants (sol-reviewed):
 * - Private `0600` file creation (`O_CREAT | O_EXCL` + `fchmodSync`, rejects symlink paths,
 *   tightens existing DB & WAL/SHM sidecars to `0600`).
 * - Exact scope enforcement at the SQL layer (`WHERE id = ? AND scope = ?`) for all scoped
 *   reads, single-statement scoped updates, and scoped deletes (zero cross-scope existence oracle).
 * - Exact JSON tag comparison via SQLite `json_each(tags_json)` (immune to quotes/commas).
 * - SQL aggregate summary (no `.all()` scan), single read-transaction snapshot consistency,
 *   bounded search/tag lengths, and explicit-timezone ISO-8601 / relative due-date validation.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AddPersonalMemoInput,
  ListPersonalMemosQuery,
  PersonalItemKind,
  PersonalItemPriority,
  PersonalItemStatus,
  PersonalMemoItem,
  PersonalMemoSummary,
  UpdatePersonalMemoInput,
} from "./types.js";

export const VALID_PERSONAL_KINDS: ReadonlySet<PersonalItemKind> = new Set([
  "todo",
  "memo",
  "bookmark",
]);
export const VALID_PERSONAL_STATUSES: ReadonlySet<PersonalItemStatus> = new Set([
  "open",
  "done",
  "archived",
]);
export const VALID_PERSONAL_PRIORITIES: ReadonlySet<PersonalItemPriority> = new Set([
  "low",
  "normal",
  "high",
]);

export const MAX_MEMO_TITLE_CHARS = 200;
export const MAX_MEMO_CONTENT_CHARS = 4000;
export const MAX_MEMO_TAGS = 16;
export const MAX_MEMO_TAG_CHARS = 40;
export const MAX_MEMO_SCOPE_CHARS = 160;
export const MAX_MEMO_QUERY_CHARS = 120;

const ISO_WITH_TZ_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const MIN_SAFE_EPOCH_MS = Date.UTC(2000, 0, 1);
const MAX_SAFE_EPOCH_MS = Date.UTC(2100, 0, 1);

function normalizeTitle(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new Error("[EMA Personal Memo] title must be a non-empty string.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("[EMA Personal Memo] title must be a non-empty string.");
  }
  if (Array.from(trimmed).length > MAX_MEMO_TITLE_CHARS) {
    throw new Error(
      `[EMA Personal Memo] title exceeds ${MAX_MEMO_TITLE_CHARS} characters.`,
    );
  }
  return trimmed;
}

function normalizeContent(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new Error("[EMA Personal Memo] content must be a string.");
  }
  const trimmed = raw.trim();
  if (Array.from(trimmed).length > MAX_MEMO_CONTENT_CHARS) {
    throw new Error(
      `[EMA Personal Memo] content exceeds ${MAX_MEMO_CONTENT_CHARS} characters.`,
    );
  }
  return trimmed;
}

function normalizeTags(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("[EMA Personal Memo] tags must be an array of strings.");
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new Error("[EMA Personal Memo] Each tag must be a string.");
    }
    const clean = item.trim().toLowerCase();
    if (!clean) continue;
    if (Array.from(clean).length > MAX_MEMO_TAG_CHARS) {
      throw new Error(`[EMA Personal Memo] Tag exceeds ${MAX_MEMO_TAG_CHARS} characters.`);
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length > MAX_MEMO_TAGS) {
        throw new Error(`[EMA Personal Memo] At most ${MAX_MEMO_TAGS} tags are allowed.`);
      }
    }
  }
  return out;
}

export function normalizeMemoScope(raw: unknown, options?: { required?: boolean }): string {
  if (raw === undefined || raw === null) {
    if (options?.required) {
      throw new Error("[EMA Personal Memo] Explicit non-empty scope is required.");
    }
    return "private";
  }
  if (typeof raw !== "string") {
    throw new Error("[EMA Personal Memo] scope must be a string.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    if (options?.required) {
      throw new Error("[EMA Personal Memo] Explicit non-empty scope is required.");
    }
    return "private";
  }
  if (trimmed.length > MAX_MEMO_SCOPE_CHARS || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error("[EMA Personal Memo] Invalid scope.");
  }
  return trimmed;
}

function normalizeDueAtMs(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (
    typeof raw !== "number" ||
    !Number.isSafeInteger(raw) ||
    raw < MIN_SAFE_EPOCH_MS ||
    raw > MAX_SAFE_EPOCH_MS
  ) {
    throw new Error(
      "[EMA Personal Memo] dueAtMs must be a safe integer epoch ms between 2000-01-01 and 2100-01-01 (or null).",
    );
  }
  return raw;
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

/**
 * Parses explicit `--due` values:
 * - Relative offsets: `+30m`, `+2h`, `+3d`, `+1w`
 * - ISO-8601 timestamps WITH explicit timezone (`Z` or `±HH:MM`): `2026-12-08T09:00:00+08:00`
 */
export function parseDueExpression(raw: string, nowMs: number = Date.now()): number {
  const trimmed = raw.trim();
  const relMatch = /^\+(\d{1,5})([mhdw])$/i.exec(trimmed);
  if (relMatch) {
    const amount = Number(relMatch[1]);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new Error("[EMA Personal Memo] Relative due offset must be a positive integer.");
    }
    const unit = relMatch[2].toLowerCase();
    const mult =
      unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : unit === "d"
            ? 86_400_000
            : 7 * 86_400_000;
    const target = nowMs + amount * mult;
    return normalizeDueAtMs(target)!;
  }
  if (!ISO_WITH_TZ_RE.test(trimmed)) {
    throw new Error(
      `[EMA Personal Memo] Invalid due expression '${trimmed}'. Use ISO-8601 with explicit timezone (e.g. 2026-12-08T09:00:00+08:00 or ...Z) or +30m/+2h/+3d/+1w.`,
    );
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new Error(`[EMA Personal Memo] Invalid ISO-8601 due timestamp '${trimmed}'.`);
  }
  return normalizeDueAtMs(parsed)!;
}

/**
 * Ensures the SQLite database file is created/maintained strictly as a non-symlink `0600` file
 * inside a non-symlink parent directory before opening with SQLite.
 */
function ensurePrivateSqlitePath(dbPath: string): void {
  if (dbPath === ":memory:") return;
  const resolved = path.resolve(dbPath);
  const parentDir = path.dirname(resolved);
  fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
  const parentStat = fs.lstatSync(parentDir);
  if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
    throw new Error("[EMA Personal Memo] Refusing symlink or non-directory parent for private DB.");
  }
  if (fs.existsSync(resolved)) {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error("[EMA Personal Memo] Refusing symlink or non-regular file for private DB.");
    }
    if (process.platform !== "win32") {
      fs.chmodSync(resolved, 0o600);
    }
  } else {
    try {
      const fd = fs.openSync(
        resolved,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_RDWR,
        0o600,
      );
      try {
        if (process.platform !== "win32") {
          fs.fchmodSync(fd, 0o600);
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch (err: any) {
      if (err?.code !== "EEXIST") throw err;
      const st = fs.lstatSync(resolved);
      if (st.isSymbolicLink() || !st.isFile()) {
        throw new Error("[EMA Personal Memo] Refusing symlink or non-regular file for private DB.");
      }
      if (process.platform !== "win32") {
        fs.chmodSync(resolved, 0o600);
      }
    }
  }
}

function tightenSqliteSidecarPermissions(dbPath: string): void {
  if (dbPath === ":memory:" || process.platform === "win32") return;
  const resolved = path.resolve(dbPath);
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${resolved}${suffix}`;
    try {
      if (fs.existsSync(p)) {
        const st = fs.lstatSync(p);
        if (st.isFile() && !st.isSymbolicLink()) {
          fs.chmodSync(p, 0o600);
        }
      }
    } catch {
      // Ignore transient sidecar races
    }
  }
}

function rowToItem(row: Record<string, unknown>): PersonalMemoItem {
  let tags: string[] = [];
  if (typeof row.tags_json === "string") {
    try {
      const parsed = JSON.parse(row.tags_json);
      if (Array.isArray(parsed)) {
        tags = parsed.filter((t): t is string => typeof t === "string");
      }
    } catch {
      tags = [];
    }
  }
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

function buildListWhereClause(query: ListPersonalMemosQuery): {
  whereSql: string;
  params: Array<string | number>;
} {
  const where: string[] = [];
  const params: Array<string | number> = [];

  if (query.kind !== undefined) {
    if (!VALID_PERSONAL_KINDS.has(query.kind)) {
      throw new Error(`[EMA Personal Memo] Invalid kind filter '${String(query.kind)}'.`);
    }
    where.push("kind = ?");
    params.push(query.kind);
  }

  if (query.status && query.status !== "all") {
    if (!VALID_PERSONAL_STATUSES.has(query.status)) {
      throw new Error(`[EMA Personal Memo] Invalid status filter '${String(query.status)}'.`);
    }
    where.push("status = ?");
    params.push(query.status);
  } else if (!query.includeArchived && query.status !== "all") {
    where.push("status != 'archived'");
  }

  if (query.scope !== undefined && query.scope.trim()) {
    where.push("scope = ?");
    params.push(normalizeMemoScope(query.scope, { required: true }));
  }

  if (query.tag && query.tag.trim()) {
    const cleanTag = query.tag.trim().toLowerCase();
    if (Array.from(cleanTag).length > MAX_MEMO_TAG_CHARS) {
      throw new Error(`[EMA Personal Memo] Tag filter exceeds ${MAX_MEMO_TAG_CHARS} chars.`);
    }
    // Exact decoded JSON array element equality via SQLite json_each (immune to quotes/commas).
    where.push(
      "(json_valid(personal_memos.tags_json) AND EXISTS (SELECT 1 FROM json_each(personal_memos.tags_json) WHERE value = ?))",
    );
    params.push(cleanTag);
  }

  if (query.query && query.query.trim()) {
    const cleanQ = query.query.trim();
    if (Array.from(cleanQ).length > MAX_MEMO_QUERY_CHARS) {
      throw new Error(`[EMA Personal Memo] Search query exceeds ${MAX_MEMO_QUERY_CHARS} chars.`);
    }
    const escaped = `%${escapeLikePattern(cleanQ)}%`;
    where.push(
      "(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR (json_valid(personal_memos.tags_json) AND EXISTS (SELECT 1 FROM json_each(personal_memos.tags_json) WHERE value LIKE ? ESCAPE '\\')))",
    );
    params.push(escaped, escaped, escaped);
  }

  return {
    whereSql: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "",
    params,
  };
}

function querySummarySql(
  db: DatabaseSync,
  nowMs: number,
  scope?: string,
): PersonalMemoSummary {
  const scoped = scope && scope.trim() ? normalizeMemoScope(scope, { required: true }) : undefined;
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN kind = 'todo' AND status = 'open' THEN 1 ELSE 0 END), 0) AS open_todos,
         COALESCE(SUM(CASE WHEN kind = 'todo' AND status = 'done' THEN 1 ELSE 0 END), 0) AS done_todos,
         COALESCE(SUM(CASE WHEN kind = 'memo' AND status != 'archived' THEN 1 ELSE 0 END), 0) AS memos,
         COALESCE(SUM(CASE WHEN kind = 'bookmark' AND status != 'archived' THEN 1 ELSE 0 END), 0) AS bookmarks,
         COALESCE(SUM(CASE WHEN kind = 'todo' AND status = 'open' AND due_at_ms IS NOT NULL AND due_at_ms <= ? THEN 1 ELSE 0 END), 0) AS overdue_todos
       FROM personal_memos
       ${scoped ? "WHERE scope = ?" : ""}`,
    )
    .get(...(scoped ? [nowMs, scoped] : [nowMs])) as Record<string, unknown> | undefined;

  const openTodos = Number(row?.open_todos ?? 0);
  const doneTodos = Number(row?.done_todos ?? 0);
  const memos = Number(row?.memos ?? 0);
  const bookmarks = Number(row?.bookmarks ?? 0);
  const overdueTodos = Number(row?.overdue_todos ?? 0);
  return {
    total: openTodos + doneTodos + memos + bookmarks,
    openTodos,
    doneTodos,
    memos,
    bookmarks,
    overdueTodos,
  };
}

export class EmaPersonalMemoStore {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private closed = false;

  constructor(dbPath: string, options?: { now?: () => number }) {
    this.dbPath = dbPath;
    this.now = options?.now ?? (() => Date.now());
    ensurePrivateSqlitePath(dbPath);
    this.db = new DatabaseSync(dbPath);
    try {
      if (dbPath !== ":memory:") {
        this.db.exec("PRAGMA journal_mode = WAL;");
      }
      this.db.exec("PRAGMA busy_timeout = 5000;");
      this.initSchema();
      tightenSqliteSidecarPermissions(dbPath);
    } catch (err) {
      try {
        this.db.close();
      } catch {}
      throw err;
    }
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
    const kind: PersonalItemKind = input.kind ?? "todo";
    if (!VALID_PERSONAL_KINDS.has(kind)) {
      throw new Error(`[EMA Personal Memo] Invalid kind '${String(kind)}'.`);
    }
    const priority: PersonalItemPriority = input.priority ?? "normal";
    if (!VALID_PERSONAL_PRIORITIES.has(priority)) {
      throw new Error(`[EMA Personal Memo] Invalid priority '${String(priority)}'.`);
    }
    const title = normalizeTitle(input.title);
    const content = normalizeContent(input.content);
    const tags = normalizeTags(input.tags);
    const dueAtMs = normalizeDueAtMs(input.dueAtMs);
    const scope = normalizeMemoScope(input.scope);
    const nowMs = this.now();
    const id = `memo_${crypto.randomBytes(6).toString("hex")}`;

    this.db
      .prepare(
        `INSERT INTO personal_memos
           (id, kind, title, content, tags_json, status, priority, due_at_ms, scope, created_at_ms, updated_at_ms, completed_at_ms)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, NULL)`,
      )
      .run(id, kind, title, content, JSON.stringify(tags), priority, dueAtMs, scope, nowMs, nowMs);

    return this.getItem(id, scope)!;
  }

  getItem(id: string, scope?: string): PersonalMemoItem | null {
    const trimmed = id.trim();
    if (!trimmed) return null;
    if (scope !== undefined) {
      const safeScope = normalizeMemoScope(scope, { required: true });
      const row = this.db
        .prepare(`SELECT * FROM personal_memos WHERE id = ? AND scope = ?`)
        .get(trimmed, safeScope) as Record<string, unknown> | undefined;
      return row ? rowToItem(row) : null;
    }
    const row = this.db
      .prepare(`SELECT * FROM personal_memos WHERE id = ?`)
      .get(trimmed) as Record<string, unknown> | undefined;
    return row ? rowToItem(row) : null;
  }

  listItems(query: ListPersonalMemosQuery = {}): PersonalMemoItem[] {
    const { whereSql, params } = buildListWhereClause(query);
    const limit = Math.max(1, Math.min(Math.floor(query.limit ?? 50), 200));
    const sql = `
      SELECT * FROM personal_memos
      ${whereSql}
      ORDER BY
        CASE status WHEN 'open' THEN 0 WHEN 'done' THEN 1 ELSE 2 END ASC,
        CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
        CASE WHEN due_at_ms IS NULL THEN 1 ELSE 0 END ASC,
        due_at_ms ASC,
        updated_at_ms DESC
      LIMIT ?
    `;
    const rows = this.db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>;
    return rows.map(rowToItem);
  }

  /**
   * Single-statement partial scoped UPDATE (prevents read-modify-write clobbering across connections,
   * enforces `WHERE id = ? AND scope = ?` at SQL level so cross-scope targets return `null` -> 404).
   */
  updateItem(id: string, patch: UpdatePersonalMemoInput, scopeGuard: string): PersonalMemoItem | null {
    const trimmed = id.trim();
    if (!trimmed) return null;
    const safeScope = normalizeMemoScope(scopeGuard, { required: true });

    const sets: string[] = [];
    const params: Array<string | number | null> = [];
    const nowMs = this.now();

    if (patch.title !== undefined) {
      sets.push("title = ?");
      params.push(normalizeTitle(patch.title));
    }
    if (patch.content !== undefined) {
      sets.push("content = ?");
      params.push(normalizeContent(patch.content));
    }
    if (patch.tags !== undefined) {
      sets.push("tags_json = ?");
      params.push(JSON.stringify(normalizeTags(patch.tags)));
    }
    if (patch.priority !== undefined) {
      if (!VALID_PERSONAL_PRIORITIES.has(patch.priority)) {
        throw new Error(`[EMA Personal Memo] Invalid priority '${String(patch.priority)}'.`);
      }
      sets.push("priority = ?");
      params.push(patch.priority);
    }
    if (patch.dueAtMs !== undefined) {
      sets.push("due_at_ms = ?");
      params.push(normalizeDueAtMs(patch.dueAtMs));
    }
    if (patch.status !== undefined) {
      if (!VALID_PERSONAL_STATUSES.has(patch.status)) {
        throw new Error(`[EMA Personal Memo] Invalid status '${String(patch.status)}'.`);
      }
      sets.push("status = ?");
      params.push(patch.status);
      if (patch.status === "done") {
        sets.push("completed_at_ms = COALESCE(completed_at_ms, ?)");
        params.push(nowMs);
      } else if (patch.status === "open") {
        sets.push("completed_at_ms = NULL");
      }
    }

    sets.push("updated_at_ms = ?");
    params.push(nowMs);

    const row = this.db
      .prepare(
        `UPDATE personal_memos
         SET ${sets.join(", ")}
         WHERE id = ? AND scope = ?
         RETURNING *`,
      )
      .get(...params, trimmed, safeScope) as Record<string, unknown> | undefined;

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
    const trimmed = id.trim();
    if (!trimmed) return false;
    const safeScope = normalizeMemoScope(scopeGuard, { required: true });
    const info = this.db
      .prepare(`DELETE FROM personal_memos WHERE id = ? AND scope = ?`)
      .run(trimmed, safeScope);
    return Number(info.changes) > 0;
  }

  getSummary(options?: { scope?: string; nowMs?: number }): PersonalMemoSummary {
    return querySummarySql(this.db, options?.nowMs ?? this.now(), options?.scope);
  }

  /**
   * Consistent single-transaction read of both filtered items and scope summary on this connection.
   */
  readConsistentSnapshot(
    query: ListPersonalMemosQuery = {},
    nowMs: number = this.now(),
  ): { items: PersonalMemoItem[]; summary: PersonalMemoSummary } {
    this.db.exec("BEGIN");
    try {
      const items = this.listItems(query);
      const summary = querySummarySql(this.db, nowMs, query.scope);
      this.db.exec("COMMIT");
      return { items, summary };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}

/**
 * Cold read-only snapshot of a persona's `personal-memo.sqlite` inside a single read transaction.
 * Does not modify logical data or create missing DB files.
 */
export function readPersonalMemoSnapshot(
  dbPath: string,
  query: ListPersonalMemosQuery = {},
  nowMs: number = Date.now(),
): { items: PersonalMemoItem[]; summary: PersonalMemoSummary } {
  const emptySummary: PersonalMemoSummary = {
    total: 0,
    openTodos: 0,
    doneTodos: 0,
    memos: 0,
    bookmarks: 0,
    overdueTodos: 0,
  };
  const resolved = path.resolve(dbPath);
  if (!fs.existsSync(resolved)) {
    return { items: [], summary: emptySummary };
  }
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error("[EMA Personal Memo] Refusing symlink or non-regular file for snapshot read.");
  }
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(resolved, { readOnly: true });
    db.exec("BEGIN");
    try {
      const tableRow = db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='personal_memos'`)
        .get() as { name?: string } | undefined;
      if (!tableRow?.name) {
        db.exec("COMMIT");
        return { items: [], summary: emptySummary };
      }

      const { whereSql, params } = buildListWhereClause(query);
      const limit = Math.max(1, Math.min(Math.floor(query.limit ?? 50), 200));
      const itemRows = db
        .prepare(
          `SELECT * FROM personal_memos
           ${whereSql}
           ORDER BY
             CASE status WHEN 'open' THEN 0 WHEN 'done' THEN 1 ELSE 2 END ASC,
             CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
             CASE WHEN due_at_ms IS NULL THEN 1 ELSE 0 END ASC,
             due_at_ms ASC,
             updated_at_ms DESC
           LIMIT ?`,
        )
        .all(...params, limit) as Array<Record<string, unknown>>;

      const summary = querySummarySql(db, nowMs, query.scope);
      db.exec("COMMIT");
      return {
        items: itemRows.map(rowToItem),
        summary,
      };
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
    }
  }
}
