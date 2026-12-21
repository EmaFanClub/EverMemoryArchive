import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CliCommandCaller, CliCommandCode } from "@prismshadow/penguin-core/cli";
import {
  DEFAULT_PENGUIN_PROJECT_ID,
  type EmaWorld,
  type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import {
  resolveEmaConfig,
  SAFE_SEGMENT_RE,
  toAgentId,
  worldBindingCandidates,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { handleWorldAndBudgetRoute } from "../routes/world-budget.js";
import { listPersonas } from "./persona-store.js";
import { provisionPersona } from "./provision-persona.js";

type Worlds = ReadonlyMap<string, EmaWorld>;
type Options = {
  name?: string;
  owner?: string;
  summary?: string;
  tone?: string;
  persona?: string;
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
  return existsSync(skill) && !listPersonas(cfg.personasDir).some((p) => toAgentId(p.id) === id);
}

// Never pass /world-config, plugin status, errors or creation responses through to a model.
// This reads mounted adapters, not the UI's list of requested installations.
function inspect(cfg: EmaGlobalConfig, worlds: Worlds, id: string, actors: Set<string>) {
  const world = worlds.get(id);
  if (!world) return { id, mounted: false, next: "check_plugin" };
  let facts;
  try {
    facts = world.setupStatus?.();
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
  if (!active)
    return { ...out, next: actors.size ? "choose_persona" : "create_persona" };
  return { ...out, next: "verify_delivery" };
}

async function execute(
  runtime: UseEmaRuntimeOptions,
  worlds: Worlds,
  caller: CliCommandCaller | undefined,
  verb: string,
  target: string | undefined,
  opts: Options,
) {
  if (!caller?.isAdmin || caller.projectId !== DEFAULT_PENGUIN_PROJECT_ID)
    return { ok: false, stage: "access_denied" };
  const cfg = resolveEmaConfig(runtime);
  if (!allowed(caller, cfg)) return { ok: false, stage: "access_denied" };
  if (target !== undefined && !SAFE_SEGMENT_RE.test(target))
    return { ok: false, stage: "invalid_id" };
  const { name, owner, summary, tone, persona } = opts;
  if (verb === "create" && target && name?.trim() && !persona) {
    if (opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
    const result = await provisionPersona({ id: target, name, owner, summary, tone }, cfg, runtime);
    const { stage, replayed, retryable } = result.body as {
      stage: string;
      replayed?: boolean;
      retryable?: boolean;
    };
    return { ok: result.status === 200, id: target.toLowerCase(), stage, replayed, retryable };
  }
  const personas = listPersonas(cfg.personasDir).map((p) => ({
    id: p.id,
    name: String(p.name).slice(0, 100),
  }));
  const actors = new Set(personas.map((p) => p.id));
  const read = (id: string) => inspect(cfg, worlds, id, actors);
  if (verb === "inspect") {
    return {
      ok: true,
      personas,
      worlds: target ? [read(target)] : [...worlds.keys()].map(read),
      voiceSettings: !!cfg.senses?.tts,
      lifeStatus: "unknown",
    };
  }
  if (verb !== "bind" || !target || !persona || !actors.has(persona))
    return { ok: false, stage: "invalid_request" };
  if (opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
  const before = read(target);
  if ("active" in before && before.active === persona && before.next === "verify_delivery") {
    return { ok: true, stage: "unchanged", world: before };
  }
  if (
    before.next !== "choose_persona" ||
    runtime.worldHub?.registry?.get(target) !== worlds.get(target)
  )
    return { ok: false, stage: "binding_not_available", world: before };
  // No await between checking the existing default and the route's synchronous write.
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
  const after = inspect(resolveEmaConfig(runtime), worlds, target, actors);
  const ok =
    result?.status === 200 &&
    "active" in after &&
    after.active === persona &&
    after.saved === persona &&
    after.next === "verify_delivery";
  return { ok, stage: ok ? "bound" : "binding_unverified", world: after };
}

export function teacherCommand(runtime: UseEmaRuntimeOptions, worlds: Worlds): CliCommandCode {
  return {
    register(command, ctx) {
      (command as unknown as Node)
        .argument("<action>", "inspect | create | bind")
        .argument("[id]", "World ID for inspect/bind; new companion ID for create")
        .option("--persona <id>", "Default companion for an unbound World")
        .option("--name <name>", "Companion name")
        .option("--owner <name>", "How to address the user")
        .option("--summary <summary>", "Character brief")
        .option("--tone <tone>", "Speaking style")
        .option("--confirm", "Apply an explicitly requested change")
        .action(async (verb, target, opts) => {
          const result = await execute(runtime, worlds, ctx.caller, verb, target, opts).catch(
            () => ({ ok: false, stage: "setup_failed" }),
          );
          ctx.stdout.write(JSON.stringify(result) + "\n");
          if (!result.ok) ctx.exit(1);
        });
    },
  };
}
