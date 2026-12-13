import fs from "node:fs";
import path from "node:path";
import type {
  EpochMemoryIndexItem,
  LiveConversationTurn,
  LlmCallMetrics,
  MemoryItem,
  SceneMemoryIndexItem,
} from "../cognition/types.js";
import { formatMemoryIndexMarkdown } from "../cognition/persona-mutator.js";
import type { ColdArchiveEntry } from "../compaction/archive-store.js";

export const DEFAULT_D1_MAX_INDEX_BYTES = 32 * 1024; // 32 KB trigger threshold
export const DEFAULT_D1_TARGET_INDEX_BYTES = 24 * 1024; // 24 KB compression target

/**
 * Measures the exact UTF-8 byte size of the rendered Memory Index Markdown block.
 */
export function measureMemoryIndexBytes(
  memoryIndex: SceneMemoryIndexItem[],
  l1MemoryIndex: EpochMemoryIndexItem[] = [],
): number {
  const rendered = formatMemoryIndexMarkdown(memoryIndex, l1MemoryIndex);
  return Buffer.byteLength(rendered, "utf8");
}

// ---------------------------------------------------------------------------
// Pluggable Module Contracts (Step 1 -> Step 2 / RFC-0009 ready)
// ---------------------------------------------------------------------------

/**
 * Selects past archived session trajectories for D_1 forgetting verification.
 * Step 1 default: `RandomTrajectorySelector`. Step 2+: swap for weighted tuner `W_k` selector.
 */
export interface DreamSampleSelector {
  readonly id: string;
  select(archiveRecords: ReadonlyArray<ColdArchiveEntry>, sampleCount: number): ColdArchiveEntry[];
}

