/**
 * @prism-shadow/ema-budget - Dual-Track Budget Policy Types, Validation & Cost Estimates
 */

export type EmaBudgetTrack = "essential" | "leisure";

export type EmaBudgetCategory =
  | "teacher"
  | "chat_reply"
  | "memory_recall"
  | "dream_d0"
  | "dream_d1"
  | "user_media_inspect"
  | "user_media_watch"
  | "user_media_listen"
  | "system_maintenance"
  | "world_browse"
  | "world_inspect"
  | "world_watch_frames"
  | "world_listen_clip"
  | "world_listen_full"
  | "world_proactive";

export type EmaMediaModality = "metadata_only" | "frames" | "audio_clip" | "audio_full";

export type EmaBudgetPolicyMode = "text_only" | "allowance" | "ask_before_heavy";

export interface EmaBudgetPolicyConfig {
  mode: EmaBudgetPolicyMode;
  timeZone: string;
  /** Soft warning thresholds for `essential` track (NEVER hard-blocks chat/memory). */
  essentialDailyWarnUsd: number;
  essentialMonthlyWarnUsd: number;
  /** Hard spending caps for `leisure` track (autonomous World exploration). */
  leisureDailyCapUsd: number;
  leisureMonthlyCapUsd: number;
  /** Daily sensory guardrails for autonomous `leisure` calls. */
  maxWatchFramesPerDay: number;
  maxFramesPerWatch: number;
  maxListenClipsPerDay: number;
  maxListenClipSeconds: number;
  /** Single-action threshold in `ask_before_heavy` mode that triggers user approval. */
  confirmThresholdUsd: number;
  /** Sensory peripheral model routing (never speaks for the companion; returns objective observations). */
  audioProvider: string;
  audioModel: string;
  visionProvider: string;
  visionModel: string;
}

export const DEFAULT_BUDGET_POLICY: EmaBudgetPolicyConfig = {
  mode: "allowance",
  timeZone: "Asia/Shanghai",
  essentialDailyWarnUsd: 1.0,
  essentialMonthlyWarnUsd: 20.0,
  leisureDailyCapUsd: 0.05,
  leisureMonthlyCapUsd: 1.0,
  maxWatchFramesPerDay: 4,
  maxFramesPerWatch: 4,
  maxListenClipsPerDay: 3,
  maxListenClipSeconds: 60,
  confirmThresholdUsd: 0.01,
  audioProvider: "penguin-go",
  audioModel: "gemini-4-argon",
  visionProvider: "penguin-go",
  visionModel: "gemini-3.8-flash",
};

export interface ModelPricingEstimate {
  inputUsdPerMtok: number;
  outputUsdPerMtok: number;
  audioTokensPerSec: number;
  imageTokensPerFrame: number;
}

