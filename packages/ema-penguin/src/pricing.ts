/**
 * @prism-shadow/ema - Penguin Project-Config Model Pricing & Metrics Helpers
 *
 * Reads model pricing from PenguinHarness's `.project_config.toml` (`[[models]]` `pricing`
 * matching `@prismshadow/penguin-core`'s `ModelPricing` schema: `cache_read`, `cache_write`,
 * `output` in USD per million tokens), falling back to built-in estimates only when no project
 * pricing entry is available.
 */

import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { loadEmaGlobalConfig } from "./project.js";
import type { LlmCallMetrics } from "./sse-stream.js";

export interface ModelPricingRates {
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

const FALLBACK_MODEL_PRICING_PER_M: Record<string, ModelPricingRates> = {
  "gemini-3.8-flash": { cacheRead: 0.075, cacheWrite: 0.75, output: 3.75 },
  "gemini-3.6-flash": { cacheRead: 0.075, cacheWrite: 0.75, output: 3.75 },
  "gemini-4-argon": { cacheRead: 0.1, cacheWrite: 2.0, output: 10.0 },
  "gemini-3.5-flash": { cacheRead: 0.15, cacheWrite: 1.5, output: 9.0 },
  "gemini-3.5-flash-lite": { cacheRead: 0.03, cacheWrite: 0.3, output: 2.5 },
  "gemini-3.1-flash-lite": { cacheRead: 0.025, cacheWrite: 0.25, output: 1.5 },
  "gemini-3.1-pro-preview": { cacheRead: 0.2, cacheWrite: 2.0, output: 12.0 },
  "deepseek-flash": { cacheRead: 0.005714, cacheWrite: 0.285714, output: 1.142857 },
  "deepseek-v4-pro": { cacheRead: 0.042857, cacheWrite: 1.285714, output: 3.857143 },
};

let cachedProjectPricing: {
  configPath: string;
  mtimeMs: number;
  size: number;
  byModelId: Map<string, ModelPricingRates>;
  byProviderModel: Map<string, ModelPricingRates>;
} | null = null;

function resolveDefaultProjectConfigPath(): string | null {
  try {
    const appDataDir = loadEmaGlobalConfig().appDataDir;
    const candidate = path.join(appDataDir, ".project_config.toml");
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function loadProjectPricingTable(projectConfigPath?: string): {
  byModelId: Map<string, ModelPricingRates>;
  byProviderModel: Map<string, ModelPricingRates>;
} | null {
  const cfgPath = projectConfigPath || resolveDefaultProjectConfigPath();
  if (!cfgPath || !fs.existsSync(cfgPath)) return null;
  try {
    const stat = fs.statSync(cfgPath);
    if (
      cachedProjectPricing &&
      cachedProjectPricing.configPath === cfgPath &&
      cachedProjectPricing.mtimeMs === stat.mtimeMs &&
      cachedProjectPricing.size === stat.size
    ) {
      return cachedProjectPricing;
    }
    const parsed = parseToml(fs.readFileSync(cfgPath, "utf8")) as {
      models?: Array<{
        provider?: unknown;
        model_id?: unknown;
        pricing?: {
          cache_read?: unknown;
          cache_write?: unknown;
          output?: unknown;
        };
      }>;
    };
    const byModelId = new Map<string, ModelPricingRates>();
    const byProviderModel = new Map<string, ModelPricingRates>();
    if (Array.isArray(parsed?.models)) {
      for (const entry of parsed.models) {
        const modelId = typeof entry?.model_id === "string" ? entry.model_id.trim() : "";
        const provider = typeof entry?.provider === "string" ? entry.provider.trim() : "";
        const pr = entry?.pricing;
        if (
          modelId &&
          pr &&
          typeof pr.cache_read === "number" &&
          Number.isFinite(pr.cache_read) &&
          pr.cache_read >= 0 &&
          typeof pr.cache_write === "number" &&
          Number.isFinite(pr.cache_write) &&
          pr.cache_write >= 0 &&
          typeof pr.output === "number" &&
          Number.isFinite(pr.output) &&
          pr.output >= 0
        ) {
          const rates: ModelPricingRates = {
            cacheRead: pr.cache_read,
            cacheWrite: pr.cache_write,
            output: pr.output,
          };
          if (!byModelId.has(modelId)) byModelId.set(modelId, rates);
          if (provider) byProviderModel.set(`${provider}::${modelId}`, rates);
        }
      }
    }
    cachedProjectPricing = {
      configPath: cfgPath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      byModelId,
      byProviderModel,
    };
    return cachedProjectPricing;
  } catch {
    return null;
  }
}

export function resolveModelPricing(
  modelId: string | undefined,
  options?: { provider?: string; projectConfigPath?: string },
): ModelPricingRates {
  const targetModel = (modelId || "gemini-3.8-flash").trim();
  const table = loadProjectPricingTable(options?.projectConfigPath);
  if (table) {
    if (options?.provider) {
      const exact = table.byProviderModel.get(`${options.provider.trim()}::${targetModel}`);
      if (exact) return exact;
    }
    const byId = table.byModelId.get(targetModel);
    if (byId) return byId;
  }
  return (
    FALLBACK_MODEL_PRICING_PER_M[targetModel] || FALLBACK_MODEL_PRICING_PER_M["gemini-3.8-flash"]
  );
}

export function estimateCostUsd(
  modelId: string | undefined,
  cachedTokens: number,
  promptTokens: number,
  outputTokens: number,
  options?: { provider?: string; projectConfigPath?: string },
): number {
  const pricing = resolveModelPricing(modelId, options);
  const cost =
    (cachedTokens / 1_000_000) * pricing.cacheRead +
    (promptTokens / 1_000_000) * pricing.cacheWrite +
    (outputTokens / 1_000_000) * pricing.output;
  return Number(cost.toFixed(6));
}

export function emptyMetrics(): LlmCallMetrics {
  return {
    latencyMs: 0,
    promptTokens: 0,
    cachedTokens: 0,
    thoughtsTokens: 0,
    responseTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

export function sumMetrics(list: LlmCallMetrics[]): LlmCallMetrics {
  return list.reduce(
    (acc, m) => ({
      latencyMs: acc.latencyMs + m.latencyMs,
      promptTokens: acc.promptTokens + m.promptTokens,
      cachedTokens: acc.cachedTokens + m.cachedTokens,
      thoughtsTokens: acc.thoughtsTokens + m.thoughtsTokens,
      responseTokens: acc.responseTokens + m.responseTokens,
      totalTokens: acc.totalTokens + m.totalTokens,
      costUsd: Number((acc.costUsd + m.costUsd).toFixed(6)),
    }),
    emptyMetrics(),
  );
}
