import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EmaPersonalMemoStore,
  StaleCognitiveStateError,
  loadOrCreateCognitiveState,
  readCognitiveState,
  mutateCognitiveStateAtomic,
  parseDueExpression,
  readPersonalMemoSnapshot,
  saveCognitiveState,
  saveCognitiveStateIfUnchanged,
} from "../src/index.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-memo-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("EmaPersonalMemoStore & scoped personal agent operations (sol-reviewed)", () => {
  it("supports todo/memo/bookmark CRUD, priority+due sorting, SQL aggregate summary, and 0600 permissions inside wide dirs", () => {
    const dir = makeTmpDir();
    if (process.platform !== "win32") {
      fs.chmodSync(dir, 0o755);
    }
    const dbPath = path.join(dir, "personal-memo.sqlite");
    const now = Date.UTC(2026, 11, 7, 10, 0, 0);
    const store = new EmaPersonalMemoStore(dbPath, { now: () => now });

    if (process.platform !== "win32") {
      expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
    }

    const normalItem = store.addItem({
      kind: "todo",
      title: "买牛奶",
      tags: ["Life", "Shopping"],
      priority: "normal",
      dueAtMs: now + 3_600_000,
      scope: "qqbot:c2c:owner",
    });
    const urgentOverdue = store.addItem({
      kind: "todo",
      title: "交季度报告",
      content: "补齐 Q4 指标图表",
      tags: ["work", 'a"b', "x,y"],
      priority: "high",
      dueAtMs: now - 60_000,
      scope: "qqbot:c2c:owner",
    });
    const bookmark = store.addItem({
      kind: "bookmark",
      title: "RFC-0009 记忆模型笔记",
      content: "https://example.com/rfc-0009",
      tags: ["ema", "research"],
      scope: "qqbot:c2c:owner",
    });

    const openList = store.listItems({ status: "open", scope: "qqbot:c2c:owner" });
    expect(openList.map((i) => i.id)).toEqual([urgentOverdue.id, normalItem.id, bookmark.id]);

    // Exact json_each tag match handles quotes and commas cleanly
    expect(store.listItems({ tag: 'a"b', scope: "qqbot:c2c:owner" }).map((i) => i.id)).toEqual([
      urgentOverdue.id,
    ]);
    expect(store.listItems({ tag: "x,y", scope: "qqbot:c2c:owner" }).map((i) => i.id)).toEqual([
      urgentOverdue.id,
    ]);
    expect(store.listItems({ tag: "x", scope: "qqbot:c2c:owner" })).toHaveLength(0);

    const summary = store.getSummary({ scope: "qqbot:c2c:owner", nowMs: now });
    expect(summary).toEqual({
      total: 3,
      openTodos: 2,
      doneTodos: 0,
      memos: 0,
      bookmarks: 1,
      overdueTodos: 1,
    });

    const completed = store.completeItem(urgentOverdue.id, "qqbot:c2c:owner");
    expect(completed?.status).toBe("done");
    expect(completed?.completedAtMs).toBe(now);

    const updated = store.updateItem(
      normalItem.id,
      { title: "买全脂牛奶", priority: "high", tags: ["life", "milk"] },
      "qqbot:c2c:owner",
    );
    expect(updated?.title).toBe("买全脂牛奶");
    expect(updated?.tags).toEqual(["life", "milk"]);

    expect(store.deleteItem(bookmark.id, "qqbot:c2c:owner")).toBe(true);
    expect(store.getItem(bookmark.id, "qqbot:c2c:owner")).toBeNull();

    store.dispose();
  });

  it("enforces SQL-level WHERE id=? AND scope=? (no existence oracle), escapes LIKE wildcards, and rejects symlinks", () => {
    const dir = makeTmpDir();
    const missingPath = path.join(dir, "does-not-exist.sqlite");
    const emptySnap = readPersonalMemoSnapshot(missingPath);
    expect(emptySnap.items).toEqual([]);
    expect(fs.existsSync(missingPath)).toBe(false);

    const dbPath = path.join(dir, "scoped.sqlite");
    const store = new EmaPersonalMemoStore(dbPath);
    const priv = store.addItem({
      kind: "memo",
      title: "100% 机密密码提示_v1",
      content: "仅私聊可见",
      scope: "qqbot:c2c:owner",
    });
    store.addItem({
      kind: "memo",
      title: "普通群聊通知",
      content: "大家周五聚餐",
      scope: "qqbot:group:g1",
    });

    // Cross-scope read/update/delete MUST return null/false identically to nonexistent ID
    expect(store.getItem(priv.id, "qqbot:group:g1")).toBeNull();
    expect(store.completeItem(priv.id, "qqbot:group:g1")).toBeNull();
    expect(store.deleteItem(priv.id, "qqbot:group:g1")).toBe(false);
    expect(store.getItem(priv.id, "qqbot:c2c:owner")?.status).toBe("open");

    // Escaped LIKE search: literal `%` matches ONLY literal `%`
    const pctHits = store.listItems({ query: "100%", scope: "qqbot:c2c:owner" });
    expect(pctHits).toHaveLength(1);
    expect(pctHits[0].id).toBe(priv.id);

    const snap = readPersonalMemoSnapshot(dbPath, { scope: "qqbot:group:g1" });
    expect(snap.items).toHaveLength(1);
    expect(snap.items[0].title).toBe("普通群聊通知");

    store.dispose();

    // Symlink DB path MUST be rejected
    const symPath = path.join(dir, "link.sqlite");
    fs.symlinkSync(dbPath, symPath);
    expect(() => new EmaPersonalMemoStore(symPath)).toThrow(/symlink/i);
    expect(() => readPersonalMemoSnapshot(symPath)).toThrow(/symlink/i);
  });

  it("requires explicit timezone in ISO-8601 due dates and parses relative offsets", () => {
    const base = Date.UTC(2026, 11, 7, 12, 0, 0);
    expect(parseDueExpression("+30m", base)).toBe(base + 30 * 60_000);
    expect(parseDueExpression("+2h", base)).toBe(base + 2 * 3_600_000);
    expect(parseDueExpression("+3d", base)).toBe(base + 3 * 86_400_000);
    expect(parseDueExpression("+1w", base)).toBe(base + 7 * 86_400_000);
    expect(parseDueExpression("2026-12-08T09:00:00+08:00", base)).toBe(
      Date.parse("2026-12-08T09:00:00+08:00"),
    );
    expect(() => parseDueExpression("2026-12-08T09:00:00", base)).toThrow(/timezone/i);
    expect(() => parseDueExpression("not-a-date", base)).toThrow(/Invalid due/i);
  });

  it("blocks stale background D_1 commit after concurrent human ArchiveView edit via cross-process CAS", () => {
    const dir = makeTmpDir();
    const statePath = path.join(dir, "cognitive-state.json");
    const initial = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_cas",
      companionName: "鱼鱼",
    });
    initial.memoryIndex.push({
      sceneId: "s1",
      order: 1,
      chapter: "live",
      title: "旧标题",
      setting: "dm",
      summary: "旧摘要",
      innerOSArc: "",
      keyFacts: ["旧事实"],
      archiveRef: "cold://1",
    });
    saveCognitiveState(statePath, initial);
    const snapshotRev = initial.updatedAt;

    // Simulate human ArchiveView edit while D_1 was computing off snapshotRev
    const { state: edited } = mutateCognitiveStateAtomic(statePath, initial, (latest) => ({
      nextState: {
        ...latest,
        memoryIndex: latest.memoryIndex.map((m) =>
          m.sceneId === "s1" ? { ...m, title: "人工纠偏标题" } : m,
        ),
      },
      result: true,
    }));
    expect(edited.updatedAt).not.toBe(snapshotRev);

    // Stale D_1 attempting to commit off snapshotRev MUST throw StaleCognitiveStateError!
    expect(() =>
      saveCognitiveStateIfUnchanged(statePath, { ...initial, memoryIndex: [] }, snapshotRev),
    ).toThrow(StaleCognitiveStateError);

    // Human edit remains intact on disk!
    expect(readCognitiveState(statePath)?.memoryIndex[0].title).toBe("人工纠偏标题");
    expect(fs.existsSync(statePath)).toBe(false);
  });
});