export class RandomTrajectorySelector implements DreamSampleSelector {
  public readonly id = "random-trajectory-selector";
  private readonly rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  select(archiveRecords: ReadonlyArray<ColdArchiveEntry>, sampleCount: number): ColdArchiveEntry[] {
    if (archiveRecords.length === 0 || sampleCount <= 0) return [];
    const copy = [...archiveRecords];
    const limit = Math.min(sampleCount, copy.length);
    for (let i = 0; i < limit; i++) {
      const j = i + Math.floor(this.rng() * (copy.length - i));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy.slice(0, limit);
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
  /** True when empty archive, malformed JSON, or incomplete 1:1 coverage prevented a valid verdict. */
  inconclusive: boolean;
  inconclusiveReason?: string;
  verdicts: ForgettingVerdictItem[];
  missingFacts: string[];
  metrics: LlmCallMetrics;
}

/**
 * Evaluates whether a candidate compressed Memory Index has forgotten facts from sampled past
 * session trajectories. Enforces blind reader isolation (neutral agent seeing only candidate index).
 */
export interface DreamForgettingTeacher {
  readonly id: string;
  evaluateForgetting(params: {
    candidateIndexMarkdown: string;
    sampledTrajectories: ReadonlyArray<ColdArchiveEntry>;
    targetCharacter: string;
    passMinScore?: number;
  }): Promise<ForgettingEvalResult>;
}

// ---------------------------------------------------------------------------
// Pure Structural Migration Verifier (Closed L0/L1 Provenance Gate)
// ---------------------------------------------------------------------------

export interface IndexMigrationPlan {
  valid: boolean;
  reason?: string;
  nextL1: EpochMemoryIndexItem[];
  nextMemoryIndex: SceneMemoryIndexItem[];
  candidateActiveL0: SceneMemoryIndexItem[];
}

export interface EmaMicroDreamConfig {
  dialogue?: import("../cognition/profile.js").DialogueMode;
  openingRoute?: { channelId: string; scope: string; timeZone?: string };
  targetCharacter: string;
  protagonistCharacter?: string;
  companionAgentId: string;
  /** Neutral stateless agent ID for Blind Reader & Teacher (default: "default_agent"). */
  evaluatorAgentId?: string;
  archiveDbPath: string;
  statePath: string;
  telemetryPath?: string;
  appDataDir?: string;
  /** Optional path to persona.toml so AGENTS.md sync refreshes immutable speech style anchors. */
  personaTomlPath?: string;
  syncAgentOnDisk?: boolean;
  /**
   * When to overwrite `AGENTS.md` after D_0:
   * - `"on_idle_or_d1"` (default): D_0 persists state without busting active chat KV cache;
   *   `AGENTS.md` is flushed on idle timer or immediately after an accepted D_1 compression.
   * - `"immediate"`: overwrite `AGENTS.md` after every D_0 run.
   */
  syncAgentsPolicy?: "immediate" | "on_idle_or_d1";
  /** Trigger D_1 when rendered Memory Index UTF-8 bytes exceed this limit (default: 32 KB). */
  maxIndexBytes?: number;
  /** Target UTF-8 byte ceiling for D_1 compression (default: 24 KB). */
  targetIndexBytes?: number;
  /** Maximum compression attempts in D_1 (default: 4). */
  d1MaxAttempts?: number;
  /** Number of archived session trajectories sampled once per D_1 run (default: 5). */
  d1SampleCount?: number;
  /** Minimum average Fact-Teacher score for D_1 acceptance (default: 80). */
  d1PassMinScore?: number;
  /** Model override for single-model D_0 / D_1 (falls back to agent default if omitted). */
  model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
  /**
   * Execution mode for D_0 summarization:
   * - `"fork"` (default for legacy tests): forks the entire foreground route session.
   * - `"incremental"`: sends only the newly arrived turn snippet + active open loops to a stateless
   *   background completion (~1.8k tokens instead of forking 49k+ stale tool outputs).
   */
  d0ExecutionMode?: "fork" | "incremental";
  /** Optional model override specifically for incremental D_0 (e.g. `penguin-go` / `gemini-3.8-flash`). */
  d0Model?: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
  };
  /** Pluggable modules (RFC-0009 ready). */
  selector?: DreamSampleSelector;
  teacher?: DreamForgettingTeacher;
  /** Optional hook: returns currently open loops for the exact single active scope. */
  getOpenLoopsForScope?: (route: {
    world: string;
    channelId: string;
    scope: string;
  }) => ReadonlyArray<{ id: string; title: string; summary: string }>;
  /**
   * Optional hook: atomically persists newly extracted Open Loops & resolved IDs from a
   * single-scope D_0 batch BEFORE D_0 commits its cursor. Must be idempotent by `batchKey`.
   */
  onOpenLoopsExtracted?: (payload: {
    batchKey: string;
    scope: string;
    world: string;
    channelId: string;
    sourceRef: string;
    eventTimestampMs: number;
    extracted: ReadonlyArray<{ title: string; summary: string; dueInMinutes?: number }>;
    resolvedLoopIds: ReadonlyArray<string>;
  }) => void;
}

export interface ExtractedOpenLoopDraft {
  title: string;
  summary: string;
  dueInMinutes?: number;
}

export interface MicroDreamD0Result {
  status: "committed" | "no_work" | "rejected_invalid_output";
  skipped: boolean;
  reason?: string;
  routeSessionId: string;
  usedFork: boolean;
  archivedTurnsCount: number;
  newSceneItem?: SceneMemoryIndexItem;
  extractedOpenLoops?: ExtractedOpenLoopDraft[];
  resolvedLoopIds?: string[];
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

export function turnsToMemoryItems(sceneId: string, turns: LiveConversationTurn[]): MemoryItem[] {
  return turns.map((t, idx) => ({
    turnId: t.turnId,
    sceneId,
    turnIndexInScene: idx + 1,
    inputText: `[${t.timestamp} | ${t.channel} | ${t.sender}] ${t.inputText}`,
    predictedOS: t.latentOS,
    committedOS: t.latentOS,
    predictedAction: t.actionText,
    gtActionText: t.actionText,
    osConsistent: true,
    osScore: 100,
    actionScore: 100,
    combinedScore: 100,
    diagnostic: "Committed live turn archived by D_0 micro-dream",
  }));
}

export function formatTurnsSnippet(turns: LiveConversationTurn[]): string {
  return turns
    .map(
      (t) =>
        `- [${t.turnId} | ${t.timestamp.slice(0, 19)} | ${t.channel} | ${t.sender}] Input: ${t.inputText} => OS: ${t.latentOS} => Action: ${t.actionText}`,
    )
    .join("\n");
}

export function appendTelemetryRecord(
  telemetryPath: string,
  payload: Record<string, unknown>,
): void {
  try {
    fs.mkdirSync(path.dirname(telemetryPath), { recursive: true });
    fs.appendFileSync(
      telemetryPath,
      `${JSON.stringify({ timestamp: new Date().toISOString(), ...payload })}\n`,
      "utf8",
    );
  } catch (err) {
    console.warn(
      `[EMA MicroDream] Telemetry append failed (${telemetryPath}):`,
      err instanceof Error ? err.message : String(err),
    );
  }
}
