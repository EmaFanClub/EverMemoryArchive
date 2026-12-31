import {
  createDefaultCompressionPrompt,
  createInitialPersonalityTemplate,
  type CompanionPersonality, type CompressionPromptConfig,
} from "./personality.js";
import { archiveState, archivePosition, type Location, type MemoryState } from "@prism-shadow/ema-memory/archive/store.js";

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
