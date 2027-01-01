import { join } from "node:path";
import { toAgentId } from "@prism-shadow/ema-penguin/paths.js";
import { coldArchive } from "@prism-shadow/ema-memory/archive/verbatim.js";
import {
  createDefaultCompressionPrompt,
  createInitialPersonalityTemplate,
  type CompanionPersonality, type CompressionPromptConfig,
} from "./personality.js";
import { archiveState, archivePosition, type Location, type MemoryState, type ColdArchiveEntry } from "@prism-shadow/ema-memory/archive/store.js";

export type ScriptLineType = "narration" | "dialogue" | "monologue";

export interface RawScriptLine {
  index: number;
  global_index: number;
  type: ScriptLineType;
  speaker: string | null;
  text: string;
  raw: string;
}

/**
 * A single training or replay turn bundle q_t = <Input_t, GT_Action_t>.
 */
export interface TurnBundle {
  /** Globally unique turn ID, e.g. "scene_01#turn-03" */
  id: string;
  /** Scene identifier */
  sceneId: string;
  /** 1-based turn index within the scene */
  turnIndexInScene: number;
  /** 1-based global turn index across the dataset D */
  globalTurnIndex: number;
  /** Non-target lines preceding this turn (narration + other speakers' lines) */
  inputLines: RawScriptLine[];
  /** Formatted Input_t string shown to the Student & Teacher */
  inputText: string;
  /** Consecutive target-character lines coalesced into this turn */
  gtActionLines: RawScriptLine[];
  /** Formatted Ground Truth Action_t^* (or synthesized dream target a_t^dream) */
  gtActionText: string;
  /** Explicit monologue lines if present in this turn */
  explicitOS: string | null;
}

/**
 * A scene window containing sequential TurnBundles for episodic training, replay, & compaction.
 */
export interface SceneWindow {
  sceneId: string;
  order: number;
  chapter: string;
  title: string;
  setting: string;
  isHScene: boolean;
  characters: string[];
  rawLineCount: number;
  turns: TurnBundle[];
  /** Lines appearing after the target character's final turn in the scene */
  trailingLines: RawScriptLine[];
  trailingText: string;
}

/**
 * Persistent cognitive state for an EMA companion agent (RFC-0004 ~ RFC-0007).
 */
export interface CompanionCognitiveState extends MemoryState {
  protagonistName: string;
  personality: CompanionPersonality;
  anchorPersonality: CompanionPersonality;
  compressionPrompt: CompressionPromptConfig;
  /** Optional anchor benchmark windows used as regression gate during dreaming */
  anchorBenchmarkScenes?: SceneWindow[];
}

export const {
  readCognitiveState, readArchiveSnapshot,
  saveCognitiveState, saveCognitiveStateIfUnchanged, mutateCognitiveStateAtomic,
} = archiveState<CompanionCognitiveState>();

/** Only a missing snapshot permits a fresh prefix. Do not migrate during inspection. */
export function readPersonaCognition(dir: string, agentId: string) {
  let state;
  try {
    state = readCognitiveState(coldArchive(dir));
  } catch {
    // Profile errors reach the workbench. Do not return decoder output or host paths.
    throw new Error("Cannot read the memory archive.");
  }
  if (!state) return null;
  if (state.agentId !== agentId || !state.personality?.name || !Array.isArray(state.memoryIndex)) {
    throw new Error("Cannot sync an inconsistent cognitive snapshot");
  }
  return projection(dir, agentId, state);
}

