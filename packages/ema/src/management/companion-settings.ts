import type { EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { USD_TO_RMB } from "../currency.js";
import type { ActorStatus, Actors } from "../actors/actor-host.js";
import { openBudgetLedger } from "../budget-ledger.js";
import { publishedInstance } from "../personas/persona-store.js";
import { canSelectStudioVoice, studioVoice } from "./studio-voice.js";

export type ActorControl = Pick<Actors, "status" | "create" | "setEnabled" | "canEnrol">;
const MANAGED_STATES = new Set(["online", "offline", "paused", "starting"]);
const tag = (value?: string) =>
  value && /^[a-z][a-z0-9_]{0,47}$/.test(value) ? value : undefined;

// Return only bounded status fields. A host failure must not hide a committed
// persona, expose its private state, or turn an inspection into a restart.
export async function actorResult(
  host: ActorControl | undefined,
  id: string,
  change?: { action: "create" | "setEnabled"; enabled: boolean },
): Promise<ActorStatus> {
  if (!host) return { state: "offline", reason: "host_missing" };
  try {
    let status: ActorStatus;
    if (change?.action === "create") {
      if (!host.create) return { state: "offline", reason: "host_missing" };
      status = await host.create(id, change.enabled);
    } else {
      status = host.status(id);
      if (change && MANAGED_STATES.has(status.state)) {
        if (!host.setEnabled) return { state: "offline", reason: "host_missing" };
        status = await host.setEnabled(id, change.enabled);
      }
    }
    const { state, reason, nextAt, activity, attention } = status;
    if (state !== "unmanaged" && !MANAGED_STATES.has(state))
      return { state: "offline", reason: "disconnected" };
    return {
      state,
      reason: tag(reason),
      nextAt: Number.isSafeInteger(nextAt) ? nextAt : undefined,
      activity: tag(activity),
      attention: tag(attention),
    };
  } catch {
    return { state: "offline", reason: "disconnected" };
  }
}

const reached = (state: ActorStatus["state"], enabled: boolean) =>
  enabled ? state === "online" || state === "starting" : state === "paused";

export async function setActivity(host: ActorControl | undefined, id: string, enabled: boolean) {
  const actor = await actorResult(host, id, { action: "setEnabled", enabled });
  return { ok: reached(actor.state, enabled), id, stage: actor.state, actor };
}

// Only Studio can explicitly enrol an already published but unmanaged profile.
// Looking at it (or asking Teacher to resume it) never grants that permission.
export function studioActivity(actors: ActorControl, id: string) {
  const current = actors.status(id);
  const enrol = current.state === "unmanaged";
  const set = enrol
    ? actors.canEnrol?.(id) && actors.create?.bind(actors)
    : MANAGED_STATES.has(current.state) && actors.setEnabled?.bind(actors);
  if (!set) return;
  return {
    current, reason: tag(current.reason),
    async change(enabled: boolean) {
      if (enrol && !enabled) return;
      const unchanged = reached(current.state, enabled);
      const actor = unchanged ? current : await set(id, enabled);
      return { actor, unchanged, ok: reached(actor.state, enabled), reason: tag(actor.reason) };
    },
  };
}

type Tone = { voice_id: string } | { inherit: true };
export function toneSetting(cfg: EmaGlobalConfig, id: string, tts?: EmaTtsSynthesizer | null, change?: Tone) {
  const voice = studioVoice(cfg, id);
  if (!voice) return { ok: false, stage: "unmanaged" };
  const canSelectVoice = canSelectStudioVoice(tts);
  // Clearing an override must still work after the provider was disabled.
  const select = change && "voice_id" in change ? change.voice_id : undefined;
  if (select !== undefined && !canSelectVoice) return { ok: false, stage: "not_configured" };
  const result = change ? voice.change(select) : { ok: true, stage: "status" };
  const selected = voice.read() ?? null;
  const configured = selected ? canSelectVoice : !!tts?.isConfigured;
  return { ...result, id, configured, canSelectVoice, selected };
}

export function allowance(cfg: EmaGlobalConfig, id: string, patch: Partial<EmaBudgetPolicyConfig>) {
  const instance = publishedInstance(cfg.personasDir, id);
  if (!instance) return { ok: false, stage: "unmanaged" };
  using ledger = openBudgetLedger(id, cfg.personasDir);
  if (!ledger || ledger.subject !== instance) return { ok: false, stage: "unmanaged" };
  const change = Object.keys(patch).length > 0;
  const changed = change && ledger.updatePolicy(patch);
  const { policy, leisure } = ledger.getSummary(cfg.budget);
  const cny = (amount: number) => Number((amount * USD_TO_RMB).toFixed(2));
  return {
    ok: true, id, stage: changed ? "saved" : change ? "unchanged" : "status",
    leisure: { mode: policy.mode, dailyCny: cny(leisure.dailyCapUsd), monthlyCny: cny(leisure.monthlyCapUsd),
      dailyCapped: leisure.dailyCapped, monthlyCapped: leisure.monthlyCapped, cnyPerUsd: USD_TO_RMB },
  };
}
