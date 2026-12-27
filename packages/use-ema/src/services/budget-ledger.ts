import * as fs from "node:fs";
import * as path from "node:path";
import {
  EmaBudgetLedger, DEFAULT_PENGUIN_PROJECT_ID, getLocalTimeParts, type EmaGlobalConfig, type PersistentSessionResponse,
  computeActualTokenCostUsd,
  type EmaBudgetCategory,
  type EmaBudgetTrack,
} from "@prism-shadow/EverMemoryArchive";
import { asRecord, assertSafeId, warnNonFatal } from "../shared.js";

import { parse } from "smol-toml";
import { isChatCapableModelId } from "./model-catalog.js";
import { publishedInstance } from "./persona-store.js";

const budgetLedgersByPath = new Map<string, EmaBudgetLedger>();
const syncedDreamTelemetryCursorByPath = new Map<
  string,
  { ino: number; offset: number; remainder: string }
>();

export function getOrCreateBudgetLedgerForPersona(
  personaId: string,
  personasDir: string,
): EmaBudgetLedger | null {
  const safeId = assertSafeId(personaId, "persona id");
  const personaDir = path.join(personasDir, safeId);
  if (!fs.existsSync(personaDir)) return null;
  const dbPath = path.join(personaDir, "budget.sqlite");
  const subject = publishedInstance(personasDir, safeId) ?? "";
  let ledger = budgetLedgersByPath.get(dbPath);
  if (!ledger || ledger.subject !== subject) {
    ledger?.close();
    syncedDreamTelemetryCursorByPath.delete(path.join(personaDir, "dream-telemetry.jsonl"));
    ledger = new EmaBudgetLedger(dbPath, { subject });
    budgetLedgersByPath.set(dbPath, ledger);
  }
  return ledger;
}

export function closeAllBudgetLedgers(): void {
  for (const ledger of budgetLedgersByPath.values()) {
    try {
      ledger.close();
    } catch (err) {
      warnNonFatal("budget-ledger:close", err);
    }
  }
  budgetLedgersByPath.clear();
  syncedDreamTelemetryCursorByPath.clear();
}

export function syncDreamTelemetryIntoBudgetLedger(
  personaId: string,
  personasDir: string,
  ledger: EmaBudgetLedger,
): void {
  try {
    const safeId = assertSafeId(personaId, "persona id");
    const telemetryPath = path.join(personasDir, safeId, "dream-telemetry.jsonl");
    if (!fs.existsSync(telemetryPath)) return;
    const stat = fs.statSync(telemetryPath);
    const prev = syncedDreamTelemetryCursorByPath.get(telemetryPath);
    const rotatedOrTruncated = !prev || prev.ino !== stat.ino || stat.size < prev.offset;
    const startOffset = rotatedOrTruncated ? 0 : prev.offset;
    if (stat.size <= startOffset) return;

    const bytesToRead = stat.size - startOffset;
    const buf = Buffer.allocUnsafe(bytesToRead);
    const fd = fs.openSync(telemetryPath, "r");
    let bytesRead = 0;
    try {
      bytesRead = fs.readSync(fd, buf, 0, bytesToRead, startOffset);
    } finally {
      fs.closeSync(fd);
    }
    const chunk = (rotatedOrTruncated ? "" : prev.remainder) + buf.subarray(0, bytesRead).toString("utf8");
    const lastNewlineIdx = chunk.lastIndexOf("\n");
    const completePortion = lastNewlineIdx >= 0 ? chunk.slice(0, lastNewlineIdx) : "";
    const nextRemainder = lastNewlineIdx >= 0 ? chunk.slice(lastNewlineIdx + 1) : chunk;
    const lines = completePortion
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    const existingKeys = new Set(
      ledger
        .listRecentEntries(200)
        .filter((e) => e.category === "dream_d0" || e.category === "dream_d1")
        .map((e) => `${e.category}:${e.createdAtMs}`),
    );
    for (const line of lines.slice(-100)) {
      try {
        const rec = asRecord(JSON.parse(line));
        const metrics = asRecord(rec.metrics);
        const ts =
          typeof rec.timestamp === "string"
            ? Date.parse(rec.timestamp)
            : typeof rec.atMs === "number"
              ? rec.atMs
              : Date.now();
        if (!Number.isFinite(ts)) continue;
        const kindRaw = String(rec.kind || rec.phase || rec.stage || "").toLowerCase();
        const category: EmaBudgetCategory = kindRaw.includes("d1") ? "dream_d1" : "dream_d0";
        const key = `${category}:${Math.floor(ts)}`;
        if (existingKeys.has(key)) continue;

        const promptTokens = Number(rec.promptTokens || metrics.promptTokens || 0);
        const responseTokens = Number(rec.responseTokens || metrics.responseTokens || 0);
        const recCost = typeof rec.costUsd === "number" ? rec.costUsd : 0;
        const metricCost = typeof metrics.costUsd === "number" ? metrics.costUsd : 0;
        const costUsd =
          recCost > 0
            ? recCost
            : metricCost > 0
              ? metricCost
              : computeActualTokenCostUsd({
                  modelId: String(rec.modelId || rec.model || "deepseek-flash"),
                  promptTokens: promptTokens || 1200,
                  responseTokens: responseTokens || 240,
                });

        ledger.recordSpend({
          track: "essential",
          category,
          createdAtMs: Math.floor(ts),
          provider: rec.provider ? String(rec.provider) : null,
          model: rec.modelId || rec.model ? String(rec.modelId || rec.model) : null,
          promptTokens,
          responseTokens,
          costUsd,
          summary: category === "dream_d1" ? "后台长期记忆压缩 (D1)" : "后台短期记忆归档 (D0)",
          trigger: "background_dream",
        });
        existingKeys.add(key);
      } catch (err) {
        warnNonFatal("budget-ledger:telemetry-line", err);
      }
    }
    syncedDreamTelemetryCursorByPath.set(telemetryPath, {
      ino: stat.ino,
      offset: startOffset + bytesRead,
      remainder: nextRemainder,
    });
  } catch (err) {
    warnNonFatal("budget-ledger:telemetry-sync", err);
  }
}

