/**
 * @prism-shadow/ema - Personal Agent Memo, Todo & Bookmark Contracts
 *
 * Scoped personal assistant storage so an EMA companion can naturally capture todos,
 * reminders, notes, and bookmarks during daily chat without leaking private items
 * into group channels.
 */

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
