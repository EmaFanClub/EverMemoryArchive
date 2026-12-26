import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CliCommandCaller, CliCommandCode } from "@prismshadow/penguin-core/cli";
import {
  DEFAULT_PENGUIN_PROJECT_ID,
  type EmaBudgetPolicyConfig,
  type EmaGlobalConfig,
  type MicroDreamCoordinatorStatus,
} from "@prism-shadow/EverMemoryArchive";
import {
  resolveEmaConfig,
  SAFE_SEGMENT_RE,
  toAgentId,
  worldBindingCandidates,
} from "../shared.js";
import type { UseEmaRoutesDeps } from "../routes.js";
import type { PenguinSetupUsage } from "../index.js";
import { teacherMeter } from "./teacher-budget.js";
import { canSelectStudioVoice, studioVoice } from "./studio-voice.js";
import { handleWorldAndBudgetRoute } from "../routes/world-budget.js";
import type { ActorHost, ActorStatus } from "./actor-host.js";
import { listPersonaIds, listPersonas, publishedInstance } from "./persona-store.js";
import { getOrCreateBudgetLedgerForPersona } from "./budget-ledger.js";
import { allowanceUsd, USD_TO_RMB } from "../currency.js";
import { provisionPersona } from "./provision-persona.js";

import type { AdapterPort } from "../world-client.js";

type Worlds = ReadonlyMap<string, AdapterPort>;
type TeacherHost = Pick<ActorHost, "create" | "status" | "setEnabled">;
type ReadMemory = (id: string) => MicroDreamCoordinatorStatus | undefined;
const MANAGED_STATES = new Set(["online", "offline", "paused", "starting"]);
type Options = {
  name?: string;
  owner?: string;
  summary?: string;
  tone?: string;
  persona?: string;
  pause?: boolean;
  resume?: boolean;
  select?: string;
  dailyCny?: string;
  monthlyCny?: string;
  inherit?: boolean;
  confirm?: boolean;
};
type Node = {
  argument(flag: string, help: string): Node;
  option(flag: string, help: string): Node;
  action(fn: (verb: string, target: string | undefined, opts: Options) => Promise<void>): void;
};

function allowed(caller: CliCommandCaller, cfg: EmaGlobalConfig) {
  if (!caller.sessionId) return !caller.agentId; // interactive administrator
  const id = caller.agentId;
  if (!id || id === "system_agent" || !SAFE_SEGMENT_RE.test(id)) return false;
  const skill = join(
    cfg.appDataDir,
    "agents",
    id,
    "agent_state",
    "skills",
    "ema-teacher",
    "SKILL.md",
  );
  return existsSync(skill) && !listPersonaIds(cfg.personasDir).some((p) => toAgentId(p) === id);
}

