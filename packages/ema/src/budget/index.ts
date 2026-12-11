/**
 * @prism-shadow/ema - Dual-Track Budget Ledger & Media Sense Authorization Gate
 *
 * Strictly isolates companion operational costs into two separate accounts:
 * 1. `essential` ("不得不做的事情"): foreground chat replies, D_0/D_1 memory & dream consolidation,
 *    and explicit user-requested media inspection/listening. Tracked transparently with soft warnings,
 *    NEVER blocked by leisure spending caps.
 * 2. `leisure` ("去 World 玩的事情"): autonomous social browsing, autonomous video keyframe watching,
 *    autonomous song-clip listening, and autonomous proactive outreach. Enforced by kernel-level
 *    hard daily/monthly USD caps, per-sense daily count caps, graceful L1 fallback, and scoped
 *    one-time user approval tickets.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getLocalTimeParts } from "../activities/quiet-policy.js";

export type EmaBudgetTrack = "essential" | "leisure" | "image_gen";

export type EmaBudgetCategory =
  | "chat_reply"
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
  | "world_proactive"
  | "image_gen_place"
  | "image_gen_object"
  | "image_gen_action"
  | "image_gen_manual";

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
  /** Image generation budget track (auto-generating textures for new places/objects/actions). */
  imageGenEnabled: boolean;
  imageGenDailyCapUsd: number;
  imageGenMonthlyCapUsd: number;
  maxImageGenPerDay: number;
  imageGenUnitCostUsd: number;
  imageGenProvider: string;
  imageGenModel: string;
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
  imageGenEnabled: true,
  imageGenDailyCapUsd: 0.5,
  imageGenMonthlyCapUsd: 5.0,
  maxImageGenPerDay: 20,
  imageGenUnitCostUsd: 0.02,
  imageGenProvider: "penguin-go",
  imageGenModel: "gemini-nano-banana-2.1",
};

export interface ModelPricingEstimate {
  inputUsdPerMtok: number;
  cacheReadUsdPerMtok: number;
  outputUsdPerMtok: number;
  audioTokensPerSec: number;
  imageTokensPerFrame: number;
}

