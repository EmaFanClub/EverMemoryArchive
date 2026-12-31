import type { SceneMemoryIndexItem } from "@prism-shadow/ema-memory/records.js";
import type { DreamSampleSelector } from "@prism-shadow/ema-memory/memory-index.js";
import type { ForgettingCheck, ForgettingGrade } from "@prism-shadow/ema-memory/forgetting.js";
import type { LlmCallMetrics, LlmCallOptions } from "@prism-shadow/ema-penguin/sse-stream.js";

export interface ForgettingEvalResult extends ForgettingGrade {
  metrics: LlmCallMetrics;
}

export interface DreamForgettingTeacher {
  readonly id: string;
  evaluateForgetting(input: ForgettingCheck): Promise<ForgettingEvalResult>;
}

export interface EmaMicroDreamConfig {
  dialogue?: import("@prism-shadow/ema-cognition/world-turn.js").DialogueMode;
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
  model?: Pick<LlmCallOptions, "provider" | "modelId" | "thinkingLevel">;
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
