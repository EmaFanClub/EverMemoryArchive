/**
 * @prism-shadow/ema - Cold Archive SQLite Store & Cognitive State Persistence (RFC-0006 / RFC-0007)
 *
 * Manages:
 * - Persistent SQLite cold memory archive (`archiveRef`) for raw compacted turns (`cold_archive_scenes`, `cold_archive_items`)
 * - Atomic loading and saving of `CompanionCognitiveState` (`ema-state.json`)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  CompanionCognitiveState,
  CompanionPersonality,
  EpochMemoryIndexItem,
  MemoryItem,
  SceneMemoryIndexItem,
} from "../cognition/types.js";
import {
  createDefaultCompressionPrompt,
  createInitialPersonalityTemplate,
} from "../cognition/persona-mutator.js";

export interface ColdArchiveEntry {
  archiveId: string;
  sceneId: string;
  title: string;
  setting: string;
  archivedAt: string;
  items: MemoryItem[];
}

function openColdArchiveDb(archiveDbPath: string): DatabaseSync {
  if (archiveDbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(archiveDbPath), { recursive: true });
  }
  const db = new DatabaseSync(archiveDbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS cold_archive_scenes (
        archive_id TEXT PRIMARY KEY,
        scene_id TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        setting TEXT NOT NULL,
        archived_at TEXT NOT NULL,
        items_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cold_archive_items (
        turn_id TEXT PRIMARY KEY,
        scene_id TEXT NOT NULL,
        turn_index_in_scene INTEGER NOT NULL,
        input_text TEXT NOT NULL,
        committed_os TEXT NOT NULL,
        action_text TEXT NOT NULL,
        archived_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cold_archive_items_scene_id
        ON cold_archive_items(scene_id, turn_index_in_scene);
    `);
  } catch (err) {
    try {
      db.close();
    } catch {}
    throw err;
  }
  return db;
}

/**
 * Lightweight read-only count of archived scenes without deserializing `items_json` or creating a DB file.
 */