// Return only bounded status fields. A host failure must not hide a committed
// persona, expose its private state, or turn an inspection into a restart.
async function actorResult(
  host: TeacherHost | undefined,
  id: string,
  change?: { action: "create" | "setEnabled"; enabled: boolean },
): Promise<ActorStatus> {
  if (!host) return { state: "offline", reason: "host_missing" };
  try {
    let status: ActorStatus;
    if (change?.action === "create") {
      status = await host.create(id, change.enabled);
    } else {
      status = host.status(id);
      if (change && MANAGED_STATES.has(status.state))
        status = await host.setEnabled(id, change.enabled);
    }
    const { state, reason, nextAt, activity, attention } = status;
    if (state !== "unmanaged" && !MANAGED_STATES.has(state))
      return { state: "offline", reason: "disconnected" };
    const tag = (value?: string) =>
      value && /^[a-z][a-z0-9_]{0,47}$/.test(value) ? value : undefined;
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

// Never pass /world-config, plugin status, errors or creation responses through to a model.
// This reads mounted adapters, not the UI's list of requested installations.
async function inspect(cfg: EmaGlobalConfig, worlds: Worlds, id: string, actors: Set<string>) {
  const world = worlds.get(id);
  if (!world) return { id, mounted: false, next: "check_plugin" };
  let facts;
  try {
    facts = await world.setupStatus?.();
  } catch {
    return { id, mounted: true, next: "check_adapter" };
  }
  if (!facts) return { id, mounted: true, next: "manual_setup" };
  const connection = ["ready", "waiting", "disabled"].includes(facts.connection)
    ? facts.connection
    : "unknown";
  const binding = facts.defaultBinding;
  const stored = worldBindingCandidates(cfg, id).filter(
    (value): value is string => !!value?.trim(),
  );
  const active = binding?.personaId || null;
  const saved = stored[0] ?? null;
  const configured = facts.configured === true;
  const out = {
    id,
    mounted: true,
    configured,
    connection,
    ...(binding
      ? {
          saved: saved && actors.has(saved) ? saved : null,
          active: active && actors.has(active) ? active : null,
          hasOverrides: binding.hasOverrides === true,
        }
      : {}),
  };
  if (
    binding &&
    (stored.some((x) => x !== saved) || saved !== active || (saved && !actors.has(saved)))
  ) {
    return { ...out, next: "review_binding" };
  }
  if (!configured) return { ...out, next: "configure" };
  if (connection !== "ready") return { ...out, next: "check_connection" };
  if (!binding || (!active && !world.setDefaultPersona)) return { ...out, next: "manual_setup" };
  if (!active) return { ...out, next: actors.size ? "choose_persona" : "create_persona" };
  return { ...out, next: "verify_delivery" };
}

function allowance(cfg: EmaGlobalConfig, id: string, patch: Partial<EmaBudgetPolicyConfig>) {
  const instance = publishedInstance(cfg.personasDir, id);
  if (!instance) return { ok: false, stage: "unmanaged" };
  const ledger = getOrCreateBudgetLedgerForPersona(id, cfg.personasDir);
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

async function execute(
  runtime: UseEmaRoutesDeps,
  worlds: Worlds,
  caller: CliCommandCaller | undefined,
  verb: string,
  target: string | undefined,
  opts: Options,
  host?: TeacherHost,
  readMemory?: ReadMemory,
) {
  if (!caller?.isAdmin || caller.projectId !== DEFAULT_PENGUIN_PROJECT_ID)
    return { ok: false, stage: "access_denied" };
  const cfg = resolveEmaConfig(runtime);
  if (!allowed(caller, cfg)) return { ok: false, stage: "access_denied" };
  if (target !== undefined && !SAFE_SEGMENT_RE.test(target))
    return { ok: false, stage: "invalid_id" };
  if (verb === "memory") {
    if (!target || Object.keys(opts).length || !listPersonaIds(cfg.personasDir).includes(target))
      return { ok: false, stage: "invalid_request" };
    const status = readMemory?.(target);
    if (!status) return { ok: true, available: false };
    const { running, indexBytes, activeL0Count: scenes, l1Count: periods, lastD0, lastD1 } = status;
    const counts = [indexBytes, scenes, periods];
    if (lastD0) counts.push(lastD0.archivedTurnsCount);
    if (lastD1) counts.push(lastD1.bytesBefore, lastD1.bytesAfter);
    if (typeof running !== "boolean" || (lastD1 && typeof lastD1.accepted !== "boolean") ||
        counts.some(n => !Number.isSafeInteger(n) || n < 0)) return { ok: false, stage: "setup_failed" };
    return {
      ok: true, available: true, running, indexBytes, scenes, periods,
      lastConsolidation: lastD0 ? { committed: lastD0.status === "committed", turns: lastD0.archivedTurnsCount } : undefined,
      lastCompression: lastD1 ? { accepted: lastD1.accepted, bytesBefore: lastD1.bytesBefore, bytesAfter: lastD1.bytesAfter } : undefined,
    };
  }
  const { name, owner, summary, tone, persona, pause, resume, select, inherit } = opts;
  if (
    (verb !== "create" && [name, owner, summary, tone].some((v) => v !== undefined)) ||
    (verb !== "bind" && persona !== undefined) ||
    (verb !== "voice" && (select !== undefined || inherit)) ||
    (pause && (resume || (verb !== "create" && verb !== "actor"))) ||
    (resume && verb !== "actor") ||
    (opts.confirm && (verb === "inspect" || (verb === "actor" && !pause && !resume)))
  )
    return { ok: false, stage: "invalid_request" };
  const patch: Partial<EmaBudgetPolicyConfig> = {};
  const hasCap = opts.dailyCny !== undefined || opts.monthlyCny !== undefined;
  if (hasCap) {
    if (verb !== "budget" && verb !== "create") return { ok: false, stage: "invalid_request" };
    if (opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
    if (opts.dailyCny !== undefined) patch.leisureDailyCapUsd = allowanceUsd(opts.dailyCny);
    if (opts.monthlyCny !== undefined) patch.leisureMonthlyCapUsd = allowanceUsd(opts.monthlyCny);
    if (Object.values(patch).some(v => v === undefined)) return { ok: false, stage: "invalid_cap" };
  }
  if (verb === "create" && target && name?.trim() && !persona) {
    if (opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
    const result = await provisionPersona({ id: target, name, owner, summary, tone }, cfg, runtime);
    const { stage, replayed, retryable } = result.body as {
      stage: string;
      replayed?: boolean;
      retryable?: boolean;
    };
    const id = target.toLowerCase();
    const ok = result.status === 200 && stage === "ready";
    if (!ok) return { ok, id, stage, replayed, retryable };
    // A requested cap must be durable BEFORE the first paid turn. Keep the
    // creation and a paused switch even if the settings store is unavailable.
    if (hasCap && replayed === false) {
      try {
        if (!allowance(cfg, id, patch).ok) throw Error("unmanaged");
      } catch {
        return { ok: false, id, stage: "budget_not_saved", replayed,
          actor: await actorResult(host, id, { action: "create", enabled: false }) };
      }
    }
    // Replaying a receipt cannot opt in a paused or previously unmanaged actor.
    const change = replayed === false ? { action: "create" as const, enabled: !pause } : undefined;
    return { ok, id, stage, replayed, actor: await actorResult(host, id, change) };
  }
  const personas = listPersonas(cfg.personasDir).map((p) => ({
    id: p.id,
    name: String(p.name).slice(0, 100),
  }));
  const actors = new Set(personas.map((p) => p.id));
  if (verb === "budget") {
    if (!target || !actors.has(target) || (!hasCap && opts.confirm))
      return { ok: false, stage: "invalid_request" };
    return allowance(cfg, target, patch);
  }
  if (verb === "voice") {
    const change = select !== undefined || inherit;
    if (!target || !actors.has(target) || (select !== undefined && (inherit || typeof select !== "string")) ||
        (inherit !== undefined && typeof inherit !== "boolean") || (!change && opts.confirm))
      return { ok: false, stage: "invalid_request" };
    if (change && opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
    const voice = studioVoice(cfg, target);
    if (!voice) return { ok: false, stage: "unmanaged" };
    const tts = runtime.getTtsSynthesizer?.();
    const canSelectVoice = canSelectStudioVoice(tts);
    // Clearing an override must still work after the provider was disabled.
    if (select !== undefined && !canSelectVoice) return { ok: false, stage: "not_configured" };
    const result = change ? voice.change(select) : { ok: true, stage: "status" };
    const selected = voice.read() ?? null;
    const configured = selected ? canSelectVoice : !!tts?.isConfigured;
    return { ...result, id: target, configured, canSelectVoice, selected };
  }
  if (verb === "actor") {
    if (!target || !actors.has(target)) return { ok: false, stage: "invalid_request" };
    if (!pause && !resume) return { ok: true, id: target, actor: await actorResult(host, target) };
    if (opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
    const status = await actorResult(host, target, { action: "setEnabled", enabled: !pause });
    const ok = pause
      ? status.state === "paused"
      : status.state === "online" || status.state === "starting";
    return { ok, id: target, stage: status.state, actor: status };
  }
  const read = (id: string) => inspect(cfg, worlds, id, actors);
  if (verb === "inspect") {
    return {
      ok: true,
      personas: await Promise.all(
        personas.map(async (p) => ({ ...p, actor: await actorResult(host, p.id) })),
      ),
      worlds: await Promise.all((target ? [target] : [...worlds.keys()]).map(read)),
      voiceSettings: !!cfg.senses?.tts,
    };
  }
  if (verb !== "bind" || !target || !persona || !actors.has(persona))
    return { ok: false, stage: "invalid_request" };
  if (opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
  const before = await read(target);
  if ("active" in before && before.active === persona && before.next === "verify_delivery") {
    return { ok: true, stage: "unchanged", world: before };
  }
  if (
    before.next !== "choose_persona" ||
    !worlds.has(target) || runtime.worldClient?.adapters.get(target) !== worlds.get(target) ||
    worldBindingCandidates(resolveEmaConfig(runtime), target).some(value => value?.trim())
  )
    return { ok: false, stage: "binding_not_available", world: before };
  // Recheck the saved default after IPC, immediately before the synchronous config write.
  const result = await handleWorldAndBudgetRoute({
    req: {
      method: "POST",
      path: "/world-config",
      body: { action: "bind", connector: target, personaId: persona },
    },
    routePath: "/world-config",
    personasDir: cfg.personasDir,
    globalCfg: cfg,
    runtime,
  });
  const after = await inspect(resolveEmaConfig(runtime), worlds, target, actors);
  const ok =
    result?.status === 200 &&
    "active" in after &&
    after.active === persona &&
    after.saved === persona &&
    after.next === "verify_delivery";
  return { ok, stage: ok ? "bound" : "binding_unverified", world: after };
}

export function teacherCommand(
  runtime: UseEmaRoutesDeps,
  worlds: Worlds,
  host?: TeacherHost,
  usage?: PenguinSetupUsage,
  readMemory?: ReadMemory,
): CliCommandCode {
  const meter = teacherMeter(runtime, usage);
  return {
    register(command, ctx) {
      (command as unknown as Node)
        .argument("<action>", "inspect | create | actor | memory | budget | voice | bind")
        .argument("[id]", "World ID for inspect/bind; companion ID for create/actor/memory/budget/voice")
        .option("--persona <id>", "Default companion for an unbound World")
        .option("--name <name>", "Companion name")
        .option("--owner <name>", "How to address the user")
        .option("--summary <summary>", "Character brief")
        .option("--tone <tone>", "Speaking style")
        .option("--select <voice-id>", "Studio MiniMax voice ID, not a credential; no synthesis")
        .option("--inherit", "Restore the default Studio voice")
        .option("--daily-cny <amount>", "Daily leisure cap (estimated CNY, up to two decimals)")
        .option("--monthly-cny <amount>", "Monthly leisure cap (estimated CNY, up to two decimals)")
        .option("--pause", "Pause autonomous turns or create without starting them")
        .option("--resume", "Resume autonomous turns using the paid project model")
        .option("--confirm", "Apply an authorized change; create starts paid autonomous turns unless --pause")
        .action(async (verb, target, opts) => {
          const finish = verb === "memory" ? undefined : meter(ctx.caller);
          const result = await execute(runtime, worlds, ctx.caller, verb, target, opts, host, readMemory).catch(
            () => ({ ok: false, stage: "setup_failed" }),
          );
          // An accounting outage must not turn a published companion into a failed setup.
          const applied = result.ok && opts.confirm === true &&
            !("replayed" in result && result.replayed) && !("stage" in result && result.stage === "unchanged");
          const actor = verb === "bind" ? opts.persona : verb === "create" ? target?.toLowerCase() : target;
          const inspected = result.ok && !opts.confirm && ["inspect", "actor", "voice", "budget"].includes(verb);
          if (finish && (applied || inspected)) {
            await finish(applied ? "apply" : "inspect", verb === "inspect" ? undefined : actor)
              .catch(() => console.warn("[use-ema] Teacher spend unavailable"));
          }
          ctx.stdout.write(JSON.stringify(result) + "\n");
          if (!result.ok) ctx.exit(1);
        });
    },
  };
}
