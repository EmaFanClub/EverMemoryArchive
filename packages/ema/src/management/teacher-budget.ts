import { setTimeout as delay } from "node:timers/promises";
import type { CliCommandCaller } from "@prismshadow/penguin-core/cli";
import { DEFAULT_BUDGET_POLICY } from "@prism-shadow/ema-budget/pricing-policy.js";
import { DEFAULT_PENGUIN_PROJECT_ID as project } from "@prism-shadow/ema-penguin/paths.js";
import { getLocalTimeParts } from "@prism-shadow/ema-budget/local-clock.js";
import { resolveEmaConfig, type EmaPaths } from "../environment.js";
import { openBudgetLedger } from "../budget-ledger.js";
import { publishedInstance } from "../personas/persona-store.js";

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
        if (!Number.isFinite(costUsd) || costUsd < 0.0000005 || publishedInstance(personasDir, id) !== instance) continue;
        using ledger = openBudgetLedger(id, personasDir, instance);
        ledger?.recordSpend({
          track: "essential", category: "teacher", costUsd, createdAtMs: last,
          summary: "Teacher 设置 · 已计价区间", trigger: "user_request",
        });
      }
    };
  };
}
