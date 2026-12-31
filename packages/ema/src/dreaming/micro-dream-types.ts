import type { EpochMemoryIndexItem, LiveConversationTurn, SceneMemoryIndexItem } from "#actor/cognition/types.js";
import type { LlmCallMetrics } from "../penguin/sse-stream.js";
import { liveItem } from "../compaction/turn-evidence.js";
import { formatMemoryIndexMarkdown } from "../persona/persona-mutator.js";
import type { ColdArchiveEntry } from "../compaction/archive-store.js";

export const DEFAULT_D1_MAX_INDEX_BYTES = 32 * 1024;
export const DEFAULT_D1_TARGET_INDEX_BYTES = 24 * 1024;

export function measureMemoryIndexBytes(scenes: SceneMemoryIndexItem[], epochs: EpochMemoryIndexItem[] = []) {
  return Buffer.byteLength(formatMemoryIndexMarkdown(scenes, epochs));
}

export interface DreamSampleSelector {
  readonly id: string;
  select(records: readonly ColdArchiveEntry[], count: number): ColdArchiveEntry[];
}

export class RandomTrajectorySelector implements DreamSampleSelector {
  readonly id = "random-trajectory-selector";
  private readonly rng: () => number;
  constructor(rng = Math.random) { this.rng = rng; }

  select(records: readonly ColdArchiveEntry[], count: number) {
    return this.draw(records, count);
  }

  draw<T>(records: readonly T[], count: number) {
    const copy = [...records];
    const n = Math.max(0, Math.min(count, copy.length));
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(this.rng() * (copy.length - i));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, n);
  }
}

export interface ForgettingVerdictItem {
  sceneId: string;
  archiveRef: string;
  probeQuestion: string;
  blindRecall: string;
  forgotten: boolean;
  score: number;
  missingFact?: string;
  reason: string;
}

export interface ForgettingEvalResult {
  sampledCount: number;
  forgottenCount: number;
  avgScore: number;
  passed: boolean;
  inconclusive: boolean;
  inconclusiveReason?: string;
  verdicts: ForgettingVerdictItem[];
  missingFacts: string[];
  metrics: LlmCallMetrics;
}

export interface DreamForgettingTeacher {
  readonly id: string;
  evaluateForgetting(input: {
    candidateIndexMarkdown: string;
    sampledTrajectories: readonly ColdArchiveEntry[];
    targetCharacter: string;
    passMinScore?: number;
  }): Promise<ForgettingEvalResult>;
}

export interface IndexMigrationPlan {
  valid: boolean;
  reason?: string;
  nextL1: EpochMemoryIndexItem[];
  nextMemoryIndex: SceneMemoryIndexItem[];
  candidateActiveL0: SceneMemoryIndexItem[];
}

export interface EmaMicroDreamConfig {
  dialogue?: import("../config-profile.js").DialogueMode;
  memoryRoute?: { world?: string; channelId: string; scope: string };
  targetCharacter: string;
  protagonistCharacter?: string;
  companionAgentId: string;
  evaluatorAgentId?: string;
  archiveDbPath: string;
  statePath: string;
  appDataDir?: string;
  personaTomlPath?: string;
  syncAgentOnDisk?: boolean;
  /** Live Actor turns normally project their own index, not a rewritten identity. */
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  maxIndexBytes?: number;
  targetIndexBytes?: number;
  d1MaxAttempts?: number;
  d1SampleCount?: number;
  d1PassMinScore?: number;
  model?: Pick<import("../penguin/sse-stream.js").LlmCallOptions, "provider" | "modelId" | "thinkingLevel">;
  d0Model?: EmaMicroDreamConfig["model"];
  selector?: DreamSampleSelector;
  teacher?: DreamForgettingTeacher;
}

export interface MicroDreamD0Result {
  status: "committed" | "no_work" | "rejected_invalid_output" | "rejected_stale_cursor";
  skipped: boolean;
  reason?: string;
  routeSessionId: string;
  archivedTurnsCount: number;
  newSceneItem?: SceneMemoryIndexItem;
  indexBytesBefore: number;
  indexBytesAfter: number;
  agentsMdSynced: boolean;
  d1Triggered: boolean;
  d1Result?: CompressionDreamD1Result;
  metrics: LlmCallMetrics;
}

export interface CompressionDreamD1Attempt {
  attempt: number;
  candidateBytes: number;
  withinBudget: boolean;
  migrationValid: boolean;
  rejectReason?: string;
  evalResult?: ForgettingEvalResult;
  compressionMetrics: LlmCallMetrics;
}

export interface CompressionDreamD1Result {
  skipped: boolean;
  reason?: string;
  rejectReason?: string;
  bytesBefore: number;
  bytesAfter: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  attemptsRun: number;
  accepted: boolean;
  bestForgottenCount: number;
  bestAvgScore: number;
  attempts: CompressionDreamD1Attempt[];
  metrics: LlmCallMetrics;
}

export function turnsToMemoryItems(sceneId: string, turns: LiveConversationTurn[]) {
  return turns.map((t, i) => liveItem(sceneId, turns, i, `[${t.timestamp} | ${t.channel} | ${t.sender}] ${t.inputText}`));
}

export function formatTurnsSnippet(turns: LiveConversationTurn[]) {
  return turns.map(t =>
    `- [${t.turnId} | ${t.timestamp} | ${t.channel} | ${t.sender}] Input: ${t.inputText} => OS: ${t.latentOS || "(未记录)"} => Action: ${t.actionText}`
  ).join("\n");
}