function projection(dir: string, agentId: string, state: CompanionCognitiveState) {
  return {
    agentId,
    personaTomlPath: join(dir, "persona.toml"),
    personality: state.personality,
    memoryIndex: state.memoryIndex,
    l1MemoryIndex: Array.isArray(state.l1MemoryIndex) ? state.l1MemoryIndex : [],
    protagonistName: state.protagonistName,
  };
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
    ...archivePosition(raw),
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

// A rejected edit must abort the transaction, not publish a fresh revision.
export class SceneError extends Error {
  constructor(readonly reason: "missing" | "invalid", message: string) { super(message); }
}

export function editSceneIndex(directory: string, id: string, sceneId: string, fields?: Record<string, unknown>) {
  // Whitelist only editable fields. Never spread an incoming record over provenance or scope.
  const patch: Partial<MemoryState["memoryIndex"][number]> = {};
  if (fields) {
    for (const key of ["title", "summary", "innerOSArc"] as const) {
      const value = fields[key];
      if (value === undefined) continue;
      if (typeof value !== "string") throw new SceneError("invalid", `${key} must be a string.`);
      patch[key] = value.trim();
    }
    const facts = fields.keyFacts;
    if (facts !== undefined) {
      if (!Array.isArray(facts) || facts.length > 20 ||
          facts.some(f => typeof f !== "string" || Array.from(f.trim()).length > 200))
        throw new SceneError("invalid", "keyFacts must be an array of at most 20 strings (<= 200 chars each).");
      patch.keyFacts = facts.map((fact: string) => fact.trim()).filter(Boolean);
    }
  }
  const location = coldArchive(directory), agentId = toAgentId(id);
  const stored = readCognitiveState(location);
  if (!stored) throw new SceneError("missing", "No cognitive state found for this persona.");
  // Fill missing defaults only for sparse pre-migration JSON.
  const fallback = stored.agentId && stored.personality && stored.protagonistName
    ? stored : loadOrCreateCognitiveState({ ...location, agentId, companionName: id });
  const { state } = mutateCognitiveStateAtomic(location, fallback, latest => {
    const memoryIndex = [...latest.memoryIndex];
    const i = memoryIndex.findIndex(m => m.sceneId === sceneId);
    if (i < 0) throw new SceneError("missing", `Memory scene "${sceneId}" not found.`);
    if (!fields) memoryIndex.splice(i, 1);
    else {
      const next = { ...memoryIndex[i], ...patch };
      if (!next.title || Array.from(next.title).length > 200)
        throw new SceneError("invalid", "title must be 1..200 characters.");
      if (!next.summary || Array.from(next.summary).length > 1500)
        throw new SceneError("invalid", "summary must be 1..1500 characters.");
      if (Array.from(next.innerOSArc).length > 300)
        throw new SceneError("invalid", "innerOSArc must be <= 300 characters.");
      memoryIndex[i] = next;
    }
    return { nextState: { ...latest, memoryIndex }, result: undefined };
  });
  return { ...projection(directory, agentId, state), updatedAt: state.updatedAt };
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === "object" && !Array.isArray(val));
}

const MAX_ARCHIVE_SCENES = 500;

// Export and restore must agree on which v1 indices can round-trip. Older
// snapshots may omit either level, but a damaged one must not turn into [].
function indexRows<K extends "sceneId" | "epochId">(raw: unknown, key: K) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new TypeError("Invalid memory index");
  if (raw.length > (key === "sceneId" ? 2000 : 200)) throw new RangeError("Memory index exceeds cap");
  const seen = new Set<string>();
  for (const row of raw) {
    if (!isPlainRecord(row) || typeof row.summary !== "string") throw new TypeError("Invalid index entry");
    const id = row[key];
    if (typeof id !== "string" || !id.trim() || seen.has(id.trim())) throw new TypeError("Invalid index ID");
    seen.add(id.trim());
  }
  return raw as Array<Record<K | "summary", string> & Record<string, unknown>>;
}

// Legacy v1 snapshots may have no archive or omit archivedAt. Do not silently
// discard malformed rows or let a second scene overwrite an earlier one.
type RestoreScene = Omit<ColdArchiveEntry, "archivedAt"> & { archivedAt?: string };

function portableScenes(raw: unknown): RestoreScene[] | undefined {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_ARCHIVE_SCENES) return;
  const scenes = new Set<string>(), archives = new Set<string>();
  const records: RestoreScene[] = [];
  for (const entry of raw) {
    if (!isPlainRecord(entry)) return;
    const archiveId = typeof entry.archiveId === "string" ? entry.archiveId.trim() : "";
    const sceneId = typeof entry.sceneId === "string" ? entry.sceneId.trim() : "";
    if (!archiveId || !sceneId || archives.has(archiveId) || scenes.has(sceneId)) return;
    if (!Array.isArray(entry.items) || !entry.items.every(item =>
      isPlainRecord(item) && typeof item.turnId === "string" && item.turnId.length > 0 &&
      Number.isSafeInteger(item.turnIndexInScene) && typeof item.inputText === "string"
    )) return;
    archives.add(archiveId);
    scenes.add(sceneId);
    records.push({
      archiveId, sceneId,
      title: typeof entry.title === "string" ? entry.title : sceneId,
      setting: typeof entry.setting === "string" ? entry.setting : "",
      ...(typeof entry.archivedAt === "string" ? { archivedAt: entry.archivedAt } : {}),
      items: entry.items as ColdArchiveEntry["items"],
    });
  }
  return records;
}