export const KNOWN_MODEL_PRICING: Record<string, ModelPricingEstimate> = {
  "gemini-4-argon": {
    inputUsdPerMtok: 2.0,
    cacheReadUsdPerMtok: 0.1,
    outputUsdPerMtok: 10.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-4-hydrogen": {
    inputUsdPerMtok: 1.25,
    cacheReadUsdPerMtok: 0.125,
    outputUsdPerMtok: 7.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.8-flash": {
    inputUsdPerMtok: 0.75,
    cacheReadUsdPerMtok: 0.075,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.7-flash": {
    inputUsdPerMtok: 0.75,
    cacheReadUsdPerMtok: 0.075,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.6-flash": {
    inputUsdPerMtok: 0.75,
    cacheReadUsdPerMtok: 0.075,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.5-flash": {
    inputUsdPerMtok: 1.5,
    cacheReadUsdPerMtok: 0.15,
    outputUsdPerMtok: 9.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.5-flash-lite": {
    inputUsdPerMtok: 0.3,
    cacheReadUsdPerMtok: 0.03,
    outputUsdPerMtok: 2.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.1-flash-lite": {
    inputUsdPerMtok: 0.25,
    cacheReadUsdPerMtok: 0.025,
    outputUsdPerMtok: 1.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gemini-3.1-pro-preview": {
    inputUsdPerMtok: 2.0,
    cacheReadUsdPerMtok: 0.2,
    outputUsdPerMtok: 12.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "deepseek-flash": {
    inputUsdPerMtok: 0.285714,
    cacheReadUsdPerMtok: 0.005714,
    outputUsdPerMtok: 1.142857,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "deepseek-v4-flash": {
    inputUsdPerMtok: 0.285714,
    cacheReadUsdPerMtok: 0.028571,
    outputUsdPerMtok: 1.142857,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "deepseek-v4-pro": {
    inputUsdPerMtok: 1.285714,
    cacheReadUsdPerMtok: 0.042857,
    outputUsdPerMtok: 3.857143,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "kimi-k2.5": {
    inputUsdPerMtok: 0.6,
    cacheReadUsdPerMtok: 0.1,
    outputUsdPerMtok: 2.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "kimi-k2.6": {
    inputUsdPerMtok: 0.6,
    cacheReadUsdPerMtok: 0.1,
    outputUsdPerMtok: 3.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "kimi-k3": {
    inputUsdPerMtok: 0.8,
    cacheReadUsdPerMtok: 0.15,
    outputUsdPerMtok: 3.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "kimi-k3.1-pro": {
    inputUsdPerMtok: 1.0,
    cacheReadUsdPerMtok: 0.15,
    outputUsdPerMtok: 4.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "kimi-k3.1-pro-highspeed": {
    inputUsdPerMtok: 1.2,
    cacheReadUsdPerMtok: 0.2,
    outputUsdPerMtok: 5.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gpt-5.5": {
    inputUsdPerMtok: 1.75,
    cacheReadUsdPerMtok: 0.175,
    outputUsdPerMtok: 14.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
  "gpt-5.6-sol": {
    inputUsdPerMtok: 2.0,
    cacheReadUsdPerMtok: 0.2,
    outputUsdPerMtok: 12.0,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300,
  },
};

export function resolveSenseModelPricing(modelId?: string): ModelPricingEstimate {
  const clean = (modelId || "")
    .trim()
    .toLowerCase()
    .replace(/^(?:google|penguin-go)\//, "");
  return (
    KNOWN_MODEL_PRICING[clean] || {
      inputUsdPerMtok: 1.5,
      cacheReadUsdPerMtok: 0.15,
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

function safeFiniteTokens(val: unknown): number {
  const n = typeof val === "number" ? val : Number(val ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function computeActualTokenCostUsd(input: {
  modelId?: string;
  promptTokens: number;
  cachedTokens?: number;
  responseTokens: number;
}): number {
  const pricing = resolveSenseModelPricing(input.modelId);
  const promptTokens = safeFiniteTokens(input.promptTokens);
  const cachedTokens = safeFiniteTokens(input.cachedTokens);
  const responseTokens = safeFiniteTokens(input.responseTokens);
  const raw =
    (promptTokens / 1_000_000) * pricing.inputUsdPerMtok +
    (cachedTokens / 1_000_000) * pricing.cacheReadUsdPerMtok +
    (responseTokens / 1_000_000) * pricing.outputUsdPerMtok;
  return Number.isFinite(raw) ? Number(raw.toFixed(6)) : 0;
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
    essentialDailyWarnUsd: clampUsd(merged.essentialDailyWarnUsd, DEFAULT_BUDGET_POLICY.essentialDailyWarnUsd),
    essentialMonthlyWarnUsd: clampUsd(merged.essentialMonthlyWarnUsd, DEFAULT_BUDGET_POLICY.essentialMonthlyWarnUsd),
    leisureDailyCapUsd: clampUsd(merged.leisureDailyCapUsd, DEFAULT_BUDGET_POLICY.leisureDailyCapUsd),
    leisureMonthlyCapUsd: clampUsd(merged.leisureMonthlyCapUsd, DEFAULT_BUDGET_POLICY.leisureMonthlyCapUsd),
    maxWatchFramesPerDay: clampInt(merged.maxWatchFramesPerDay, DEFAULT_BUDGET_POLICY.maxWatchFramesPerDay, 0, 100),
    maxFramesPerWatch: clampInt(merged.maxFramesPerWatch, DEFAULT_BUDGET_POLICY.maxFramesPerWatch, 1, 8),
    maxListenClipsPerDay: clampInt(merged.maxListenClipsPerDay, DEFAULT_BUDGET_POLICY.maxListenClipsPerDay, 0, 100),
    maxListenClipSeconds: clampInt(merged.maxListenClipSeconds, DEFAULT_BUDGET_POLICY.maxListenClipSeconds, 15, 180),
    confirmThresholdUsd: clampUsd(merged.confirmThresholdUsd, DEFAULT_BUDGET_POLICY.confirmThresholdUsd, 100),
    audioProvider: String(merged.audioProvider || DEFAULT_BUDGET_POLICY.audioProvider).trim() || "penguin-go",
    audioModel: String(merged.audioModel || DEFAULT_BUDGET_POLICY.audioModel).trim() || "gemini-4-argon",
    visionProvider: String(merged.visionProvider || DEFAULT_BUDGET_POLICY.visionProvider).trim() || "penguin-go",
    visionModel: String(merged.visionModel || DEFAULT_BUDGET_POLICY.visionModel).trim() || "gemini-3.8-flash",
    imageGenEnabled: merged.imageGenEnabled !== false,
    imageGenDailyCapUsd: clampUsd(merged.imageGenDailyCapUsd, DEFAULT_BUDGET_POLICY.imageGenDailyCapUsd),
    imageGenMonthlyCapUsd: clampUsd(merged.imageGenMonthlyCapUsd, DEFAULT_BUDGET_POLICY.imageGenMonthlyCapUsd),
    maxImageGenPerDay: clampInt(merged.maxImageGenPerDay, DEFAULT_BUDGET_POLICY.maxImageGenPerDay, 0, 500),
    imageGenUnitCostUsd: clampUsd(merged.imageGenUnitCostUsd, DEFAULT_BUDGET_POLICY.imageGenUnitCostUsd, 10),
    imageGenProvider: String(merged.imageGenProvider || DEFAULT_BUDGET_POLICY.imageGenProvider).trim() || "penguin-go",
    imageGenModel: String(merged.imageGenModel || DEFAULT_BUDGET_POLICY.imageGenModel).trim() || "gemini-nano-banana-2.1",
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
  imageGen: {
    enabled: boolean;
    todayUsd: number;
    monthUsd: number;
    countToday: number;
    maxPerDay: number;
    dailyCapUsd: number;
    monthlyCapUsd: number;
    dailyRemainingUsd: number;
    monthlyRemainingUsd: number;
    dailyPercent: number;
    monthPercent: number;
    dailyCapped: boolean;
    monthlyCapped: boolean;
    countCapped: boolean;
    unitCostUsd: number;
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

function getLocalMonthBoundsMs(nowMs: number, timeZone: string): { monthStartMs: number; monthEndMs: number } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parseParts = (ts: number) => {
    const parts = formatter.formatToParts(new Date(ts));
    const pick = (t: string) => Number.parseInt(parts.find((p) => p.type === t)?.value || "0", 10);
    return {
      year: pick("year"),
      month: pick("month"),
      day: pick("day"),
      hour: pick("hour") % 24,
      minute: pick("minute"),
      second: pick("second"),
    };
  };
  const resolveMidnight = (year: number, month: number, day: number): number => {
    const targetUtcAsWall = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    let guess = targetUtcAsWall;
    for (let i = 0; i < 4; i++) {
      const obs = parseParts(guess);
      const obsAsUtc = Date.UTC(obs.year, obs.month - 1, obs.day, obs.hour, obs.minute, obs.second, 0);
      const diff = obsAsUtc - targetUtcAsWall;
      if (diff === 0) break;
      guess -= diff;
    }
    return guess;
  };
  const cur = parseParts(nowMs);
  const monthStartMs = resolveMidnight(cur.year, cur.month, 1);
  const nextYear = cur.month === 12 ? cur.year + 1 : cur.year;
  const nextMonth = cur.month === 12 ? 1 : cur.month + 1;
  const monthEndMs = resolveMidnight(nextYear, nextMonth, 1);
  return { monthStartMs, monthEndMs };
}

function openBudgetDb(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS budget_ledger (
      id TEXT PRIMARY KEY,
      created_at_ms INTEGER NOT NULL,
      track TEXT NOT NULL,
      category TEXT NOT NULL,
      world TEXT,
      item_id TEXT,
      modality TEXT,
      provider TEXT,
      model TEXT,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      response_tokens INTEGER NOT NULL DEFAULT 0,
      audio_seconds INTEGER NOT NULL DEFAULT 0,
      frame_count INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      trigger TEXT NOT NULL DEFAULT 'user_request'
    );
    CREATE INDEX IF NOT EXISTS idx_budget_ledger_track_time
      ON budget_ledger(track, created_at_ms DESC);

    CREATE TABLE IF NOT EXISTS budget_approvals (
      id TEXT PRIMARY KEY,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      track TEXT NOT NULL,
      category TEXT NOT NULL,
      world TEXT NOT NULL,
      item_id TEXT NOT NULL,
      modality TEXT NOT NULL,
      estimated_usd REAL NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_budget_approvals_lookup
      ON budget_approvals(world, item_id, modality, status, expires_at_ms);

    CREATE TABLE IF NOT EXISTS media_sense_cache (
      world TEXT NOT NULL,
      item_id TEXT NOT NULL,
      modality TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      cost_usd REAL NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (world, item_id, modality)
    );
  `);
  return db;
}

export class EmaBudgetLedger {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly clockNow: () => number;
  private closed = false;

  constructor(dbPath: string, options?: { now?: () => number }) {
    this.dbPath = dbPath;
    this.db = openBudgetDb(dbPath);
    this.clockNow = options?.now ?? (() => Date.now());
  }

  now(): number {
    return this.clockNow();
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("EmaBudgetLedger is closed.");
    }
  }

  recordSpend(input: BudgetSpendEntryInput): BudgetSpendEntry {
    this.assertOpen();
    const createdAtMs =
      typeof input.createdAtMs === "number" && Number.isFinite(input.createdAtMs)
        ? Math.floor(input.createdAtMs)
        : this.clockNow();
    const id = `bud_${createdAtMs}_${crypto.randomBytes(3).toString("hex")}`;
    const costUsd =
      typeof input.costUsd === "number" && Number.isFinite(input.costUsd) && input.costUsd >= 0
        ? Number(input.costUsd.toFixed(6))
        : 0;
    const entry: BudgetSpendEntry = {
      id,
      createdAtMs,
      track: input.track,
      category: input.category,
      world: input.world ?? null,
      itemId: input.itemId ?? null,
      modality: input.modality ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      promptTokens: Math.max(0, Math.round(input.promptTokens ?? 0)),
      responseTokens: Math.max(0, Math.round(input.responseTokens ?? 0)),
      audioSeconds: Math.max(0, Math.round(input.audioSeconds ?? 0)),
      frameCount: Math.max(0, Math.round(input.frameCount ?? 0)),
      costUsd,
      summary: (input.summary || "").trim().slice(0, 240),
      trigger: input.trigger || "user_request",
    };

    this.db
      .prepare(
        `INSERT INTO budget_ledger (
          id, created_at_ms, track, category, world, item_id, modality,
          provider, model, prompt_tokens, response_tokens, audio_seconds,
          frame_count, cost_usd, summary, trigger
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.createdAtMs,
        entry.track,
        entry.category,
        entry.world ?? null,
        entry.itemId ?? null,
        entry.modality ?? null,
        entry.provider ?? null,
        entry.model ?? null,
        entry.promptTokens ?? 0,
        entry.responseTokens ?? 0,
        entry.audioSeconds ?? 0,
        entry.frameCount ?? 0,
        entry.costUsd,
        entry.summary ?? "",
        entry.trigger ?? "user_request",
      );
    return entry;
  }

  getCachedMediaSense(
    world: string,
    itemId: string,
    modality: EmaMediaModality,
    maxAgeMs = 7 * 24 * 3600_000,
    nowMs = this.clockNow(),
  ): MediaSenseCacheEntry | null {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT * FROM media_sense_cache
         WHERE world = ? AND item_id = ? AND modality = ?`,
      )
      .get(world, itemId, modality) as Record<string, any> | undefined;
    if (!row) return null;
    if (nowMs - Number(row.updated_at_ms) > maxAgeMs) return null;
    try {
      return {
        world: String(row.world),
        itemId: String(row.item_id),
        modality: row.modality as EmaMediaModality,
        createdAtMs: Number(row.created_at_ms),
        updatedAtMs: Number(row.updated_at_ms),
        provider: String(row.provider || ""),
        model: String(row.model || ""),
        costUsd: Number(row.cost_usd || 0),
        payload: JSON.parse(String(row.payload_json || "{}")) as Record<string, unknown>,
      };
    } catch {
      return null;
    }
  }

  putCachedMediaSense(input: {
    world: string;
    itemId: string;
    modality: EmaMediaModality;
    provider?: string;
    model?: string;
    costUsd?: number;
    payload: Record<string, unknown>;
    nowMs?: number;
  }): void {
    this.assertOpen();
    const nowMs = input.nowMs ?? this.clockNow();
    this.db
      .prepare(
        `INSERT INTO media_sense_cache (
          world, item_id, modality, created_at_ms, updated_at_ms,
          provider, model, cost_usd, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(world, item_id, modality) DO UPDATE SET
          updated_at_ms = excluded.updated_at_ms,
          provider = excluded.provider,
          model = excluded.model,
          cost_usd = excluded.cost_usd,
          payload_json = excluded.payload_json`,
      )
      .run(
        input.world,
        input.itemId,
        input.modality,
        nowMs,
        nowMs,
        input.provider || "",
        input.model || "",
        Number((input.costUsd ?? 0).toFixed(6)),
        JSON.stringify(input.payload),
      );
  }

  createApprovalRequest(input: {
    track: EmaBudgetTrack;
    category: EmaBudgetCategory;
    world: string;
    itemId: string;
    modality: EmaMediaModality;
    estimatedUsd: number;
    reason: string;
    title?: string;
    note?: string;
    ttlMs?: number;
    nowMs?: number;
  }): BudgetApprovalRequest {
    this.assertOpen();
    const nowMs = input.nowMs ?? this.clockNow();
    const ttlMs = Math.max(60_000, Math.min(24 * 3600_000, input.ttlMs ?? 2 * 3600_000));
    const existing = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE world = ? AND item_id = ? AND modality = ? AND status = 'pending' AND expires_at_ms > ?
         ORDER BY created_at_ms DESC LIMIT 1`,
      )
      .get(input.world, input.itemId, input.modality, nowMs) as Record<string, any> | undefined;
    if (existing) {
      return mapApprovalRow(existing);
    }

    const req: BudgetApprovalRequest = {
      id: `apr_${nowMs}_${crypto.randomBytes(3).toString("hex")}`,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
      status: "pending",
      track: input.track,
      category: input.category,
      world: input.world,
      itemId: input.itemId,
      modality: input.modality,
      estimatedUsd: Number(Math.max(0, input.estimatedUsd).toFixed(6)),
      reason: input.reason,
      title: (input.title || input.itemId).slice(0, 120),
      note: (input.note || "").slice(0, 240),
    };
    this.db
      .prepare(
        `INSERT INTO budget_approvals (
          id, created_at_ms, updated_at_ms, expires_at_ms, status,
          track, category, world, item_id, modality, estimated_usd,
          reason, title, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.id,
        req.createdAtMs,
        req.updatedAtMs,
        req.expiresAtMs,
        req.status,
        req.track,
        req.category,
        req.world,
        req.itemId,
        req.modality,
        req.estimatedUsd,
        req.reason,
        req.title,
        req.note,
      );
    return req;
  }

  resolveApproval(
    id: string,
    decision: "approved" | "denied",
    nowMs = this.clockNow(),
    note?: string,
  ): BudgetApprovalRequest | null {
    this.assertOpen();
    const row = this.db
      .prepare(`SELECT * FROM budget_approvals WHERE id = ?`)
      .get(id) as Record<string, any> | undefined;
    if (!row) return null;
    const expiresAtMs = decision === "approved" ? Math.max(Number(row.expires_at_ms), nowMs + 2 * 3600_000) : Number(row.expires_at_ms);
    this.db
      .prepare(
        `UPDATE budget_approvals
         SET status = ?, updated_at_ms = ?, expires_at_ms = ?, note = COALESCE(?, note)
         WHERE id = ?`,
      )
      .run(decision, nowMs, expiresAtMs, note !== undefined ? note.slice(0, 240) : null, id);
    const updated = this.db
      .prepare(`SELECT * FROM budget_approvals WHERE id = ?`)
      .get(id) as Record<string, any>;
    return mapApprovalRow(updated);
  }

  consumeActiveApproval(
    world: string,
    itemId: string,
    modality: EmaMediaModality,
    nowMs = this.clockNow(),
  ): BudgetApprovalRequest | null {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE world = ? AND item_id = ? AND modality = ? AND status = 'approved' AND expires_at_ms > ?
         ORDER BY updated_at_ms DESC LIMIT 1`,
      )
      .get(world, itemId, modality, nowMs) as Record<string, any> | undefined;
    if (!row) return null;
    this.db
      .prepare(`UPDATE budget_approvals SET status = 'consumed', updated_at_ms = ? WHERE id = ?`)
      .run(nowMs, String(row.id));
    return mapApprovalRow({ ...row, status: "consumed", updated_at_ms: nowMs });
  }

  findActiveApproval(
    world: string,
    itemId: string,
    modality: EmaMediaModality,
    nowMs = this.clockNow(),
  ): BudgetApprovalRequest | null {
    this.assertOpen();
    const row = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE world = ? AND item_id = ? AND modality = ? AND status = 'approved' AND expires_at_ms > ?
         ORDER BY updated_at_ms DESC LIMIT 1`,
      )
      .get(world, itemId, modality, nowMs) as Record<string, any> | undefined;
    return row ? mapApprovalRow(row) : null;
  }

  listPendingApprovals(nowMs = this.clockNow(), limit = 20): BudgetApprovalRequest[] {
    this.assertOpen();
    this.db
      .prepare(
        `UPDATE budget_approvals SET status = 'expired', updated_at_ms = ?
         WHERE status = 'pending' AND expires_at_ms <= ?`,
      )
      .run(nowMs, nowMs);
    const rows = this.db
      .prepare(
        `SELECT * FROM budget_approvals
         WHERE status = 'pending' AND expires_at_ms > ?
         ORDER BY created_at_ms DESC LIMIT ?`,
      )
      .all(nowMs, Math.max(1, Math.min(100, limit))) as Array<Record<string, any>>;
    return rows.map(mapApprovalRow);
  }

  listRecentEntries(limit = 30): BudgetSpendEntry[] {
    this.assertOpen();
    const rows = this.db
      .prepare(`SELECT * FROM budget_ledger ORDER BY created_at_ms DESC LIMIT ?`)
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: String(r.id),
      createdAtMs: Number(r.created_at_ms),
      track: r.track as EmaBudgetTrack,
      category: r.category as EmaBudgetCategory,
      world: r.world ? String(r.world) : null,
      itemId: r.item_id ? String(r.item_id) : null,
      modality: r.modality ? (r.modality as EmaMediaModality) : null,
      provider: r.provider ? String(r.provider) : null,
      model: r.model ? String(r.model) : null,
      promptTokens: Number(r.prompt_tokens || 0),
      responseTokens: Number(r.response_tokens || 0),
      audioSeconds: Number(r.audio_seconds || 0),
      frameCount: Number(r.frame_count || 0),
      costUsd: Number(r.cost_usd || 0),
      summary: String(r.summary || ""),
      trigger: (r.trigger || "user_request") as BudgetSpendEntry["trigger"],
    }));
  }

  getSummary(
    policyInput?: Partial<EmaBudgetPolicyConfig>,
    nowMs = this.clockNow(),
  ): DualTrackBudgetSummary {
    this.assertOpen();
    const policy = validateBudgetPolicyConfig(policyInput);
    const { dayStartMs, dayEndMs } = getLocalTimeParts(nowMs, policy.timeZone);
    const { monthStartMs, monthEndMs } = getLocalMonthBoundsMs(nowMs, policy.timeZone);

    const queryBreakdown = (track: EmaBudgetTrack, startMs: number, endMs: number): TrackBreakdown[] => {
      const rows = this.db
        .prepare(
          `SELECT category, COUNT(*) AS cnt, COALESCE(SUM(cost_usd), 0) AS total
           FROM budget_ledger
           WHERE track = ? AND created_at_ms >= ? AND created_at_ms < ?
           GROUP BY category
           ORDER BY total DESC`,
        )
        .all(track, startMs, endMs) as Array<{ category: string; cnt: number; total: number }>;
      return rows.map((r) => ({
        category: String(r.category),
        count: Number(r.cnt || 0),
        costUsd: Number(Number(r.total || 0).toFixed(6)),
      }));
    };

    const sumTrack = (rows: TrackBreakdown[]): number =>
      Number(rows.reduce((acc, r) => acc + r.costUsd, 0).toFixed(6));

    const essTodayBreakdown = queryBreakdown("essential", dayStartMs, dayEndMs);
    const essMonthBreakdown = queryBreakdown("essential", monthStartMs, monthEndMs);
    const leisTodayBreakdown = queryBreakdown("leisure", dayStartMs, dayEndMs);
    const leisMonthBreakdown = queryBreakdown("leisure", monthStartMs, monthEndMs);
    const imgTodayBreakdown = queryBreakdown("image_gen", dayStartMs, dayEndMs);
    const imgMonthBreakdown = queryBreakdown("image_gen", monthStartMs, monthEndMs);

    const essTodayUsd = sumTrack(essTodayBreakdown);
    const essMonthUsd = sumTrack(essMonthBreakdown);
    const leisTodayUsd = sumTrack(leisTodayBreakdown);
    const leisMonthUsd = sumTrack(leisMonthBreakdown);
    const imgTodayUsd = sumTrack(imgTodayBreakdown);
    const imgMonthUsd = sumTrack(imgMonthBreakdown);
    const imgCountToday = imgTodayBreakdown.reduce((acc, r) => acc + r.count, 0);

    const senseRow = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN modality = 'frames' THEN 1 ELSE 0 END) AS watch_cnt,
           SUM(CASE WHEN modality IN ('audio_clip', 'audio_full') THEN 1 ELSE 0 END) AS listen_cnt,
           COALESCE(SUM(CASE WHEN modality IN ('audio_clip', 'audio_full') THEN audio_seconds ELSE 0 END), 0) AS listen_sec
         FROM budget_ledger
         WHERE track = 'leisure' AND created_at_ms >= ? AND created_at_ms < ?`,
      )
      .get(dayStartMs, dayEndMs) as { watch_cnt?: number; listen_cnt?: number; listen_sec?: number };

    const cacheRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM media_sense_cache`)
      .get() as { cnt?: number };

    const pct = (used: number, limit: number): number =>
      limit <= 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / limit) * 1000) / 10);

    return {
      nowMs,
      policy,
      essential: {
        todayUsd: essTodayUsd,
        monthUsd: essMonthUsd,
        dailyWarnUsd: policy.essentialDailyWarnUsd,
        monthlyWarnUsd: policy.essentialMonthlyWarnUsd,
        dailyWarnTriggered: policy.essentialDailyWarnUsd > 0 && essTodayUsd >= policy.essentialDailyWarnUsd,
        monthlyWarnTriggered: policy.essentialMonthlyWarnUsd > 0 && essMonthUsd >= policy.essentialMonthlyWarnUsd,
        todayPercent: pct(essTodayUsd, policy.essentialDailyWarnUsd),
        monthPercent: pct(essMonthUsd, policy.essentialMonthlyWarnUsd),
        todayBreakdown: essTodayBreakdown,
        monthBreakdown: essMonthBreakdown,
      },
      leisure: {
        todayUsd: leisTodayUsd,
        monthUsd: leisMonthUsd,
        dailyCapUsd: policy.leisureDailyCapUsd,
        monthlyCapUsd: policy.leisureMonthlyCapUsd,
        dailyRemainingUsd: Number(Math.max(0, policy.leisureDailyCapUsd - leisTodayUsd).toFixed(6)),
        monthlyRemainingUsd: Number(Math.max(0, policy.leisureMonthlyCapUsd - leisMonthUsd).toFixed(6)),
        dailyPercent: pct(leisTodayUsd, policy.leisureDailyCapUsd),
        monthPercent: pct(leisMonthUsd, policy.leisureMonthlyCapUsd),
        dailyCapped: leisTodayUsd >= policy.leisureDailyCapUsd,
        monthlyCapped: leisMonthUsd >= policy.leisureMonthlyCapUsd,
        watchFramesToday: Number(senseRow?.watch_cnt || 0),
        maxWatchFramesPerDay: policy.maxWatchFramesPerDay,
        listenClipsToday: Number(senseRow?.listen_cnt || 0),
        maxListenClipsPerDay: policy.maxListenClipsPerDay,
        listenSecondsToday: Number(senseRow?.listen_sec || 0),
        todayBreakdown: leisTodayBreakdown,
        monthBreakdown: leisMonthBreakdown,
      },
      imageGen: {
        enabled: policy.imageGenEnabled,
        todayUsd: imgTodayUsd,
        monthUsd: imgMonthUsd,
        countToday: imgCountToday,
        maxPerDay: policy.maxImageGenPerDay,
        dailyCapUsd: policy.imageGenDailyCapUsd,
        monthlyCapUsd: policy.imageGenMonthlyCapUsd,
        dailyRemainingUsd: Number(Math.max(0, policy.imageGenDailyCapUsd - imgTodayUsd).toFixed(6)),
        monthlyRemainingUsd: Number(Math.max(0, policy.imageGenMonthlyCapUsd - imgMonthUsd).toFixed(6)),
        dailyPercent: pct(imgTodayUsd, policy.imageGenDailyCapUsd),
        monthPercent: pct(imgMonthUsd, policy.imageGenMonthlyCapUsd),
        dailyCapped: policy.imageGenDailyCapUsd > 0 ? imgTodayUsd >= policy.imageGenDailyCapUsd : imgTodayUsd > 0,
        monthlyCapped: policy.imageGenMonthlyCapUsd > 0 ? imgMonthUsd >= policy.imageGenMonthlyCapUsd : imgMonthUsd > 0,
        countCapped: imgCountToday >= policy.maxImageGenPerDay,
        unitCostUsd: policy.imageGenUnitCostUsd,
        todayBreakdown: imgTodayBreakdown,
        monthBreakdown: imgMonthBreakdown,
      },
      estimatedUnitCosts: {
        inspectTextUsd: estimateMediaSenseCostUsd({ modality: "metadata_only" }),
        watchFramesUsd: estimateMediaSenseCostUsd({
          modality: "frames",
          modelId: policy.visionModel,
          frameCount: policy.maxFramesPerWatch,
        }),
        listenClip45sUsd: estimateMediaSenseCostUsd({
          modality: "audio_clip",
          modelId: policy.audioModel,
          audioSeconds: 45,
        }),
        listenFull240sUsd: estimateMediaSenseCostUsd({
          modality: "audio_full",
          modelId: policy.audioModel,
          audioSeconds: 240,
        }),
      },
      recentEntries: this.listRecentEntries(30),
      pendingApprovals: this.listPendingApprovals(nowMs, 20),
      cacheCount: Number(cacheRow?.cnt || 0),
    };
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}

function mapApprovalRow(r: Record<string, any>): BudgetApprovalRequest {
  return {
    id: String(r.id),
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
    expiresAtMs: Number(r.expires_at_ms),
    status: r.status as BudgetApprovalRequest["status"],
    track: r.track as EmaBudgetTrack,
    category: r.category as EmaBudgetCategory,
    world: String(r.world),
    itemId: String(r.item_id),
    modality: r.modality as EmaMediaModality,
    estimatedUsd: Number(r.estimated_usd || 0),
    reason: String(r.reason || ""),
    title: String(r.title || ""),
    note: String(r.note || ""),
  };
}

/**
 * Kernel-level dual-track budget authorization gate.
 * - `essential` track NEVER blocks (only emits soft warnings when warn thresholds are crossed).
 * - `leisure` track enforces hard daily/monthly USD caps, per-sense daily count caps,
 *   `text_only` mode, `ask_before_heavy` confirmation threshold, and scoped approval tickets.
 */
export function authorizeBudgetSpend(
  request: BudgetAuthorizationRequest,
  policyInput: Partial<EmaBudgetPolicyConfig> | undefined,
  ledger: EmaBudgetLedger,
): BudgetAuthorizationDecision {
  const nowMs = request.nowMs ?? ledger.now();
  const policy = validateBudgetPolicyConfig(policyInput);
  const modality = request.modality ?? "metadata_only";
  const estimatedUsd = Number(Math.max(0, request.estimatedUsd).toFixed(6));

  // 1. Cache hit -> always free & allowed!
  if (request.world && request.itemId && request.modality) {
    const cached = ledger.getCachedMediaSense(request.world, request.itemId, request.modality, undefined, nowMs);
    if (cached) {
      return {
        allow: true,
        cached: true,
        reason: "cache_hit",
        estimatedUsd: 0,
      };
    }
  }

  const summary = ledger.getSummary(policy, nowMs);

  // 2. Essential track ("不得不做的事情"): ALWAYS allowed; soft warning only!
  if (request.track === "essential") {
    let warning: string | undefined;
    if (
      policy.essentialDailyWarnUsd > 0 &&
      summary.essential.todayUsd + estimatedUsd >= policy.essentialDailyWarnUsd
    ) {
      warning = "essential_daily_warn";
    } else if (
      policy.essentialMonthlyWarnUsd > 0 &&
      summary.essential.monthUsd + estimatedUsd >= policy.essentialMonthlyWarnUsd
    ) {
      warning = "essential_monthly_warn";
    }
    return {
      allow: true,
      reason: "essential_allowed",
      ...(warning ? { warning } : {}),
      estimatedUsd,
    };
  }

  // 2.5 Image Generation track ("生图预算"): dedicated daily/monthly USD + image count caps.
  if (request.track === "image_gen") {
    if (!policy.imageGenEnabled) {
      return {
        allow: false,
        reason: "image_gen_disabled",
        estimatedUsd,
      };
    }
    if (summary.imageGen.countToday >= policy.maxImageGenPerDay) {
      return {
        allow: false,
        reason: `image_gen_count_cap_reached:${summary.imageGen.countToday}/${policy.maxImageGenPerDay}`,
        estimatedUsd,
      };
    }
    if (summary.imageGen.todayUsd + estimatedUsd > policy.imageGenDailyCapUsd + 1e-9) {
      return {
        allow: false,
        reason: `image_gen_daily_cap_reached:${summary.imageGen.todayUsd.toFixed(4)}/${policy.imageGenDailyCapUsd.toFixed(4)}`,
        estimatedUsd,
      };
    }
    if (summary.imageGen.monthUsd + estimatedUsd > policy.imageGenMonthlyCapUsd + 1e-9) {
      return {
        allow: false,
        reason: `image_gen_monthly_cap_reached:${summary.imageGen.monthUsd.toFixed(4)}/${policy.imageGenMonthlyCapUsd.toFixed(4)}`,
        estimatedUsd,
      };
    }
    return {
      allow: true,
      reason: "image_gen_allowed",
      estimatedUsd,
    };
  }

  // 3. Leisure track ("去 World 玩的事情"): check scoped one-time approval ticket first.
  if (request.world && request.itemId && request.modality) {
    const activeTicket = ledger.findActiveApproval(request.world, request.itemId, request.modality, nowMs);
    if (activeTicket) {
      return {
        allow: true,
        reason: "approved_ticket",
        usedApprovalId: activeTicket.id,
        estimatedUsd,
      };
    }
  }

  // 4. `text_only` mode blocks multimodal frames/audio on leisure track.
  if (policy.mode === "text_only" && modality !== "metadata_only") {
    return {
      allow: false,
      reason: "policy_text_only",
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  // 5. Autonomous full-length audio requires explicit user approval or user_request.
  if (modality === "audio_full" && request.trigger !== "user_request") {
    return {
      allow: false,
      reason: "leisure_full_audio_requires_approval",
      requiresApproval: true,
      canRequestApproval: true,
      fallbackModality: "audio_clip",
      estimatedUsd,
    };
  }

  // 6. Per-sense daily count caps on leisure track.
  if (
    modality === "frames" &&
    summary.leisure.watchFramesToday >= policy.maxWatchFramesPerDay
  ) {
    return {
      allow: false,
      reason: `leisure_watch_count_cap:${summary.leisure.watchFramesToday}/${policy.maxWatchFramesPerDay}`,
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  if (
    (modality === "audio_clip" || modality === "audio_full") &&
    summary.leisure.listenClipsToday >= policy.maxListenClipsPerDay
  ) {
    return {
      allow: false,
      reason: `leisure_listen_count_cap:${summary.leisure.listenClipsToday}/${policy.maxListenClipsPerDay}`,
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  // 7. Hard daily & monthly USD caps on leisure track.
  if (summary.leisure.todayUsd + estimatedUsd > policy.leisureDailyCapUsd + 1e-9) {
    return {
      allow: false,
      reason: `leisure_daily_cap_reached:${summary.leisure.todayUsd.toFixed(4)}/${policy.leisureDailyCapUsd.toFixed(4)}`,
      fallbackModality: "metadata_only",
      requiresApproval: policy.mode === "ask_before_heavy",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  if (summary.leisure.monthUsd + estimatedUsd > policy.leisureMonthlyCapUsd + 1e-9) {
    return {
      allow: false,
      reason: `leisure_monthly_cap_reached:${summary.leisure.monthUsd.toFixed(4)}/${policy.leisureMonthlyCapUsd.toFixed(4)}`,
      fallbackModality: "metadata_only",
      requiresApproval: policy.mode === "ask_before_heavy",
      canRequestApproval: true,
      estimatedUsd,
    };
  }

  // 8. `ask_before_heavy` single-call threshold check.
  if (
    policy.mode === "ask_before_heavy" &&
    modality !== "metadata_only" &&
    estimatedUsd > policy.confirmThresholdUsd
  ) {
    return {
      allow: false,
      reason: `confirm_threshold_exceeded:${estimatedUsd.toFixed(4)}>${policy.confirmThresholdUsd.toFixed(4)}`,
      requiresApproval: true,
      canRequestApproval: true,
      fallbackModality: "metadata_only",
      estimatedUsd,
    };
  }

  return {
    allow: true,
    reason: "leisure_allowed",
    estimatedUsd,
  };
}
