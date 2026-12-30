/** One SQLite owner per cold archive. The old JSON is input only until the first state commit. */
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  archiveScenes, checkHeader, checkIndex, coldArchive, layout, legacyItems, legacyScenes, openArchive,
  regular, storedState, verbatimScenes, type ChooseScenes,
} from "./verbatim.js";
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
type RecordInput = Omit<ColdArchiveEntry, "archivedAt"> & { archivedAt?:string };
type State = CompanionCognitiveState;
type Limits = {maxScenes?:number; maxBytes?:number; maxStateBytes?:number};

export { coldArchive };

type Location = {statePath:string; archiveDbPath?:string};
function address(location:string|Location) {
  const {statePath,archiveDbPath}=typeof location==="string" ? {statePath:location} : location;
  return {statePath,archiveDbPath:archiveDbPath ?? coldArchive(path.dirname(statePath)).archiveDbPath};
}

function inspect<T>(file:string, read:(db:DatabaseSync|undefined)=>T):T {
  const db=openArchive(file);
  try { return read(db); }
  finally { db?.close(); }
}

function write<T>(file:string, change:(db:DatabaseSync)=>T) {
  const db=openArchive(file,true)!;
  try {
    const result=change(db);
    db.exec("COMMIT");
    return result;
  } finally { db.close(); } // Closing an uncommitted transaction rolls it back.
}

/** Only the first state commit takes ownership. Rename in-place, never recopy the original turns. */
function prepareArchive(db:DatabaseSync, claim:boolean) {
  const {stored,scenes,items,body}=layout(db);
  if (stored) return "turns_json";
  if (!scenes) {
    db.exec(`CREATE TABLE cold_archive_scenes(
      archive_id TEXT PRIMARY KEY, scene_id TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      setting TEXT NOT NULL, archived_at TEXT NOT NULL, items_json TEXT)`);
    if (items) db.exec(`INSERT INTO cold_archive_scenes(archive_id,scene_id,title,setting,archived_at,items_json)
      SELECT archive_id,scene_id,title,setting,archived_at,${legacyItems(db)} FROM (${legacyScenes}) s ORDER BY s.rowid`);
  } else if (!body) {
    if (!items) throw Error("Missing archive turns");
    db.exec(`ALTER TABLE cold_archive_scenes ADD COLUMN items_json TEXT;
      UPDATE cold_archive_scenes AS s SET items_json=${legacyItems(db)}`);
  }
  if (!claim) return "items_json";
  db.exec(`ALTER TABLE cold_archive_scenes RENAME COLUMN items_json TO turns_json;
    CREATE TABLE cognitive_state(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,scenes INTEGER NOT NULL,epochs INTEGER NOT NULL);
    CREATE TABLE cognitive_index(level INTEGER NOT NULL,pos INTEGER NOT NULL,body TEXT NOT NULL,
      PRIMARY KEY(level,pos)) WITHOUT ROWID;
    PRAGMA user_version=1;`);
  return "turns_json";
}

function putRecords(db:DatabaseSync, body:string, records:readonly RecordInput[]) {
  if (!records.length) return;
  const put=db.prepare(`INSERT INTO cold_archive_scenes(archive_id,scene_id,title,setting,archived_at,${body})
    VALUES(?,?,?,?,?,?) ON CONFLICT(scene_id) DO NOTHING`);
  for (const record of records) {
    const {archiveId,sceneId,title,setting,archivedAt,items}=record;
    if (!Array.isArray(items)) throw Error("Invalid archive turns");
    const json=JSON.stringify(items);
    if (put.run(archiveId,sceneId,title,setting,archivedAt ?? new Date().toISOString(),json).changes) continue;
    // A previous interrupted writer can have already appended this same record.
    const prior=db.prepare(`SELECT 1 FROM cold_archive_scenes WHERE scene_id=? AND ${body}=?`).get(sceneId,json);
    if (!prior) throw Error("Conflicting archive turns");
  }
}

export function appendColdArchiveRecord(archiveDbPath:string, entry:RecordInput): string {
  write(archiveDbPath,db=>putRecords(db,prepareArchive(db,false),[entry]));
  return `archive://L0/${entry.sceneId}`;
}

function sceneCount(db:DatabaseSync) {
  const {scenes,items}=layout(db);
  if (!scenes && !items) return 0;
  const table=scenes ? "cold_archive_scenes" : "("+legacyScenes+")";
  return Number(db.prepare("SELECT COUNT(*) AS n FROM "+table).get()?.n);
}

export function countColdArchiveScenes(archiveDbPath:string): number {
  return inspect(archiveDbPath,db=>db ? sceneCount(db) : 0);
}

export function readColdArchiveRecords(archiveDbPath:string, sceneIdFilter?:string|ChooseScenes):ColdArchiveEntry[] {
  return inspect(archiveDbPath,db=>db ? [...archiveScenes(db,sceneIdFilter || undefined)] : []);
}

function bounded(db:DatabaseSync|undefined, options:Limits) {
  if (!db || options.maxScenes===0) return {records:[] as ColdArchiveEntry[],totalCount:0,truncated:false};
  const totalCount=sceneCount(db);
  const limit=Math.max(1,Math.min(500,options.maxScenes ?? 500));
  const remaining=Math.max(1,Math.min(4*1024*1024,options.maxBytes ?? 3*1024*1024));
  const window={limit,remaining,truncated:totalCount>limit};
  const records=[...archiveScenes(db,undefined,window)];
  return {records,totalCount,truncated:window.truncated};
}

