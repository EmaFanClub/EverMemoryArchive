import type { SceneWindow } from "../training/dataset.js";
import {
  createDefaultCompressionPrompt,
  createInitialPersonalityTemplate,
  type CompanionPersonality, type CompressionPromptConfig,
} from "../persona/persona-mutator.js";
import { archiveState, archivePosition, type Location, type MemoryState } from "#memory/archive/store.js";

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
