import type { LiveConversationTurn } from "@prism-shadow/ema-actor/cognition/actor-session.js";

/** Stored per-turn measurements. The evaluator itself is not part of recall. */
export interface ObjectiveTurnMetrics {
  inputDialogueChars: number;
  predChars: number;
  gtChars: number;
  commaCount: number;
  periodCount: number;
  hasKaomoji: boolean;
  hasTrailingQuestion: boolean;
  adjacentBigramJaccard: number;
  nameCallingHit: boolean;
  unpromptedLoreHit: boolean;
}

/**
 * A committed episodic turn memory item: MemoryItem_t = <Input_t, OS_t, Action_t>.
 */
export interface MemoryItem {
  turnId: string;
  sceneId: string;
  turnIndexInScene: number;
  inputText: string;
  /** Missing on legacy rows: their OS cannot be verified. */
  origin?: "live" | "training" | "counterfactual";
  speech?: LiveConversationTurn["speech"];
  /** Adjacent live input from the same sender and channel, not proof of a reaction. */
  sameSourceAsPrevious?: true;
  /** Student's predicted or live latent OS_t */
  predictedOS: string;
  /** Teacher-verified or hindsight-calibrated latent OS_t^* stored in memory */
  committedOS: string;
  /** Student's predicted or live Action_t */
  predictedAction: string;
  /** Teacher-forced GT Action_t^* (or committed live Action_t / a_t^dream) */
  gtActionText: string;
  /** Whether predictedOS is logically & psychologically consistent with target Action */
  osConsistent: boolean | null;
  /** Teacher score (0-100) for OS consistency & depth */
  osScore: number | null;
  /** Final audited Action score (0-100) combining objective style checks and Teacher score */
  actionScore: number | null;
  /** Raw LLM Teacher Action score (0-100) prior to deterministic style audit */
  teacherActionScore?: number;
  /** Deterministic objective style score (0-100) */
  objectiveScore?: number;
  /** Objective flags detected by deterministic evaluator */
  objectiveFlags?: string[];
  /** Objective per-turn measurements */
  objectiveMetrics?: ObjectiveTurnMetrics;
  /** Unscored for raw observations; action alone when no OS was observed. */
  combinedScore: number | null;
  /** Brief diagnostic from Teacher explaining gaps or praising accuracy */
  diagnostic: string;
}

/**
 * Level-0 (Scene-level) In-Context MemoryIndex item produced at an episodic boundary:
 * MemoryIndex_{0,x} = compress_0({MemoryItem_n}).
 */
export interface SceneMemoryIndexItem {
  sceneId: string;
  order: number;
  chapter: string;
  title: string;
  setting: string;
  /** Concise first-person episodic summary from the companion's perspective */
  summary: string;
  /** Companion's latent inner feelings (<OS> trajectory) during this scene */
  innerOSArc: string;
  /** Key relational facts, lore, or promises to remember in future scenes */
  keyFacts: string[];
  /** Optional reflection score (0-100) measuring reconstructibility */
  reflectionScore?: number;
  /** Optional logical pointer to the persistent cold archive record (RFC-0006) */
  archiveRef?: string;
  /** Optional trusted origin scope (e.g. `qqbot:c2c:<id>`, `qqbot:group:<id>`) for cross-scope privacy isolation */
  scope?: string;
  /** Optional parent Level-1 epoch ID once rolled up into MemoryIndex_{1,y} (RFC-0006) */
  rolledUpIntoEpochId?: string;
}

/**
 * Level-1 (Chapter / Epoch-level) In-Context MemoryIndex item produced by rolling up
 * contiguous Level-0 SceneMemoryIndexItems (RFC-0006):
 * MemoryIndex_{1,y} = compress_1({MemoryIndex_{0,x}}).
 */
export interface EpochMemoryIndexItem {
  epochId: string;
  order: number;
  title: string;
  timeSpan: string;
  /** IDs of the Level-0 SceneMemoryIndexItems folded into this epoch digest */
  sourceSceneIds: string[];
  /** First-person macro-summary across the constituent scenes */
  summary: string;
  /** Relational and emotional evolution arc across the epoch */
  emotionalEvolutionArc: string;
  /** Deduplicated, long-term anchor facts retained from the constituent scenes */
  consolidatedKeyFacts: string[];
  /** Optional reconstructibility score (0-100) */
  reflectionScore?: number;
}
