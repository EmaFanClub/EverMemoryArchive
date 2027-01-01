import * as fs from "node:fs";
import * as path from "node:path";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import {
  sessionCharge, sessionPricing, type EmaBudgetCategory, type EmaBudgetTrack,
} from "@prism-shadow/ema-budget/pricing-policy.js";
import { assertSafeId, warnNonFatal } from "./shared.js";

import { actorModelPreference, projectChatModel } from "./model-catalog.js";
import { publishedInstance } from "./personas/persona-store.js";

// SQLite owns the shared state. The caller owns only this operation's connection.
export function openBudgetLedger(personaId: string, personasDir: string, instance?: string) {
  const id = assertSafeId(personaId, "persona id");
  const home = path.join(personasDir, id);
  if (!fs.existsSync(home)) return null;
  const subject = publishedInstance(personasDir, id) ?? "";
  if (instance !== undefined && instance !== subject) throw Error("Actor changed before settlement");
  return new EmaBudgetLedger(path.join(home, "budget.sqlite"), { subject });
}

export function recordSessionBudgetSpend({ personaId, personasDir, instance, metrics, ...entry }: {
  personaId: string;
  personasDir: string;
  instance?: string;
  track: EmaBudgetTrack;
  category: EmaBudgetCategory;
  world?: string;
  provider?: string;
  model?: string;
  metrics?: Parameters<typeof sessionCharge>[0];
  summary: string;
  trigger: "user_request" | "idle_wakeup" | "background_dream" | "manual_test";
}): void {
  try {
    const charge = sessionCharge(metrics, entry.model);
    if (!charge) return;
    using ledger = openBudgetLedger(personaId, personasDir, instance);
    ledger?.recordSpend({ ...entry, ...charge });
  } catch (err) {
    warnNonFatal("budget-ledger:record-spend", err);
  }
}

export async function pricedModel(dataRoot: string, cfg: EmaGlobalConfig, id: string) {
  const { config, entry } = await projectChatModel(dataRoot, DEFAULT_PENGUIN_PROJECT_ID, actorModelPreference(cfg, id));
  return { config, model: { provider: entry.provider, model_id: entry.model_id }, ...sessionPricing(entry.pricing) };
}

// Reserve before submission. Actual usage affects the next budget check,
// not whether the completed turn can be saved.
export async function leisureMeter(dataRoot:string,cfg:EmaGlobalConfig,id:string,world:string|null) {
  const {model,costUsd,hold}=await pricedModel(dataRoot,cfg,id);
  const ledger=openBudgetLedger(id,cfg.personasDir);
  if (!ledger) throw Error("disconnected");
  let ticket:string|undefined;
  return {
    model,
    [Symbol.dispose]() { ledger.close(); },
    reserve() {
      ticket=ledger.reserveLeisure(cfg.budget,hold,model.provider,model.model_id,world);
      if (!ticket) throw Object.assign(Error("budget_limit"), {
        renew: Math.ceil(getLocalTimeParts(Date.now(),ledger.policy(cfg.budget).timeZone).dayEndMs/1000),
      });
    },
    settle(metrics?:PersistentSessionResponse["metrics"]) {
      // No confirmed usage: keep the original hold, not a failed task or a free turn.
      if (!ticket || !metrics) return;
      const { promptTokens, cachedTokens, responseTokens } = metrics;
      const charge = sessionCharge({ promptTokens, cachedTokens, responseTokens,
        costUsd: costUsd(promptTokens, cachedTokens, responseTokens) });
      if (!charge) return;
      try {
        ledger.settleLeisure(ticket, Math.max(0.000001, charge.costUsd), charge.promptTokens, charge.responseTokens, world);
      } catch (err) {
        warnNonFatal("budget-ledger:settle", err);
      }
    },
  };
}
