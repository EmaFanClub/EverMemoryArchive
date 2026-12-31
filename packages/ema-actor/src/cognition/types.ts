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

/** The actor's own message boundaries. One message uses the existing text
 * field; a joined batch needs the separate originals for verbatim recall. */
interface SpeechSource {
  world: string;
  received: { at:string; speaker:string; text?:string }[];
  sent: { at:string; text?:string }[];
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
  speech?: SpeechSource;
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

/**
 * A live conversation turn extracted from an Actor's Route Session trace or transcript (RFC-0006 / RFC-0007).
 */
export interface LiveConversationTurn {
  /** End cursor: message count in the Actor log, turn count in a replay. */
  turnIndex: number;
  /** Stable turn identifier, e.g. "session-619e98db#turn-004" */
  turnId: string;
  /** ISO-8601 timestamp when the user message arrived */
  timestamp: string;
  /** Parsed sender display name or user ID */
  sender: string;
  /** Present when built from the committed Actor log, not a formatted trace. */
  speech?: SpeechSource;
  /** Normalized World from a trusted input or a committed receipt. */
  world?: string;
  /** Parsed channel or world context (e.g. "qq:group:2000000001", "direct") */
  channel: string;
  /** A wake, a batch or an unknown speaker cannot attest a personal follow-up. */
  ambiguousSource?: true;
  /** Resolved locally while reading the Actor log; never export the sender ID. */
  sameSourceAsPrevious?: boolean;
  /** User input text */
  inputText: string;
  /** Online: the note saved with the first confirmed post, if any. Trace replay reads the recorded private expression. */
  latentOS: string;
  /** Online: confirmed posts in this batch. Trace replay uses routed receipts or the recorded local speech. */
  actionText: string;
}
