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
import { archiveScenes, verbatimScenes } from "./verbatim.js";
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

/** Only the writer may create files or install the cold archive schema. */
export function appendColdArchiveRecord(
  archiveDbPath: string,
  entry: Omit<ColdArchiveEntry, "archivedAt">,
): string {
  const archivedAt = new Date().toISOString();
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
      BEGIN IMMEDIATE;
    `);
    try {
      db.prepare(`
        INSERT INTO cold_archive_scenes (archive_id, scene_id, title, setting, archived_at, items_json)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(scene_id) DO UPDATE SET
          archive_id = excluded.archive_id,
          title = excluded.title,
          setting = excluded.setting,
          archived_at = excluded.archived_at,
          items_json = excluded.items_json
      `).run(entry.archiveId, entry.sceneId, entry.title, entry.setting, archivedAt, JSON.stringify(entry.items));

      const upsertItem = db.prepare(`
        INSERT OR REPLACE INTO cold_archive_items (
          turn_id, scene_id, turn_index_in_scene, input_text, committed_os, action_text, archived_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of entry.items) {
        upsertItem.run(item.turnId, entry.sceneId, item.turnIndexInScene, item.inputText,
          item.committedOS ?? "", item.gtActionText ?? "", archivedAt);
      }
      db.exec("COMMIT");
      return `archive://L0/${entry.sceneId}`;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.close();
  }
}

function inspect<T>(file: string, read: (db: DatabaseSync) => T): T | undefined {
  if (file === ":memory:" || !fs.existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function sceneCount(db: DatabaseSync) {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM cold_archive_scenes").get()?.n ?? 0);
}

export function countColdArchiveScenes(archiveDbPath: string): number {
  try { return inspect(archiveDbPath, sceneCount) ?? 0; }
  catch { return 0; }
}

export function readColdArchiveRecords(archiveDbPath: string, sceneIdFilter?: string): ColdArchiveEntry[] {
  return inspect(archiveDbPath, db => {
    // An empty legacy file has no scenes. Reading it must not install a schema.
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='cold_archive_scenes' AND type='table'").get()) return [];
    return [...archiveScenes(db, sceneIdFilter || undefined)];
  }) ?? [];
}

/** Backups count all scenes but only decode the bounded prefix, in storage order. */
export function readColdArchiveRecordsBounded(
  archiveDbPath: string,
  options?: { maxScenes?: number; maxBytes?: number },
): { records: ColdArchiveEntry[]; totalCount: number; truncated: boolean } {
  return inspect(archiveDbPath, db => {
    const totalCount = sceneCount(db);
    const limit = Math.max(1, Math.min(500, options?.maxScenes ?? 500));
    const remaining = Math.max(1024, Math.min(4 * 1024 * 1024, options?.maxBytes ?? 3 * 1024 * 1024));
    const window = { limit, remaining, truncated: totalCount > limit };
    const records = [...archiveScenes(db, undefined, window)];
    return { records, totalCount, truncated: window.truncated };
  }) ?? { records: [], totalCount: 0, truncated: false };
}

/**
 * Strictly read-only verbatim cold-archive dereference for a single `sceneId` (RFC-0009 `r_k = retrieve`).
 * Opens `cold-archive.sqlite` read-only (SQLite may acquire shared WAL locks),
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
  for (const scene of verbatimScenes(archiveDbPath, cleanId)) return scene;
  return null;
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
  const raw = readState(file);
  if (!raw) return;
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

function readState(file: string): CompanionCognitiveState | undefined {
  if (!fs.existsSync(file)) return;
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new SyntaxError("Invalid cognitive state");
  return state;
}

function cursors(state: CompanionCognitiveState) {
  const value = state.sessionTurnCursors;
  return value && typeof value === "object" ? value : {};
}

export function loadOrCreateCognitiveState(options: {
  statePath: string;
  agentId: string;
  companionName?: string;
  protagonistName?: string;
  initialPersonality?: CompanionPersonality;
}): CompanionCognitiveState {
  const { statePath, agentId } = options;
  const raw = readState(statePath);
  const protagonistName = raw?.protagonistName || options.protagonistName || "Owner";
  const template = raw ? raw.personality : options.initialPersonality;
  const name = template?.name || options.companionName || agentId;
  const personality = raw ? raw.personality : structuredClone(
    template || createInitialPersonalityTemplate({ name, protagonistName })
  );
  const state: CompanionCognitiveState = {
    schemaVersion: "1.0.0",
    agentId: raw?.agentId || agentId,
    protagonistName,
    personality,
    anchorPersonality: raw?.anchorPersonality || structuredClone(personality),
    compressionPrompt: raw?.compressionPrompt || createDefaultCompressionPrompt(name, protagonistName),
    ...(raw ? archiveIndices(raw) : { memoryIndex: [], l1MemoryIndex: [] }),
    sessionTurnCursors: raw ? cursors(raw) : {},
    dreamedSceneIds: Array.isArray(raw?.dreamedSceneIds) ? raw.dreamedSceneIds : [],
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
  if (raw) {
    state.anchorBenchmarkScenes = Array.isArray(raw.anchorBenchmarkScenes) ? raw.anchorBenchmarkScenes : undefined;
    state.relationshipPlaybook = Array.isArray(raw.relationshipPlaybook) ? raw.relationshipPlaybook : undefined;
    state.softThreads = Array.isArray(raw.softThreads) ? raw.softThreads : undefined;
    state.commonGround = raw.commonGround && typeof raw.commonGround === "object" ? raw.commonGround : undefined;
  }
  return state;
}

export class StaleCognitiveStateError extends Error {
  constructor(message = "[EMA Cognitive State] Concurrent state modification detected (stale revision).") {
    super(message);
    this.name = "StaleCognitiveStateError";
  }
}

function lockState(file: string) {
  const deadline = Date.now() + 5000;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      return fs.openSync(file, "wx", 0o600);
    } catch (err: any) {
      if (err?.code !== "EEXIST") throw err;
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      if (Date.now() - stat.mtimeMs > 30_000) {
        fs.rmSync(file, { force: true });
        continue;
      }
      if (Date.now() >= deadline) throw Error(`[EMA Cognitive State] Timed out acquiring lock on ${file}`);
      Atomics.wait(wait, 0, 0, 5);
    }
  }
}

function replaceState(file: string, state: CompanionCognitiveState) {
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(state, null, 2), "utf8");
      try { fs.fsyncSync(fd); } catch { /* Some virtual filesystems cannot fsync. */ }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw err;
  }
}