export function countColdArchiveScenes(archiveDbPath: string): number {
  if (archiveDbPath === ":memory:" || !fs.existsSync(archiveDbPath)) {
    return 0;
  }
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(archiveDbPath, { readOnly: true });
    const row = db.prepare(`SELECT COUNT(*) AS cnt FROM cold_archive_scenes`).get() as
      | { cnt?: number }
      | undefined;
    return Number(row?.cnt ?? 0);
  } catch {
    return 0;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

/**
 * Persists a compacted scene's raw `MemoryItem[]` trajectory into the SQLite cold memory archive
 * and returns a stable logical `archiveRef` pointer (`archive://L0/<sceneId>`).
 */
export function appendColdArchiveRecord(
  archiveDbPath: string,
  entry: Omit<ColdArchiveEntry, "archivedAt">,
): string {
  const archivedAt = new Date().toISOString();
  const db = openColdArchiveDb(archiveDbPath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const upsertScene = db.prepare(`
        INSERT INTO cold_archive_scenes (
          archive_id, scene_id, title, setting, archived_at, items_json
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(scene_id) DO UPDATE SET
          archive_id = excluded.archive_id,
          title = excluded.title,
          setting = excluded.setting,
          archived_at = excluded.archived_at,
          items_json = excluded.items_json
      `);
      upsertScene.run(
        entry.archiveId,
        entry.sceneId,
        entry.title,
        entry.setting,
        archivedAt,
        JSON.stringify(entry.items),
      );

      const upsertItem = db.prepare(`
        INSERT OR REPLACE INTO cold_archive_items (
          turn_id, scene_id, turn_index_in_scene, input_text, committed_os, action_text, archived_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of entry.items) {
        upsertItem.run(
          item.turnId,
          entry.sceneId,
          item.turnIndexInScene,
          item.inputText,
          item.committedOS ?? "",
          item.gtActionText ?? "",
          archivedAt,
        );
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.close();
  }
  return `archive://L0/${entry.sceneId}`;
}

/**
 * Reads archived scene trajectories from the SQLite cold memory archive.
 */
export function readColdArchiveRecords(
  archiveDbPath: string,
  sceneIdFilter?: string,
): ColdArchiveEntry[] {
  if (archiveDbPath !== ":memory:" && !fs.existsSync(archiveDbPath)) {
    return [];
  }
  const db = openColdArchiveDb(archiveDbPath);
  try {
    const rows = sceneIdFilter
      ? (db
          .prepare(
            `SELECT archive_id, scene_id, title, setting, archived_at, items_json
             FROM cold_archive_scenes
             WHERE scene_id = ?
             ORDER BY rowid ASC`,
          )
          .all(sceneIdFilter) as Array<{
          archive_id: string;
          scene_id: string;
          title: string;
          setting: string;
          archived_at: string;
          items_json: string;
        }>)
      : (db
          .prepare(
            `SELECT archive_id, scene_id, title, setting, archived_at, items_json
             FROM cold_archive_scenes
             ORDER BY rowid ASC`,
          )
          .all() as Array<{
          archive_id: string;
          scene_id: string;
          title: string;
          setting: string;
          archived_at: string;
          items_json: string;
        }>);

    const entries: ColdArchiveEntry[] = [];
    for (const row of rows) {
      try {
        entries.push({
          archiveId: row.archive_id,
          sceneId: row.scene_id,
          title: row.title,
          setting: row.setting,
          archivedAt: row.archived_at,
          items: JSON.parse(row.items_json) as MemoryItem[],
        });
      } catch {
        // skip malformed entry
      }
    }
    return entries;
  } finally {
    db.close();
  }
}

/**
 * Read-only bounded cold-archive reader for backup exports: opens SQLite `{ readOnly: true }`,
 * applies SQL `LIMIT` and raw-column byte budget BEFORE calling `JSON.parse` so large archives
 * cannot cause unbounded memory allocation during export.
 */
export function readColdArchiveRecordsBounded(
  archiveDbPath: string,
  options?: { maxScenes?: number; maxBytes?: number },
): { records: ColdArchiveEntry[]; totalCount: number; truncated: boolean } {
  if (archiveDbPath !== ":memory:" && !fs.existsSync(archiveDbPath)) {
    return { records: [], totalCount: 0, truncated: false };
  }
  const maxScenes = Math.max(1, Math.min(500, options?.maxScenes ?? 500));
  const maxBytes = Math.max(1024, Math.min(4 * 1024 * 1024, options?.maxBytes ?? 3 * 1024 * 1024));
  const db = new DatabaseSync(archiveDbPath, { readOnly: true });
  try {
    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM cold_archive_scenes`)
      .get() as { cnt: number };
    const totalCount = Number(countRow?.cnt ?? 0);
    const rows = db
      .prepare(
        `SELECT archive_id, scene_id, title, setting, archived_at, items_json,
                length(CAST(items_json AS BLOB)) AS items_bytes
         FROM cold_archive_scenes
         ORDER BY rowid ASC
         LIMIT ?`,
      )
      .all(maxScenes) as Array<{
      archive_id: string;
      scene_id: string;
      title: string;
      setting: string;
      archived_at: string;
      items_json: string;
      items_bytes: number;
    }>;

    const records: ColdArchiveEntry[] = [];
    let usedBytes = 0;
    let truncated = totalCount > rows.length;
    for (const row of rows) {
      const estRowBytes =
        Number(row.items_bytes || 0) +
        Buffer.byteLength(row.archive_id + row.scene_id + row.title + row.setting + row.archived_at, "utf8") +
        128;
      if (usedBytes + estRowBytes > maxBytes) {
        truncated = true;
        break;
      }
      try {
        records.push({
          archiveId: row.archive_id,
          sceneId: row.scene_id,
          title: row.title,
          setting: row.setting,
          archivedAt: row.archived_at,
          items: JSON.parse(row.items_json) as MemoryItem[],
        });
        usedBytes += estRowBytes;
      } catch {
        // Skip malformed entry
      }
    }
    return { records, totalCount, truncated };
  } finally {
    db.close();
  }
}

/**
 * Strictly read-only verbatim cold-archive dereference for a single `sceneId` (RFC-0009 `r_k = retrieve`).
 * Opens `cold-archive.sqlite` in `{ readOnly: true }` mode, never mutates or creates files,
 * and returns the complete lossless turns sorted chronologically by `turnIndexInScene`, or `null`.
 */
export function readColdArchiveSceneVerbatim(
  archiveDbPath: string,
  sceneId: string,
): ColdArchiveEntry | null {
  const cleanId = typeof sceneId === "string" ? sceneId.trim() : "";
  if (!cleanId || cleanId.length > 200 || /[\r\n\0]/.test(cleanId)) {
    return null;
  }
  if (!archiveDbPath || (archiveDbPath !== ":memory:" && !fs.existsSync(archiveDbPath))) {
    return null;
  }
  const db = new DatabaseSync(archiveDbPath, { readOnly: true });
  try {
    const row = db
      .prepare(
        `SELECT archive_id, scene_id, title, setting, archived_at, items_json
         FROM cold_archive_scenes
         WHERE scene_id = ?
         LIMIT 1`,
      )
      .get(cleanId) as
      | {
          archive_id: string;
          scene_id: string;
          title: string;
          setting: string;
          archived_at: string;
          items_json: string;
        }
      | undefined;
    if (!row) return null;
    const parsed = JSON.parse(row.items_json) as MemoryItem[];
    const items = Array.isArray(parsed)
      ? [...parsed].sort((a, b) => (a.turnIndexInScene ?? 0) - (b.turnIndexInScene ?? 0))
      : [];
    return {
      archiveId: row.archive_id,
      sceneId: row.scene_id,
      title: row.title,
      setting: row.setting,
      archivedAt: row.archived_at,
      items,
    };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

type MemoryIndices = Pick<CompanionCognitiveState, "memoryIndex" | "l1MemoryIndex">;
type LegacyContext = Pick<CompanionCognitiveState, "commonGround" | "softThreads">;

function archiveIndices(raw: MemoryIndices) {
  return {
    memoryIndex: Array.isArray(raw.memoryIndex) ? raw.memoryIndex : [],
    l1MemoryIndex: Array.isArray(raw.l1MemoryIndex) ? raw.l1MemoryIndex : [],
  };
}

/** Read-only archive inspection. Foreground actors use the scoped sceneWindow instead. */
export function readArchiveIndex(personaDir: string) {
  const file = path.join(personaDir, "cognitive-state.json");
  if (!fs.existsSync(file)) return;
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as CompanionCognitiveState;
  return {
    ...archiveIndices(raw),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    commonGround: raw.commonGround,
    softThreads: raw.softThreads,
  };
}

/** Keep the archive API's L1 records, but expose only pointers for L0. */
export function listArchiveScenes(index?: MemoryIndices) {
  return {
    l1Epochs: index?.l1MemoryIndex ?? [],
    scenes: (index?.memoryIndex ?? []).map(({ sceneId, order, title, setting, scope, rolledUpIntoEpochId }) =>
      ({ sceneId, order, title, setting, scope, rolledUpIntoEpochId })),
  };
}

export function legacyMemoryContext(state?: LegacyContext) {
  const { explored, openDimensions } = state?.commonGround ?? {};
  return {
    commonGround: {
      explored: Array.isArray(explored) ? explored : [],
      openDimensions: Array.isArray(openDimensions) ? openDimensions : [],
    },
    softThreads: Array.isArray(state?.softThreads) ? state.softThreads : [],
  };
}

/**
 * Expands an L1 Epoch pointer (`epochId`) into its child L0 `SceneMemoryIndexItem[]` pointers
 * so the companion can navigate `L1 -> L0 -> cold-archive.sqlite` verbatim turns without RAG.
 */
export function resolveEpochChildScenes(
  state: MemoryIndices | undefined,
  epochId: string,
): { epoch: EpochMemoryIndexItem; childScenes: SceneMemoryIndexItem[] } | null {
  const cleanId = typeof epochId === "string" ? epochId.trim() : "";
  if (!cleanId || !state) return null;
  const epoch = (state.l1MemoryIndex || []).find((e) => e.epochId === cleanId);
  if (!epoch) return null;
  const childIdSet = new Set(epoch.sourceSceneIds || []);
  const childScenes = (state.memoryIndex || [])
    .filter((s) => childIdSet.has(s.sceneId) || s.rolledUpIntoEpochId === cleanId)
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  return { epoch, childScenes };
}

/**
 * Loads an existing `CompanionCognitiveState` from disk, or initializes a fresh one.
 */
export function loadOrCreateCognitiveState(options: {
  statePath: string;
  agentId: string;
  companionName?: string;
  protagonistName?: string;
  initialPersonality?: CompanionPersonality;
}): CompanionCognitiveState {
  const { statePath, agentId } = options;
  if (fs.existsSync(statePath)) {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8")) as CompanionCognitiveState;
    return {
      schemaVersion: "1.0.0",
      agentId: raw.agentId || agentId,
      protagonistName: raw.protagonistName || options.protagonistName || "Owner",
      personality: raw.personality,
      anchorPersonality: raw.anchorPersonality || structuredClone(raw.personality),
      compressionPrompt:
        raw.compressionPrompt ||
        createDefaultCompressionPrompt(
          raw.personality?.name || options.companionName || agentId,
          raw.protagonistName || options.protagonistName || "Owner",
        ),
      ...archiveIndices(raw),
      sessionTurnCursors:
        raw.sessionTurnCursors && typeof raw.sessionTurnCursors === "object"
          ? raw.sessionTurnCursors
          : {},
      dreamedSceneIds: Array.isArray(raw.dreamedSceneIds) ? raw.dreamedSceneIds : [],
      anchorBenchmarkScenes: Array.isArray(raw.anchorBenchmarkScenes)
        ? raw.anchorBenchmarkScenes
        : undefined,
      relationshipPlaybook: Array.isArray(raw.relationshipPlaybook)
        ? raw.relationshipPlaybook
        : undefined,
      softThreads: Array.isArray(raw.softThreads) ? raw.softThreads : undefined,
      commonGround:
        raw.commonGround && typeof raw.commonGround === "object" ? raw.commonGround : undefined,
      updatedAt: raw.updatedAt || new Date().toISOString(),
    };
  }

  const companionName =
    options.initialPersonality?.name || options.companionName || agentId;
  const protagonistName = options.protagonistName || "Owner";
  const personality =
    options.initialPersonality ||
    createInitialPersonalityTemplate({
      name: companionName,
      protagonistName,
    });

  return {
    schemaVersion: "1.0.0",
    agentId,
    protagonistName,
    personality: structuredClone(personality),
    anchorPersonality: structuredClone(personality),
    compressionPrompt: createDefaultCompressionPrompt(companionName, protagonistName),
    memoryIndex: [],
    l1MemoryIndex: [],
    sessionTurnCursors: {},
    dreamedSceneIds: [],
    updatedAt: new Date().toISOString(),
  };
}

export class StaleCognitiveStateError extends Error {
  constructor(message = "[EMA Cognitive State] Concurrent state modification detected (stale revision).") {
    super(message);
    this.name = "StaleCognitiveStateError";
  }
}

function withCognitiveStateLock<T>(statePath: string, fn: () => T): T {
  const resolved = path.resolve(statePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const lockPath = `${resolved}.lock`;
  const deadline = Date.now() + 5_000;
  const staleMs = 30_000;
  let lockFd: number | null = null;

  while (lockFd === null) {
    try {
      lockFd = fs.openSync(
        lockPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      fs.writeFileSync(lockFd, `${process.pid}\n${Date.now()}\n`, "utf8");
    } catch (err: any) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`[EMA Cognitive State] Timed out acquiring lock on ${resolved}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }

  try {
    return fn();
  } finally {
    try {
      if (lockFd !== null) fs.closeSync(lockFd);
    } catch {
      // Ignore close error
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore unlink error
    }
  }
}

function writeCognitiveStateUnlocked(statePath: string, state: CompanionCognitiveState): void {
  const resolved = path.resolve(statePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const fd = fs.openSync(
    tmpPath,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
    0o600,
  );
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(state, null, 2), "utf8");
      try {
        fs.fsyncSync(fd);
      } catch {
        // Ignore fsync failure on virtual FS
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {}
    throw err;
  }
}

function generateNextRevisionTimestamp(prevUpdatedAt?: string): string {
  const nowIso = new Date().toISOString();
  if (!prevUpdatedAt || nowIso !== prevUpdatedAt) {
    return nowIso;
  }
  // Guarantee strictly distinct monotonic ISO revision even within the same millisecond.
  const prevMs = Date.parse(prevUpdatedAt);
  return new Date((Number.isFinite(prevMs) ? prevMs : Date.now()) + 1).toISOString();
}

/**
 * Atomically saves `CompanionCognitiveState` to disk under cross-process lock (temp + fsync + rename).
 */
export function saveCognitiveState(
  statePath: string,
  state: CompanionCognitiveState,
): void {
  withCognitiveStateLock(statePath, () => {
    state.updatedAt = generateNextRevisionTimestamp(state.updatedAt);
    writeCognitiveStateUnlocked(statePath, state);
  });
}

/**
 * Compare-and-swap atomic save for `CompanionCognitiveState`: under the cross-process lock,
 * verifies the on-disk `updatedAt` still equals `expectedUpdatedAt` before overwriting.
 * Throws `StaleCognitiveStateError` if another writer (e.g. human ArchiveView edit or concurrent dream)
 * modified the file in the meantime.
 */
export function saveCognitiveStateIfUnchanged(
  statePath: string,
  state: CompanionCognitiveState,
  expectedUpdatedAt: string,
): void {
  withCognitiveStateLock(statePath, () => {
    if (fs.existsSync(statePath)) {
      const disk = JSON.parse(fs.readFileSync(statePath, "utf8")) as Partial<CompanionCognitiveState>;
      if (typeof disk.updatedAt === "string" && disk.updatedAt !== expectedUpdatedAt) {
        throw new StaleCognitiveStateError(
          `[EMA Cognitive State] Disk revision (${disk.updatedAt}) != expected (${expectedUpdatedAt}).`,
        );
      }
    }
    state.updatedAt = generateNextRevisionTimestamp(expectedUpdatedAt);
    writeCognitiveStateUnlocked(statePath, state);
  });
}

/**
 * Serialized read-modify-write mutation on `CompanionCognitiveState` under the shared cross-process
 * lock. Always re-reads the latest disk state inside the lock so neither ArchiveView edits nor
 * background D_0/D_1 commits can clobber each other.
 */
export function mutateCognitiveStateAtomic<T>(
  statePath: string,
  fallbackState: CompanionCognitiveState,
  mutator: (latest: CompanionCognitiveState) => { nextState: CompanionCognitiveState; result: T },
): { state: CompanionCognitiveState; result: T } {
  return withCognitiveStateLock(statePath, () => {
    let latest: CompanionCognitiveState = fallbackState;
    if (fs.existsSync(statePath)) {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as CompanionCognitiveState;
      if (parsed && typeof parsed === "object" && parsed.personality) {
        latest = {
          ...fallbackState,
          ...parsed,
          memoryIndex: Array.isArray(parsed.memoryIndex) ? parsed.memoryIndex : [],
          l1MemoryIndex: Array.isArray(parsed.l1MemoryIndex) ? parsed.l1MemoryIndex : [],
          sessionTurnCursors:
            parsed.sessionTurnCursors && typeof parsed.sessionTurnCursors === "object"
              ? parsed.sessionTurnCursors
              : {},
        };
      }
    }
    const { nextState, result } = mutator(latest);
    nextState.updatedAt = generateNextRevisionTimestamp(latest.updatedAt);
    writeCognitiveStateUnlocked(statePath, nextState);
    return { state: nextState, result };
  });
}
