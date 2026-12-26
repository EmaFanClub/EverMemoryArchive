import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "smol-toml";
import * as sdk from "@prism-shadow/EverMemoryArchive";

import { runAutonomousTurn, type DecisionAudience } from "./autonomous-turn.js";
import { getOrCreateBudgetLedgerForPersona } from "./budget-ledger.js";
import { isChatCapableModelId } from "./model-catalog.js";

type Core = Pick<typeof import("@prismshadow/penguin-core"), "projectConfigPath" | "projectConfigFromTable">;
type DecisionPacket = {
  plan?: object; error?: string; cause?: string;
  usage?: {cache_write:number;cache_read:number;output:number};
};

export function penguinCore(image: string): Promise<Core> {
  return import(pathToFileURL(join(image, "engine.mjs")).href);
}

const project = sdk.DEFAULT_PENGUIN_PROJECT_ID;

export function connection(dataRoot: string, core: Core, cfg?: sdk.EmaGlobalConfig, id = "") {
  const file = core.projectConfigPath(dataRoot, project);
  const config = core.projectConfigFromTable(file, parse(readFileSync(file, "utf8")));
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
  return { model: {provider:model.provider,model_id:model.model_id}, price, hold };
}

// A reservation and its settlement live in one call. A cancelled or unmetered
// request leaves its hold intact; never replay the interrupted decision.
export function planner(dataRoot: string, cfg: sdk.EmaGlobalConfig, id: string, dir: string,
                        signal: AbortSignal, core: Core, audience?: () => DecisionAudience | undefined) {
  const role = join(cfg.personasDir, id);
  const root = join(dir, "spaces");
  return async (view: object, modulePath: string) => {
    const fresh = sdk.loadEmaGlobalConfig(cfg.configPath);
    if (fresh.personasDir !== cfg.personasDir) throw Error("invalid_binding");
    const ledger = getOrCreateBudgetLedgerForPersona(id, cfg.personasDir);
    if (!ledger || signal.aborted) throw Error("disconnected");
    const { model, price, hold } = connection(dataRoot, core, fresh, id);
    const { policy, leisure: money } = ledger.getSummary(fresh.budget);
    const clock = sdk.getLocalTimeParts(Date.now(), policy.timeZone);
    // Local prompt assembly can fail. Do not spend or reserve for an unsent turn.
    let ticket: string | undefined;
    let blocked = false;
    const reserve = () => {
      signal.throwIfAborted();
      ticket = ledger.reserveLife(fresh.budget, hold, model.provider, model.model_id);
      if (!ticket) { blocked = true; throw Error("budget_limit"); }
    };
    const state = { ...view, time: clock.localTimeText, budgetUSD: { currency: "USD",
      dailyLeft: money.dailyRemainingUsd, monthlyLeft: money.monthlyRemainingUsd, reserve: hold } };
    const { decide } = await import(pathToFileURL(join(modulePath, "turn.mjs")).href);
    const packet = await runAutonomousTurn<DecisionPacket>({ role, dataRoot, configPath:cfg.configPath, model, signal, audience, reserve },
      (runActor, assembleActorTurn) => decide({ state, role, actorId: id, sub: "personas/" + id, runActor, assembleActorTurn, root, signal,
      sdk: { WorldActionRegistry: sdk.WorldActionRegistry, describeWorldActions: sdk.describeWorldActions,
        describeWorldFacts: sdk.describeWorldFacts, hd0Personal: sdk.hd0Personal, hd0Catalog: sdk.hd0Catalog,
        hd0Local: sdk.hd0Local, hd0Labels: sdk.hd0Labels, hd0House: sdk.hd0House, hd0LifeFacts: sdk.hd0LifeFacts,
        hd0Fixture: sdk.hd0Fixture, hd0Book: sdk.hd0Book, hd0SkillObject: sdk.hd0SkillObject,
        matchesHD0Target: sdk.matchesHD0Target } }));
    signal.throwIfAborted();
    if (!ticket) return blocked ? { error: "budget_limit", renew: Math.ceil(clock.dayEndMs / 1000) } :
      { error: packet.cause ?? "setup" };
    if (!packet.usage) return { error: packet.cause ?? "usage" };
    const { cache_write: input, cache_read: cached, output } = packet.usage;
    if (![input, cached, output].every(n => Number.isSafeInteger(n) && n >= 0) || ![input, cached, output].some(Boolean))
      return { error: packet.cause ?? "usage" };
    const cost = (input * price.cache_write + cached * price.cache_read + output * price.output) / 1e6;
    ledger.settleLife(ticket, Math.max(0.000001, cost), input + cached, output);
    if (cost > hold) throw Error("budget_limit");
    if (packet.error || !packet.plan) return { error: packet.cause ?? "action" };
    return packet;
  };
}
