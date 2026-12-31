import * as fs from "node:fs";
import * as path from "node:path";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import {
  computeActualTokenCostUsd, type EmaBudgetCategory, type EmaBudgetTrack,
} from "@prism-shadow/ema-budget/pricing-policy.js";
import { assertSafeId, warnNonFatal } from "../shared.js";

import { actorModelPreference, projectChatModel } from "./model-catalog.js";
import { publishedInstance } from "./persona-store.js";

const budgetLedgersByPath = new Map<string, EmaBudgetLedger>();

function ledgerFor(personaId: string, personasDir: string, instance?: string): EmaBudgetLedger | null {
  const safeId = assertSafeId(personaId, "persona id");
  const personaDir = path.join(personasDir, safeId);
  if (!fs.existsSync(personaDir)) return null;
  const dbPath = path.join(personaDir, "budget.sqlite");
  const subject = publishedInstance(personasDir, safeId) ?? "";
  if (instance !== undefined && instance !== subject) throw Error("Actor changed before settlement");
  let ledger = budgetLedgersByPath.get(dbPath);
  if (!ledger || ledger.subject !== subject) {
    ledger?.close();
    budgetLedgersByPath.delete(dbPath);
    ledger = new EmaBudgetLedger(dbPath, { subject });
    // An in-flight receipt may outlive shutdown. Borrow an existing ledger,
    // but never resurrect the cache just to settle that receipt.
    if (instance === undefined) budgetLedgersByPath.set(dbPath, ledger);
  }
  return ledger;
}

export function getOrCreateBudgetLedgerForPersona(personaId: string, personasDir: string) {
  return ledgerFor(personaId, personasDir);
}

function closeLedger(ledger: EmaBudgetLedger): void {
  try {
    ledger.close();
  } catch (err) {
    warnNonFatal("budget-ledger:close", err);
  }
}

export function closeAllBudgetLedgers(): void {
  for (const ledger of budgetLedgersByPath.values()) closeLedger(ledger);
  budgetLedgersByPath.clear();
}

function validCounts(input: number, cached: number, output: number): boolean {
  return [input, cached, output, input + cached].every(n => Number.isSafeInteger(n) && n >= 0);
}

export function recordSessionBudgetSpend(input: {
  personaId: string;
  personasDir: string;
  instance?: string;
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
  let ledger: EmaBudgetLedger | null = null;
  try {
    if (!input.metrics) return;
    const {promptTokens:uncached = 0, cachedTokens = 0, responseTokens = 0, costUsd} = input.metrics;
    const promptTokens = uncached + cachedTokens;
    if (!validCounts(uncached, cachedTokens, responseTokens) ||
        (costUsd !== undefined && (!Number.isFinite(costUsd) || costUsd < 0)) ||
        (!promptTokens && !responseTokens && !costUsd)) return;
    ledger = ledgerFor(input.personaId, input.personasDir, input.instance);
    if (!ledger) return;
    ledger.recordSpend({
      track: input.track,
      category: input.category,
      world: input.world ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      promptTokens,
      responseTokens,
      costUsd: costUsd ?? computeActualTokenCostUsd({modelId:input.model, promptTokens, responseTokens}),
      summary: input.summary,
      trigger: input.trigger,
    });
  } catch (err) {
    warnNonFatal("budget-ledger:record-spend", err);
  } finally {
    if (ledger && !budgetLedgersByPath.has(ledger.dbPath)) closeLedger(ledger);
  }
}

export async function pricedModel(dataRoot: string, cfg: EmaGlobalConfig, id: string) {
  const { config, entry } = await projectChatModel(dataRoot, DEFAULT_PENGUIN_PROJECT_ID, actorModelPreference(cfg, id));
  const price = entry.pricing;
  if (!price || price.unit !== "usd_per_mtok" ||
      ![price.cache_read, price.cache_write, price.output].every(n => Number.isFinite(n) && n >= 0) ||
      !price.cache_write || !price.output) throw Error("pricing_missing");
  // Preserve the existing reservation floor, not a claim that a warm session
  // has no history. Charge the actual uncached, cached and output counts.
  const hold = (16384 * Math.max(price.cache_write, price.cache_read) + 1024 * price.output) / 1e6;
  return { config, model: {provider:entry.provider,model_id:entry.model_id}, price, hold };
}

// Reserve before submission. Actual usage affects the next budget check,
// not whether the completed turn can be saved.
export async function leisureMeter(dataRoot:string,cfg:EmaGlobalConfig,id:string,world:string|null) {
  const {model,price,hold}=await pricedModel(dataRoot,cfg,id);
  const ledger=getOrCreateBudgetLedgerForPersona(id,cfg.personasDir);
  if (!ledger) throw Error("disconnected");
  let ticket:string|undefined;
  return {
    model,
    reserve() {
      ticket=ledger.reserveLeisure(cfg.budget,hold,model.provider,model.model_id,world);
      if (!ticket) throw Object.assign(Error("budget_limit"), {
        renew: Math.ceil(getLocalTimeParts(Date.now(),ledger.policy(cfg.budget).timeZone).dayEndMs/1000),
      });
    },
    settle(metrics?:PersistentSessionResponse["metrics"]) {
      // No confirmed usage: keep the original hold, not a failed task or a free turn.
      if (!ticket || !metrics) return;
      const {promptTokens:input,cachedTokens:cached,responseTokens:output}=metrics;
      if (!validCounts(input,cached,output) || !(input || cached || output)) return;
      const cost=(input*price.cache_write+cached*price.cache_read+output*price.output)/1e6;
      try {
        ledger.settleLeisure(ticket,Math.max(0.000001,cost),input+cached,output,world);
      } catch (err) {
        warnNonFatal("budget-ledger:settle", err);
      }
    },
  };
}