export function readColdArchiveRecordsBounded(archiveDbPath:string, options:Limits={}) {
  return inspect(archiveDbPath,db=>bounded(db,options));
}

function stateAt(db:DatabaseSync|undefined, file:string, limit?:number, prior?:string[][]):State|undefined {
  const current=db && storedState(db,undefined,limit,prior);
  if (current) return current;
  const stat=regular(file);
  if (!stat) return;
  if (limit!==undefined && stat.size>limit) throw new RangeError("Cognitive state exceeds byte limit");
  const fd=fs.openSync(file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const actual=fs.fstatSync(fd);
    if (actual.dev!==stat.dev || actual.ino!==stat.ino || actual.size!==stat.size || actual.nlink!==1)
      throw Error("Legacy cognitive state changed");
    const state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(fs.readFileSync(fd)));
    if (!state || typeof state!=="object" || Array.isArray(state) ||
        (state.memoryIndex!==undefined && !Array.isArray(state.memoryIndex)) ||
        (state.l1MemoryIndex!==undefined && !Array.isArray(state.l1MemoryIndex))) throw new SyntaxError("Invalid cognitive state");
    return state;
  } finally { fs.closeSync(fd); }
}

export function readCognitiveState(location:string|Location) {
  const {statePath,archiveDbPath}=address(location);
  return inspect(archiveDbPath,db=>stateAt(db,statePath));
}

export function readArchiveSnapshot(personaDir:string, options:Limits={}) {
  const {statePath,archiveDbPath}=coldArchive(personaDir);
  return inspect(archiveDbPath,db=>({
    state:stateAt(db,statePath,options.maxStateBytes), ...bounded(db,options),
  }));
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
  const raw = readCognitiveState(coldArchive(personaDir));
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

function cursors(state: CompanionCognitiveState) {
  return state.sessionTurnCursors ?? {};
}

export function loadOrCreateCognitiveState(options: Location & {
  agentId: string;
  companionName?: string;
  protagonistName?: string;
  initialPersonality?: CompanionPersonality;
}): CompanionCognitiveState {
  const { agentId } = options;
  const raw = readCognitiveState(options);
  const protagonistName = raw?.protagonistName || options.protagonistName || "Owner";
  const template = raw ? raw.personality : options.initialPersonality;
  const name = template?.name || options.companionName || agentId;
  const personality = raw?.personality ?? structuredClone(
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

type Change<T> = {nextState:State;result:T;records?:readonly RecordInput[]};

/** Resolve the revision, write only changed index rows and advance the cursor in this same transaction. */
function commit<T>(location:string|Location, update:(disk?:State)=>Change<T>) {
  const {statePath,archiveDbPath}=address(location);
  const saved=write(archiveDbPath,db=>{
    const prior:string[][]=[[],[]];
    const disk=stateAt(db,statePath,undefined,prior);
    const revision=disk?.updatedAt, owner=disk?.agentId;
    const {nextState:state,result,records=[]}=update(disk);
    if (!state.agentId || (owner && owner!==state.agentId)) throw Error("Cognitive state belongs to another actor");
    const previous=Date.parse(revision ?? state.updatedAt);
    const updatedAt=new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous+1 : 0)).toISOString();
    const {memoryIndex,l1MemoryIndex,...meta}=state;
    checkHeader({...meta,updatedAt});
    putRecords(db,prepareArchive(db,true),records);
    const upsert=db.prepare(`INSERT INTO cognitive_index(level,pos,body) VALUES(?,?,?)
      ON CONFLICT(level,pos) DO UPDATE SET body=excluded.body`);
    const prune=db.prepare("DELETE FROM cognitive_index WHERE level=? AND pos>=?");
    for (const [level,index] of [memoryIndex,l1MemoryIndex].entries()) {
      for (const [pos,item] of index.entries()) {
        checkIndex(level,item);
        const body=JSON.stringify(item);
        if (body!==prior[level][pos]) upsert.run(level,pos,body);
      }
      if (index.length<prior[level].length) prune.run(level,index.length);
    }
    db.prepare(`INSERT INTO cognitive_state(id,body,scenes,epochs) VALUES(1,?,?,?)
      ON CONFLICT(id) DO UPDATE SET body=excluded.body,scenes=excluded.scenes,epochs=excluded.epochs`)
      .run(JSON.stringify({...meta,updatedAt}),memoryIndex.length,l1MemoryIndex.length);
    return {state,result,updatedAt};
  });
  saved.state.updatedAt=saved.updatedAt;
  return {state:saved.state,result:saved.result};
}

export function saveCognitiveState(location:string|Location, state:State, records?:readonly RecordInput[]):void {
  commit(location,()=>({nextState:state,result:undefined,records}));
}

export function saveCognitiveStateIfUnchanged(location:string|Location,state:State,expectedUpdatedAt:string,
  records?:readonly RecordInput[]):void {
  commit(location,disk=>{
    if (typeof disk?.updatedAt==="string" && disk.updatedAt!==expectedUpdatedAt) throw new StaleCognitiveStateError();
    return {nextState:state,result:undefined,records};
  });
}

export function mutateCognitiveStateAtomic<T>(location:string|Location,fallbackState:State,
  mutator:(latest:State)=>Change<T>):{state:State;result:T} {
  return commit(location,disk=>{
    if (disk?.agentId && fallbackState.agentId!==disk.agentId) throw Error("Cognitive state belongs to another actor");
    return mutator(disk
      ? {...fallbackState,...disk,agentId:fallbackState.agentId,...archiveIndices(disk),sessionTurnCursors:cursors(disk)}
      : structuredClone(fallbackState));
  });
}