/** Portable v1 is not a running session. Keep both indices and optional scenes
 * at one revision, and never carry cursors, handles or other private state. */
export function readPortableState(directory: string, agentId: string, name: string, includeCold: boolean) {
  const { state, records, truncated, totalCount } = readArchiveSnapshot(directory, {
    maxScenes: includeCold ? MAX_ARCHIVE_SCENES : 0,
    maxBytes: 3 * 1024 * 1024, maxStateBytes: 2 * 1024 * 1024,
  });
  if (truncated) throw new RangeError("Archive exceeds portable snapshot limit");
  const scenes = portableScenes(records);
  if (!scenes || scenes.length !== totalCount) throw new Error("Incomplete archive");
  indexRows(state?.memoryIndex, "sceneId");
  indexRows(state?.l1MemoryIndex, "epochId");
  const cognitiveState = state ? {
    agentId: typeof state.agentId === "string" ? state.agentId : agentId,
    companionName: "companionName" in state && typeof state.companionName === "string"
      ? state.companionName : state.personality?.name || name,
    protagonistName: typeof state.protagonistName === "string" ? state.protagonistName : "",
    personality: state.personality ?? null,
    memoryIndex: state.memoryIndex ?? [],
    l1MemoryIndex: state.l1MemoryIndex ?? [],
    sessionTurnCursors: {},
    updatedAt: typeof state.updatedAt === "string" ? state.updatedAt : null,
  } : null;
  return { cognitiveState, scenes };
}

/** Validate the entire snapshot before creating either target directory. */
export function decodePortableState(raw: unknown, cold: unknown) {
  const s = raw ?? {};
  if (!isPlainRecord(s)) return { error: "cognitiveState must be an object or null." };
  let memoryIndex: MemoryState["memoryIndex"], l1MemoryIndex: MemoryState["l1MemoryIndex"];
  try {
    memoryIndex = indexRows(s.memoryIndex, "sceneId").map((sc, i) => ({
      sceneId: sc.sceneId.trim(),
      order: typeof sc.order === "number" ? sc.order : i + 1,
      chapter: typeof sc.chapter === "string" ? sc.chapter : "live_runtime",
      title: typeof sc.title === "string" ? sc.title : sc.sceneId.trim(),
      setting: typeof sc.setting === "string" ? sc.setting : "",
      summary: sc.summary,
      innerOSArc: typeof sc.innerOSArc === "string" ? sc.innerOSArc : "",
      keyFacts: Array.isArray(sc.keyFacts) ? sc.keyFacts.map(String) : [],
      ...(typeof sc.reflectionScore === "number" ? { reflectionScore: sc.reflectionScore } : {}),
      ...(typeof sc.archiveRef === "string" ? { archiveRef: sc.archiveRef } : {}),
      ...(typeof sc.scope === "string" ? { scope: sc.scope } : {}),
      ...(typeof sc.rolledUpIntoEpochId === "string" ? { rolledUpIntoEpochId: sc.rolledUpIntoEpochId } : {}),
    }));
    l1MemoryIndex = indexRows(s.l1MemoryIndex, "epochId") as unknown as MemoryState["l1MemoryIndex"];
  } catch {
    return { error: "Expected at most 2000 distinct memory scenes and 200 distinct epochs." };
  }
  const records = portableScenes(cold);
  if (!records) return { error: "Expected at most 500 valid, distinct coldArchive scenes." };
  return {
    memoryIndex, l1MemoryIndex, records,
    companionName: typeof s.companionName === "string" ? s.companionName : "",
    protagonistName: typeof s.protagonistName === "string" ? s.protagonistName : "",
    initialPersonality: isPlainRecord(s.personality) ? s.personality as unknown as CompanionPersonality : undefined,
  };
}
