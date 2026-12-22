import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "smol-toml";
import * as sdk from "@prism-shadow/EverMemoryArchive";

import { assembleActorTurn } from "../studio-chat.js";
import { getOrCreateBudgetLedgerForPersona } from "./budget-ledger.js";
import { isChatCapableModelId } from "./model-catalog.js";

type Core = Pick<typeof import("@prismshadow/penguin-core"), "projectConfigPath" | "projectConfigFromTable" |
  "streamProjectModel" | "usageToTokenCounts" | "mapThinkingLevel">;

export function penguinCore(image: string): Promise<Core> {
  return import(pathToFileURL(join(image, "engine.mjs")).href);
}

const project = sdk.DEFAULT_PENGUIN_PROJECT_ID;

export function connection(dataRoot: string, core: Core) {
  const file = core.projectConfigPath(dataRoot, project);
  const config = core.projectConfigFromTable(file, parse(readFileSync(file, "utf8")));
  const model = config.default_model;
  const entry = config.models.find(m => m.provider === model?.provider && m.model_id === model.model_id);
  if (!model || !entry || !isChatCapableModelId(model.model_id)) throw Error("model_missing");
  const price = entry.pricing;
  if (!price || price.unit !== "usd_per_mtok" ||
      ![price.cache_read, price.cache_write, price.output].every(n => Number.isFinite(n) && n >= 0) ||
      !price.cache_write || !price.output) throw Error("pricing_missing");
  // The existing adapter bounds the entire input to 16 KiB and requests 768 output
  // tokens. Reserve additional room for tokenisation, thinking and transport.
  const hold = (16384 * Math.max(price.cache_write, price.cache_read) + 1024 * price.output) / 1e6;
  return { config, model, price, hold };
}

// A reservation and its settlement live in one call. A cancelled or unmetered
// request leaves its hold intact; never replay the interrupted decision.
export interface LifeAnswer {
  plan: { action: string; seconds: number; revision: number; wish?: unknown;
    review?: { refs?: number[]; feeling?: string } };
  lifeUpdate?: { course: sdk.LifeCourse; audit: {duration?:number; delay?:number} };
  associationUpdate?: { graph: sdk.SemanticGraph };
}
export type Decision = LifeAnswer | { error: string; renew?: number };

export function planner(dataRoot: string, cfg: sdk.EmaGlobalConfig, id: string, dir: string,
                        signal: AbortSignal, core: Core) {
  const role = join(cfg.personasDir, id);
  const root = join(dir, "spaces");
  return async (view: object, modulePath: string): Promise<Decision> => {
    const fresh = sdk.loadEmaGlobalConfig(cfg.configPath);
    if (fresh.personasDir !== cfg.personasDir) throw Error("invalid_binding");
    const ledger = getOrCreateBudgetLedgerForPersona(id, cfg.personasDir);
    if (!ledger || signal.aborted) throw Error("disconnected");
    const { config, model, price, hold } = connection(dataRoot, core);
    const policy = sdk.validateBudgetPolicyConfig(fresh.budget);
    const money = ledger.getSummary(policy).leisure;
    const clock = sdk.getLocalTimeParts(Date.now(), policy.timeZone);
    // Local prompt assembly can fail. Do not spend or reserve for an unsent turn.
    let ticket: string | undefined;
    const metered: Core = { ...core, streamProjectModel(...args) {
      signal.throwIfAborted();
      ticket = ledger.reserveLife(policy, hold, model.provider, model.model_id);
      if (!ticket) throw Error("budget_limit");
      return core.streamProjectModel(...args);
    } };
    const state = { ...view, time: clock.localTimeText, budgetUSD: { currency: "USD",
      dailyLeft: money.dailyRemainingUsd, monthlyLeft: money.monthlyRemainingUsd, reserve: hold } };
    const { decide } = await import(pathToFileURL(join(modulePath, "turn.mjs")).href);
    const packet = await decide({ state, role, actorId: id, sub: "personas/" + id, core: metered,
      config, model, assembleActorTurn, root, signal,
      sdk: { WorldActionRegistry: sdk.WorldActionRegistry, describeWorldActions: sdk.describeWorldActions,
        describeWorldFacts: sdk.describeWorldFacts, hd0Personal: sdk.hd0Personal, hd0Catalog: sdk.hd0Catalog,
        hd0Local: sdk.hd0Local, hd0Labels: sdk.hd0Labels, hd0House: sdk.hd0House, hd0LifeFacts: sdk.hd0LifeFacts,
        hd0Fixture: sdk.hd0Fixture, hd0Book: sdk.hd0Book, hd0SkillObject: sdk.hd0SkillObject,
        matchesHD0Target: sdk.matchesHD0Target } });
    signal.throwIfAborted();
    if (!ticket) return packet.error === "setup" ? { error: "setup" } :
      { error: "budget_limit", renew: Math.ceil(clock.dayEndMs / 1000) };
    const { cache_write: input, cache_read: cached, output } = packet.usage ?? {};
    if (![input, cached, output].every(n => Number.isSafeInteger(n) && n >= 0) || ![input, cached, output].some(Boolean))
      return { error: packet.cause ?? "usage" };
    const cost = (input * price.cache_write + cached * price.cache_read + output * price.output) / 1e6;
    ledger.settleLife(ticket, Math.max(0.000001, cost), input + cached, output);
    if (cost > hold) throw Error("budget_limit");
    if (packet.error || !packet.plan) return { error: packet.cause ?? "action" };
    return packet;
  };
}