const KNOWN_SENSE_MODEL_PRICING: Record<string, ModelPricingEstimate> = {
  "gemini-4-argon": {
    inputUsdPerMtok: 2.0,
    outputUsdPerMtok: 10.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.8-flash": {
    inputUsdPerMtok: 0.75,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.7-flash": {
    inputUsdPerMtok: 0.75,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.5-flash-lite": {
    inputUsdPerMtok: 0.3,
    outputUsdPerMtok: 2.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.1-flash-lite": {
    inputUsdPerMtok: 0.25,
    outputUsdPerMtok: 1.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "deepseek-flash": {
    inputUsdPerMtok: 0.3,
    outputUsdPerMtok: 1.2,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
};

export function resolveSenseModelPricing(modelId?: string): ModelPricingEstimate {
  const clean = (modelId || "").trim().toLowerCase().replace(/^google\//, "");
  return (
    KNOWN_SENSE_MODEL_PRICING[clean] || {
      inputUsdPerMtok: 1.5,
      outputUsdPerMtok: 7.5,
      audioTokensPerSec: 32,
      imageTokensPerFrame: 300,
    }
  );
}

export function estimateMediaSenseCostUsd(input: {
  modality: EmaMediaModality;
  modelId?: string;
  audioSeconds?: number;
  frameCount?: number;
  promptTextTokens?: number;
  expectedOutputTokens?: number;
}): number {
  if (input.modality === "metadata_only") {
    return 0.0005;
  }
  const pricing = resolveSenseModelPricing(input.modelId);
  const textIn = input.promptTextTokens ?? 200;
  const outTokens = input.expectedOutputTokens ?? (input.modality === "audio_full" ? 320 : 220);
  let mediaIn = 0;
  if (input.modality === "frames") {
    mediaIn = Math.max(1, input.frameCount ?? 4) * pricing.imageTokensPerFrame;
  } else if (input.modality === "audio_clip") {
    mediaIn = Math.max(10, Math.min(90, input.audioSeconds ?? 45)) * pricing.audioTokensPerSec;
  } else if (input.modality === "audio_full") {
    mediaIn = Math.max(60, Math.min(600, input.audioSeconds ?? 240)) * pricing.audioTokensPerSec;
  }
  const raw =
    ((textIn + mediaIn) / 1_000_000) * pricing.inputUsdPerMtok +
    (outTokens / 1_000_000) * pricing.outputUsdPerMtok;
  return Number(raw.toFixed(6));
}

/** A project price is required for metered work. Never substitute the sense-model estimate. */
export function sessionPricing(price?: {
  unit: string;
  cache_read: number;
  cache_write: number;
  output: number;
} | null) {
  if (price?.unit !== "usd_per_mtok" ||
      ![price.cache_read, price.cache_write, price.output].every(n => Number.isFinite(n) && n >= 0) ||
      !price.cache_write || !price.output) throw Error("pricing_missing");
  const { cache_read, cache_write, output } = price;
  return {
    // Reserve against the higher input rate. Settlement uses the actual split.
    hold: (16384 * Math.max(cache_write, cache_read) + 1024 * output) / 1e6,
    costUsd: (input: number, cached: number, response: number) =>
      (input * cache_write + cached * cache_read + response * output) / 1e6,
  };
}

/** Prompt usage from a session is uncached; the ledger stores both input buckets together. */
export function sessionCharge(metrics: {
  promptTokens?: number;
  cachedTokens?: number;
  responseTokens?: number;
  costUsd?: number;
} | undefined, modelId?: string) {
  if (!metrics) return;
  const { promptTokens: input = 0, cachedTokens = 0, responseTokens = 0, costUsd } = metrics;
  const promptTokens = input + cachedTokens;
  if (![input, cachedTokens, responseTokens, promptTokens].every(n => Number.isSafeInteger(n) && n >= 0) ||
      (costUsd !== undefined && (!Number.isFinite(costUsd) || costUsd < 0)) ||
      (!promptTokens && !responseTokens && !costUsd)) return;
  return {
    promptTokens,
    responseTokens,
    costUsd: costUsd ?? computeActualTokenCostUsd({ modelId, promptTokens, responseTokens }),
  };
}

export function computeActualTokenCostUsd(input: {
  modelId?: string;
  promptTokens: number;
  responseTokens: number;
}): number {
  const pricing = resolveSenseModelPricing(input.modelId);
  const raw =
    (Math.max(0, input.promptTokens) / 1_000_000) * pricing.inputUsdPerMtok +
    (Math.max(0, input.responseTokens) / 1_000_000) * pricing.outputUsdPerMtok;
  return Number(raw.toFixed(6));
}

export function validateBudgetPolicyConfig(
  input?: Partial<EmaBudgetPolicyConfig>,
): EmaBudgetPolicyConfig {
  const merged: EmaBudgetPolicyConfig = { ...DEFAULT_BUDGET_POLICY, ...(input || {}) };
  if (
    merged.mode !== "text_only" &&
    merged.mode !== "allowance" &&
    merged.mode !== "ask_before_heavy"
  ) {
    throw new Error(`Invalid budget policy mode: ${String(merged.mode)}`);
  }
  const clampUsd = (val: unknown, fallback: number, max = 10_000): number => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Number(Math.min(max, n).toFixed(4));
  };
  const clampInt = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  };
  if (merged.timeZone) {
    new Intl.DateTimeFormat("en-US", { timeZone: merged.timeZone }).format(0);
  }
  return {
    mode: merged.mode,
    timeZone: merged.timeZone || DEFAULT_BUDGET_POLICY.timeZone,
    essentialDailyWarnUsd: clampUsd(
      merged.essentialDailyWarnUsd,
      DEFAULT_BUDGET_POLICY.essentialDailyWarnUsd,
    ),
    essentialMonthlyWarnUsd: clampUsd(
      merged.essentialMonthlyWarnUsd,
      DEFAULT_BUDGET_POLICY.essentialMonthlyWarnUsd,
    ),
    leisureDailyCapUsd: clampUsd(
      merged.leisureDailyCapUsd,
      DEFAULT_BUDGET_POLICY.leisureDailyCapUsd,
    ),
    leisureMonthlyCapUsd: clampUsd(
      merged.leisureMonthlyCapUsd,
      DEFAULT_BUDGET_POLICY.leisureMonthlyCapUsd,
    ),
    maxWatchFramesPerDay: clampInt(
      merged.maxWatchFramesPerDay,
      DEFAULT_BUDGET_POLICY.maxWatchFramesPerDay,
      0,
      100,
    ),
    maxFramesPerWatch: clampInt(
      merged.maxFramesPerWatch,
      DEFAULT_BUDGET_POLICY.maxFramesPerWatch,
      1,
      8,
    ),
    maxListenClipsPerDay: clampInt(
      merged.maxListenClipsPerDay,
      DEFAULT_BUDGET_POLICY.maxListenClipsPerDay,
      0,
      100,
    ),
    maxListenClipSeconds: clampInt(
      merged.maxListenClipSeconds,
      DEFAULT_BUDGET_POLICY.maxListenClipSeconds,
      15,
      180,
    ),
    confirmThresholdUsd: clampUsd(
      merged.confirmThresholdUsd,
      DEFAULT_BUDGET_POLICY.confirmThresholdUsd,
      100,
    ),
    audioProvider:
      String(merged.audioProvider || DEFAULT_BUDGET_POLICY.audioProvider).trim() || "penguin-go",
    audioModel:
      String(merged.audioModel || DEFAULT_BUDGET_POLICY.audioModel).trim() || "gemini-4-argon",
    visionProvider:
      String(merged.visionProvider || DEFAULT_BUDGET_POLICY.visionProvider).trim() || "penguin-go",
    visionModel:
      String(merged.visionModel || DEFAULT_BUDGET_POLICY.visionModel).trim() || "gemini-3.8-flash",
  };
}

export interface BudgetSpendEntryInput {
  track: EmaBudgetTrack;
  category: EmaBudgetCategory;
  costUsd: number;
  createdAtMs?: number;
  world?: string | null;
  itemId?: string | null;
  modality?: EmaMediaModality | null;
  provider?: string | null;
  model?: string | null;
  promptTokens?: number;
  responseTokens?: number;
  audioSeconds?: number;
  frameCount?: number;
  summary?: string;
  trigger?: "user_request" | "idle_wakeup" | "background_dream" | "manual_test";
}

export interface BudgetSpendEntry extends BudgetSpendEntryInput {
  id: string;
  createdAtMs: number;
}

export interface BudgetApprovalRequest {
  id: string;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
  status: "pending" | "approved" | "denied" | "consumed" | "expired";
  track: EmaBudgetTrack;
  category: EmaBudgetCategory;
  world: string;
  itemId: string;
  modality: EmaMediaModality;
  estimatedUsd: number;
  reason: string;
  title: string;
  note: string;
}

export interface MediaSenseCacheEntry {
  world: string;
  itemId: string;
  modality: EmaMediaModality;
  createdAtMs: number;
  updatedAtMs: number;
  provider: string;
  model: string;
  costUsd: number;
  payload: Record<string, unknown>;
}

export interface TrackBreakdown {
  category: string;
  count: number;
  costUsd: number;
}

export interface DualTrackBudgetSummary {
  nowMs: number;
  policy: EmaBudgetPolicyConfig;
  essential: {
    todayUsd: number;
    monthUsd: number;
    dailyWarnUsd: number;
    monthlyWarnUsd: number;
    dailyWarnTriggered: boolean;
    monthlyWarnTriggered: boolean;
    todayPercent: number;
    monthPercent: number;
    todayBreakdown: TrackBreakdown[];
    monthBreakdown: TrackBreakdown[];
  };
  leisure: {
    todayUsd: number;
    monthUsd: number;
    dailyCapUsd: number;
    monthlyCapUsd: number;
    dailyRemainingUsd: number;
    monthlyRemainingUsd: number;
    dailyPercent: number;
    monthPercent: number;
    dailyCapped: boolean;
    monthlyCapped: boolean;
    watchFramesToday: number;
    maxWatchFramesPerDay: number;
    listenClipsToday: number;
    maxListenClipsPerDay: number;
    listenSecondsToday: number;
    todayBreakdown: TrackBreakdown[];
    monthBreakdown: TrackBreakdown[];
  };
  estimatedUnitCosts: {
    inspectTextUsd: number;
    watchFramesUsd: number;
    listenClip45sUsd: number;
    listenFull240sUsd: number;
  };
  recentEntries: BudgetSpendEntry[];
  pendingApprovals: BudgetApprovalRequest[];
  cacheCount: number;
}

export interface BudgetAuthorizationRequest {
  track: EmaBudgetTrack;
  category: EmaBudgetCategory;
  world?: string;
  itemId?: string;
  modality?: EmaMediaModality;
  estimatedUsd: number;
  audioSeconds?: number;
  frameCount?: number;
  trigger?: "user_request" | "idle_wakeup" | "background_dream" | "manual_test";
  nowMs?: number;
}

export interface BudgetAuthorizationDecision {
  allow: boolean;
  reason: string;
  warning?: string;
  cached?: boolean;
  usedApprovalId?: string;
  requiresApproval?: boolean;
  canRequestApproval?: boolean;
  fallbackModality?: EmaMediaModality;
  estimatedUsd: number;
}
