import * as fs from "node:fs";
import * as path from "node:path";
import {
  EmaBudgetLedger,
  computeActualTokenCostUsd,
  type EmaBudgetCategory,
  type EmaBudgetTrack,
} from "@prism-shadow/EverMemoryArchive";
import { asRecord, assertSafeId, warnNonFatal } from "../shared.js";

const budgetLedgersByPath = new Map<string, EmaBudgetLedger>();
const syncedDreamTelemetryOffsetByPath = new Map<string, number>();

export function getOrCreateBudgetLedgerForPersona(
  personaId: string,
  personasDir: string,
): EmaBudgetLedger | null {
  const safeId = assertSafeId(personaId, "persona id");
  const personaDir = path.join(personasDir, safeId);
  if (!fs.existsSync(personaDir)) return null;
  const dbPath = path.join(personaDir, "budget.sqlite");
  let ledger = budgetLedgersByPath.get(dbPath);
  if (!ledger) {
    ledger = new EmaBudgetLedger(dbPath);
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
  syncedDreamTelemetryOffsetByPath.clear();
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
    const prevOffset = syncedDreamTelemetryOffsetByPath.get(telemetryPath) ?? 0;
    if (stat.size <= prevOffset) return;

    const raw = fs.readFileSync(telemetryPath, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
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
        const cachedTokens = Number(rec.cachedTokens || metrics.cachedTokens || 0);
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
                  promptTokens: promptTokens === 0 && cachedTokens === 0 ? 1200 : promptTokens,
                  cachedTokens,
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
    syncedDreamTelemetryOffsetByPath.set(telemetryPath, stat.size);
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
    cachedTokens?: number;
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
    const cachedTokens = Number(input.metrics?.cachedTokens || 0);
    const responseTokens = Number(input.metrics?.responseTokens || 0);
    const rawCost =
      typeof input.metrics?.costUsd === "number" && input.metrics.costUsd > 0
        ? input.metrics.costUsd
        : promptTokens > 0 || cachedTokens > 0 || responseTokens > 0
          ? computeActualTokenCostUsd({
              modelId: input.model,
              promptTokens,
              cachedTokens,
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