type State = CompanionCognitiveState;

/** Decide and commit against the very same on-disk revision while holding the writer lock. */
function commit<T>(statePath: string, update: (disk?: State) => { nextState: State; result: T }, restore = false) {
  const file = path.resolve(statePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = file + ".lock";
  const fd = lockState(lock);
  try {
    fs.writeFileSync(fd, `${process.pid}\n${Date.now()}\n`, "utf8");
    let disk;
    try { disk = readState(file); }
    catch (err) {
      // Only an unconditional replacement may recover from a malformed JSON file.
      if (!restore || !(err instanceof SyntaxError)) throw err;
    }
    const revision = disk?.updatedAt;
    const { nextState: state, result } = update(disk);
    // A third save in the same millisecond must not resurrect the first revision.
    const previous = Date.parse(revision ?? state.updatedAt);
    state.updatedAt = new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
    replaceState(file, state);
    return { state, result };
  } finally {
    try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(lock); } catch {}
  }
}

export function saveCognitiveState(statePath: string, state: State): void {
  commit(statePath, () => ({ nextState: state, result: undefined }), true);
}

export function saveCognitiveStateIfUnchanged(statePath: string, state: State, expectedUpdatedAt: string): void {
  commit(statePath, disk => {
    if (typeof disk?.updatedAt === "string" && disk.updatedAt !== expectedUpdatedAt) {
      throw new StaleCognitiveStateError(
        `[EMA Cognitive State] Disk revision (${disk.updatedAt}) != expected (${expectedUpdatedAt}).`,
      );
    }
    return { nextState: state, result: undefined };
  });
}

export function mutateCognitiveStateAtomic<T>(
  statePath: string,
  fallbackState: State,
  mutator: (latest: State) => { nextState: State; result: T },
): { state: State; result: T } {
  return commit(statePath, disk => mutator(disk?.personality
    ? { ...fallbackState, ...disk, ...archiveIndices(disk), sessionTurnCursors: cursors(disk) }
    : fallbackState));
}