export function recordSessionBudgetSpend(input: {
  personaId: string;
  personasDir: string;
  track: EmaBudgetTrack;
  category: EmaBudgetCategory;
  world?: string;
  provider?: string;
  model?: string;
  metrics?: {
    promptTokens?: number;
    responseTokens?: number;
    costUsd?: number;
  };
  summary: string;
  trigger: "user_request" | "idle_wakeup" | "background_dream" | "manual_test";
}): void {
  try {
    const ledger = getOrCreateBudgetLedgerForPersona(input.personaId, input.personasDir);
    if (!ledger) return;
    const promptTokens = Number(input.metrics?.promptTokens || 0);
    const responseTokens = Number(input.metrics?.responseTokens || 0);
    const rawCost =
      typeof input.metrics?.costUsd === "number" && input.metrics.costUsd > 0
        ? input.metrics.costUsd
        : promptTokens > 0 || responseTokens > 0
          ? computeActualTokenCostUsd({
              modelId: input.model,
              promptTokens,
              responseTokens,
            })
          : computeActualTokenCostUsd({
              modelId: input.model,
              promptTokens: 1500,
              responseTokens: 180,
            });
    ledger.recordSpend({
      track: input.track,
      category: input.category,
      world: input.world ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      promptTokens,
      responseTokens,
      costUsd: rawCost,
      summary: input.summary,
      trigger: input.trigger,
    });
  } catch (err) {
    warnNonFatal("budget-ledger:record-spend", err);
  }
}

export async function pricedModel(dataRoot: string, cfg: EmaGlobalConfig, id: string) {
  const {projectConfigPath,projectConfigFromTable} = await import("@prismshadow/penguin-core");
  const file = projectConfigPath(dataRoot, DEFAULT_PENGUIN_PROJECT_ID);
  const config = projectConfigFromTable(file, parse(fs.readFileSync(file, "utf8")));
  const preferred = cfg?.model?.personas?.[id];
  const model = {
    provider: preferred?.provider || cfg?.model?.provider || config.default_model?.provider,
    model_id: preferred?.modelId || cfg?.model?.modelId || config.default_model?.model_id,
  };
  const entry = config.models.find(m => m.provider === model?.provider && m.model_id === model.model_id);
  if (!model.provider || !model.model_id || !entry || !isChatCapableModelId(model.model_id)) throw Error("model_missing");
  const price = entry.pricing;
  if (!price || price.unit !== "usd_per_mtok" ||
      ![price.cache_read, price.cache_write, price.output].every(n => Number.isFinite(n) && n >= 0) ||
      !price.cache_write || !price.output) throw Error("pricing_missing");
  // Preserve the existing reservation floor, not a claim that a warm session
  // has no history. Charge the actual uncached, cached and output counts.
  const hold = (16384 * Math.max(price.cache_write, price.cache_read) + 1024 * price.output) / 1e6;
  return { config, model: {provider:model.provider,model_id:model.model_id}, price, hold };
}

// Reserve immediately before submission, not when a World changes. Meter
// every response before handing it to the actor.
export async function leisureMeter(dataRoot:string,cfg:EmaGlobalConfig,id:string) {
  const ledger=getOrCreateBudgetLedgerForPersona(id,cfg.personasDir);
  if (!ledger) throw Error("disconnected");
  const {model,price,hold}=await pricedModel(dataRoot,cfg,id);
  const {policy}=ledger.getSummary(cfg.budget);
  let ticket:string|undefined;
  const limit = () => Object.assign(Error("budget_limit"), {
    renew: Math.ceil(getLocalTimeParts(Date.now(),policy.timeZone).dayEndMs/1000),
  });
  return {
    model,
    reserve() {
      ticket=ledger.reserveLeisure(cfg.budget,hold,model.provider,model.model_id);
      if (!ticket) throw limit();
    },
    settle({promptTokens:input,cachedTokens:cached,responseTokens:output}:PersistentSessionResponse["metrics"]) {
      if (!ticket || ![input,cached,output].every(n=>Number.isSafeInteger(n)&&n>=0) || ![input,cached,output].some(Boolean))
        throw Error("usage");
      const cost=(input*price.cache_write+cached*price.cache_read+output*price.output)/1e6;
      ledger.settleLeisure(ticket,Math.max(0.000001,cost),input+cached,output);
      if (cost>hold) throw limit();
    },
  };
}
