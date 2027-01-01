import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CliCommandCaller, CliCommandCode } from "@prismshadow/penguin-core/cli";
import { SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { allowanceUsd, type EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import { DEFAULT_PENGUIN_PROJECT_ID, toAgentId } from "@prism-shadow/ema-penguin/paths.js";
import { resolveEmaConfig, type EmaGlobalConfig, type EmaPaths } from "@prism-shadow/ema-penguin/project.js";
import { bindWorld, inspectWorld } from "@prism-shadow/ema-penguin/project-write.js";
import { teacherMeter, type SetupUsage } from "@prism-shadow/ema-penguin/meter.js";
import { toneSetting } from "@prism-shadow/ema-penguin/voice.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { cardHeader } from "@prism-shadow/ema-persona/card.js";
import { listPersonaIds, personaExists } from "@prism-shadow/ema-persona/store.js";
import type { LocalWorld, ActorHost } from "@prism-shadow/ema-actor/host.js";
import { actorResult, allowance, provisionPersona, setActivity, type ActorControl } from "@prism-shadow/ema-actor/provision.js";
import { worldBindingCandidates } from "@prism-shadow/ema-world/settings.js";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";

type TeacherRuntime = EmaPaths & {
  actors?: ActorControl & Partial<Pick<ActorHost, "dreamStatus">>;
  worldClient?: WorldClient<LocalWorld>;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
};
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

function authorizedActors(caller: CliCommandCaller, cfg: EmaGlobalConfig) {
  const id = caller.agentId;
  if (caller.sessionId) {
    if (!id || id === "system_agent" || !SAFE_SEGMENT_RE.test(id)) return;
    if (!existsSync(join(cfg.appDataDir, "agents", id, "agent_state", "skills", "ema-teacher", "SKILL.md"))) return;
  } else if (id) return; // Only an interactive administrator can omit the session.
  const ids = listPersonaIds(cfg.personasDir);
  if (id && ids.some(p => toAgentId(p) === id)) return;
  return new Set(ids);
}

// Never pass /world-config, plugin status, errors or creation responses through to a model.
function describeWorld({ id, world, facts, saved, consistent }: Awaited<ReturnType<typeof inspectWorld>>, actors: Set<string>) {
  if (!world) return { id, mounted: false, next: "check_plugin" };
  if (facts === null) return { id, mounted: true, next: "check_adapter" };
  if (!facts) return { id, mounted: true, next: "manual_setup" };
  const connection = ["ready", "waiting", "disabled"].includes(facts.connection)
    ? facts.connection
    : "unknown";
  const binding = facts.defaultBinding;
  const active = binding?.personaId || null;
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
    (!consistent || saved !== active || (saved && !actors.has(saved)))
  ) {
    return { ...out, next: "review_binding" };
  }
  if (!configured) return { ...out, next: "configure" };
  if (connection !== "ready") return { ...out, next: "check_connection" };
  if (!binding || (!active && !world.binding)) return { ...out, next: "manual_setup" };
  if (!active) return { ...out, next: actors.size ? "choose_persona" : "create_persona" };
  return { ...out, next: "verify_delivery" };
}

async function execute(
  runtime: TeacherRuntime,
  caller: CliCommandCaller | undefined,
  verb: string,
  target: string | undefined,
  opts: Options,
) {
  if (!caller?.isAdmin || caller.projectId !== DEFAULT_PENGUIN_PROJECT_ID)
    return { ok: false, stage: "access_denied" };
  const { actors: host } = runtime;
  const cfg = resolveEmaConfig(runtime);
  const actors = authorizedActors(caller, cfg);
  if (!actors) return { ok: false, stage: "access_denied" };
  if (target !== undefined && !SAFE_SEGMENT_RE.test(target))
    return { ok: false, stage: "invalid_id" };
  if (verb === "memory") {
    if (!target || Object.keys(opts).length || !actors.has(target))
      return { ok: false, stage: "invalid_request" };
    const status = host?.dreamStatus?.(target);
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
  const { name, owner, summary, tone, persona, pause, resume, select, inherit, dailyCny, monthlyCny } = opts;
  const hasCap = dailyCny !== undefined || monthlyCny !== undefined;
  const writes = verb === "create" || verb === "bind" || hasCap || pause || resume || select !== undefined || inherit;
  if (
    (verb !== "create" && [name, owner, summary, tone].some((v) => v !== undefined)) ||
    (verb !== "bind" && persona !== undefined) ||
    (verb !== "voice" && (select !== undefined || inherit)) ||
    (select !== undefined && (inherit || typeof select !== "string")) ||
    (inherit !== undefined && typeof inherit !== "boolean") ||
    (pause && (resume || (verb !== "create" && verb !== "actor"))) ||
    (resume && verb !== "actor") ||
    (hasCap && verb !== "budget" && verb !== "create") ||
    (opts.confirm && !writes)
  )
    return { ok: false, stage: "invalid_request" };
  if (writes && opts.confirm !== true) return { ok: false, stage: "confirmation_required" };
  const patch: Partial<EmaBudgetPolicyConfig> = {};
  if (hasCap) {
    if (dailyCny !== undefined) patch.leisureDailyCapUsd = allowanceUsd(dailyCny);
    if (monthlyCny !== undefined) patch.leisureMonthlyCapUsd = allowanceUsd(monthlyCny);
    if (Object.values(patch).some(v => v === undefined)) return { ok: false, stage: "invalid_cap" };
  }
  if (verb === "create" && target && name?.trim()) {
    const result = await provisionPersona({ id: target, name, owner, summary, tone }, cfg, {
      dataRoot: runtime.dataRoot, actors: host, pause, budget: hasCap ? patch : undefined,
    });
    const { ok, id, stage } = result;
    return "actor" in result
      ? { ok, id, stage, replayed: result.replayed, actor: result.actor }
      : { ok, id, stage, retryable: result.retryable };
  }
  if (verb === "budget" || verb === "voice" || verb === "actor") {
    if (!target || !actors.has(target)) return { ok: false, stage: "invalid_request" };
    if (verb === "budget") return allowance(cfg, target, patch);
    if (verb === "voice") return toneSetting(cfg, target, runtime.getTtsSynthesizer?.(), inherit ? null : select);
    return writes ? setActivity(host, target, !pause) : { ok: true, id: target, actor: await actorResult(host, target) };
  }
  const client = runtime.worldClient;
  const read = async (id: string) => describeWorld(await inspectWorld(cfg, client, id), actors);
  if (verb === "inspect") {
    if (target) return { ok: true, worlds: [await read(target)] };
    return {
      ok: true,
      personas: await Promise.all(Array.from(actors, async id => ({
        id,
        name: String(cardHeader(join(cfg.personasDir, id)).name).slice(0, 100),
        actor: await actorResult(host, id),
      }))),
      worlds: await Promise.all(Array.from(client?.mounted.keys() ?? [], read)),
      voiceSettings: !!cfg.senses?.tts,
    };
  }
  if (verb !== "bind" || !target || !persona || !actors.has(persona))
    return { ok: false, stage: "invalid_request" };
  const mount = client?.mounted.get(target);
  const before = await read(target);
  if ("active" in before && before.active === persona && before.next === "verify_delivery") {
    return { ok: true, stage: "unchanged", world: before };
  }
  // Recheck the saved default after IPC, immediately before the synchronous config write.
  if (
    before.next !== "choose_persona" ||
    runtime.worldClient?.mounted.get(target) !== mount ||
    !personaExists(persona, cfg.personasDir) ||
    worldBindingCandidates(resolveEmaConfig(runtime), target, undefined, client?.local?.(target)?.settings).length > 0
  )
    return { ok: false, stage: "binding_not_available", world: before };
  const { after, applied: ok } = await bindWorld(cfg.configPath, client, target, persona);
  return { ok, stage: ok ? "bound" : "binding_unverified", world: describeWorld(after, actors) };
}

export function teacherCommand(
  runtime: TeacherRuntime,
  usage?: SetupUsage,
): CliCommandCode {
  let meter: ReturnType<typeof teacherMeter> | undefined;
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
          const finish = verb === "memory" || !usage ? undefined : (meter ??= teacherMeter(runtime, usage))(ctx.caller);
          const result = await execute(runtime, ctx.caller, verb, target, opts).catch(
            () => ({ ok: false, stage: "setup_failed" }),
          );
          // An accounting outage must not turn a published companion into a failed setup.
          const applied = result.ok && opts.confirm === true &&
            !("replayed" in result && result.replayed) && !("stage" in result && result.stage === "unchanged");
          const actor = verb === "bind" ? opts.persona : "id" in result ? result.id : target;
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
