import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { CliCommandCaller } from "@prismshadow/penguin-core/cli";
import { assertSafeId, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import { DEFAULT_BUDGET_POLICY, EmaBudgetLedger, sessionCharge, sessionPricing, type BudgetSpendEntryInput, type EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { DEFAULT_PENGUIN_PROJECT_ID as project, publishedInstance } from "./paths.js";
import { resolveEmaConfig, type EmaGlobalConfig, type EmaPaths } from "./project.js";
import { actorModelPreference, projectChatModel } from "./model-catalog.js";
import type { PersistentSessionResponse } from "./sse-stream.js";

// SQLite owns the shared state. The caller owns only this operation's connection.
export function openBudgetLedger(personaId: string, personasDir: string, instance?: string) {
  const id = assertSafeId(personaId, "persona id");
  const home = path.join(personasDir, id);
  if (!fs.existsSync(home)) return null;
  const subject = publishedInstance(personasDir, id) ?? "";
  if (instance !== undefined && instance !== subject) throw Error("Actor changed before settlement");
  return new EmaBudgetLedger(path.join(home, "budget.sqlite"), { subject });
}

export function companionBudget(cfg: EmaGlobalConfig, id: string | null, patch?: Partial<EmaBudgetPolicyConfig>, instance?: string) {
  using ledger = id ? openBudgetLedger(id, cfg.personasDir) : null;
  if (instance !== undefined && ledger?.subject !== instance) return;
  let changed = false;
  if (patch) {
    if (!ledger) return;
    try { changed = ledger.updatePolicy(patch); }
    catch (error) { return { error }; }
  }
  const summary = EmaBudgetLedger.summary(ledger, cfg.budget);
  return { changed, policy: summary.policy, summary };
}

export function settleApproval(
  cfg: EmaGlobalConfig, personaId: string, id: string, decision: "approved" | "denied", note?: string,
) {
  using ledger = openBudgetLedger(personaId, cfg.personasDir);
  if (!ledger) return;
  const approval = ledger.resolveApproval(id, decision, ledger.now(), note);
  return approval && { approval, summary: ledger.getSummary(cfg.budget) };
}

export function recordSessionBudgetSpend({ personaId, personasDir, instance, metrics, ...entry }: {
  personaId: string;
  personasDir: string;
  instance?: string;
  track: BudgetSpendEntryInput["track"];
  category: BudgetSpendEntryInput["category"];
  world?: string;
  provider?: string;
  model?: string;
  metrics?: Parameters<typeof sessionCharge>[0];
  summary: string;
  trigger: NonNullable<BudgetSpendEntryInput["trigger"]>;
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
  const { config, entry } = await projectChatModel(dataRoot, project, actorModelPreference(cfg, id));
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

// The host owns pricing. Only the cost of this caller's approved interval is needed.
export interface SetupUsage {
  dailyCostForSessions(project: string, sessions: readonly string[], from: string, to: string):
    Promise<readonly { cost: number }[]>;
}

const windowMs = 120_000;
type Start = { since: number; id?: string; instance?: string };

// One short interval from inspection to an applied change. No entire-agent
// totals, session transcripts, durable session IDs or replay after a restart.
export function teacherMeter(runtime: EmaPaths, usage: SetupUsage) {
  const starts = new Map<string, Start>();
  return (caller: CliCommandCaller | undefined) => {
    if (!caller?.isAdmin || caller.projectId !== project || !caller.sessionId || !caller.agentId) return;
    const session = caller.sessionId;
    const key = JSON.stringify([caller.userId, caller.agentId, session]);
    const end = Date.now();
    // Claim before any await. Concurrent commands cannot consume the same interval.
    const start = starts.get(key);
    starts.delete(key);
    return async (mode: "inspect" | "apply", id?: string) => {
      const { personasDir, budget } = resolveEmaConfig(runtime);
      const instance = id ? publishedInstance(personasDir, id) : undefined;
      if (id && !instance) return;
      if (mode === "inspect") {
        const now = Date.now();
        for (const [k, t] of starts) if (now - t.since > windowMs) starts.delete(k);
        starts.set(key, { since: now + 1, id, instance }); // host bounds are inclusive
        return;
      }
      if (!id || !start || end < start.since || end - start.since > windowMs) return;
      if (start.id && (start.id !== id || start.instance !== instance)) return;

      // Slice at the ledger's midnight, not the server's. Use Penguin's tiered
      // pricing; the host omits unpriced requests. Never invent a fallback cost.
      const { dayEndMs } = getLocalTimeParts(start.since, budget?.timeZone ?? DEFAULT_BUDGET_POLICY.timeZone);
      for (const [first, last] of [[start.since, Math.min(end, dayEndMs - 1)], [dayEndMs, end]]) {
        if (first > last) continue;
        const rows = await Promise.race([
          usage.dailyCostForSessions(project, [session], new Date(first).toISOString(), new Date(last).toISOString()),
          delay(1000, [], { ref: false }),
        ]);
        if (rows.some(r => !Number.isFinite(r.cost) || r.cost < 0)) continue;
        const costUsd = rows.reduce((sum, row) => sum + row.cost, 0);
        if (!Number.isFinite(costUsd) || costUsd < 0.0000005) continue;
        using ledger = openBudgetLedger(id, personasDir, instance);
        ledger?.recordSpend({
          track: "essential", category: "teacher", costUsd, createdAtMs: last,
          summary: "Teacher 设置 · 已计价区间", trigger: "user_request",
        });
      }
    };
  };
}
