/**
 * @prism-shadow/EverMemoryArchive - Unified TypeScript CLI Entrypoint (`runEmaCli`)
 *
 * Implements the canonical CLI entrypoint for EMA (bound in `ema-specs/specs/main.vil`):
 * - Training & Persona management: `wash`, `train`, `persona`, `eval`
 * - Memory & Dreaming maintenance: `compact`, `dream`, `memory`
 * - World interaction & platform login: `world ls|get|post|defer`, `memo`, `qqbot`, `bilibili`
 * - Sandbox policy & profiling: `sandbox status|check-bin|profile`
 */

export function printEmaCliUsage(): void {
  console.log(`EMA Command-Line Interface (RFC-0001 .. RFC-0008)

Unified Single-TOML Persona & Training Commands:
  ema wash --config <persona.toml> [--prompt "<what to wash>"]
    Wash script chapters & autonomy tracks from a single TOML config into a causal dataset

  ema train --config <persona.toml> [--prompt "<training focus>"] [--scenes <n>]
    Execute supervised causal window RSI training from the single TOML config & prompt

  ema persona [show|sync|init] --config <persona.toml> [--prompt "<directive>"]
    Inspect, initialize, or sync a persona's AGENTS.md from the single TOML config

  ema eval --baseline <v1/AGENTS.md> --candidate <v2/AGENTS.md> [--config <persona.toml>] [--judge] [--out-md <report.md>] [--out-json <report.json>]
    Run held-out multi-turn IM A/B evaluation with zero-LLM objective telemetry & blind transcripts

World & Runtime Commands:
  ema world ls [--config <path>] [--url <url>]
    List routes on the running UseEma host or an explicit --url

  ema world get <path> [--config <path>] [--url <url>]
    Query resources from the EMA Router (e.g. /world/web/channels/web:chatroom:default/items)

  ema world post <path> [jsonBody] [--channel <id>] [--message <text>] [--voice <text>] [--emotion <auto|happy|calm|sad|surprised|angry>] [--image|--audio|--video|--file <path>] [--reply-to-msg-id <id>] [--via <phone|computer>] [--message-id <id>] [--proactive] [--config <path>] [--url <url>]
    Dispatch an action or post text, local media (<= 5 MiB), or native TTS voice to an EMA Router endpoint

  ema world defer (--list | --channel <id> [--world <name>] [--seconds <n>] [--reason <text>] [--cancel]) [--url <url>]
    Schedule or cancel one channel timer. Without --world, use the channel prefix or "world".

  ema schedule ls [--all] [--persona <id>]
  ema schedule cancel <id> [--persona <id>]
    List or cancel existing schedules. These records no longer trigger wakeups.

  ema memo [add|ls|done|reopen|archive|update|rm] [options]
    Manage scoped personal todos, memos, and bookmarks via the hosted EMA Hub

  ema places list --persona <id> | ema places telegram --persona <id> [--once]
    List configured sources or run the optional private Telegram recommendation receiver

  ema sticker [save|ls|rm] [options]
    Manage companion sticker & meme vault (collect received stickers, index local drop-ins, search for --image replies)

  ema qqbot [setup|status|send] [options]
    Configure or inspect QQ; send through the running World adapter

  ema bilibili [login|post-dynamic] [options]
    Interactive QR login or dynamic publishing for Bilibili

Memory & Maintenance Commands:
  ema compact --route-session <id> [--agent <id>] [--state <path>] [--archive <path>]
  ema dream [--agent <id>] [--route-session <id>] [--watch] [--force-refine]
  ema memory [ls|read <sceneId>|epoch <epochId>] [--persona <id>] [--url <hubUrl>] [--json]
  ema sandbox [status|check-bin|profile] [--agent <id>] [--config <path>]
`);
}

async function runSandboxCliCommand(args: string[]): Promise<void> {
  const sub = args[1] || "status";
  let configPath: string | undefined;
  let agentId: string | undefined;
  let targetBin: string | undefined;
  let targetPlatform: string | undefined;
  let workspaceRoot = process.cwd();
  let scratchpadDir: string | undefined;
  let distro = "penguin-sandbox";

  for (let i = 2; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) {
      configPath = args[++i];
    } else if (a === "--agent" && i + 1 < args.length) {
      agentId = args[++i];
    } else if (a === "--platform" && i + 1 < args.length) {
      targetPlatform = args[++i];
    } else if (a === "--workspace" && i + 1 < args.length) {
      workspaceRoot = args[++i];
    } else if (a === "--scratchpad" && i + 1 < args.length) {
      scratchpadDir = args[++i];
    } else if (a === "--distro" && i + 1 < args.length) {
      distro = args[++i];
    } else if (!a.startsWith("--") && !targetBin) {
      targetBin = a;
    }
  }

  const { assertSandboxBinaryAllowed, loadEmaAgentConfig, loadEmaGlobalConfig } = await import("./config.js");
  const globalCfg = loadEmaGlobalConfig(configPath);
  const agentCfg = agentId
    ? loadEmaAgentConfig(agentId, { globalConfigPath: configPath })
    : null;

  if (sub === "status") {
    const { getEmaSandboxStatus } = await import("./sandbox/index.js");
    const status = getEmaSandboxStatus({
      configPath,
      agentId,
      platform: targetPlatform as NodeJS.Platform | undefined,
    });
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  if (sub === "check-bin") {
    if (!targetBin) {
      console.error("Usage: ema sandbox check-bin <binName> [--agent <id>] [--config <path>]");
      process.exitCode = 1;
      return;
    }
    assertSandboxBinaryAllowed(targetBin, globalCfg, agentCfg);
    console.log(JSON.stringify({ ok: true, bin: targetBin, allowed: true }, null, 2));
    return;
  }
  if (sub === "profile") {
    const {
      buildLinuxBwrapWhitelistArgs,
      buildMacosSeatbeltWhitelistProfile,
      buildWindowsWslBwrapWhitelistArgs,
    } = await import("./sandbox/index.js");
    const plat = targetPlatform || process.platform;
    if (plat === "linux") {
      console.log(
        JSON.stringify(
          buildLinuxBwrapWhitelistArgs({ workspaceRoot, scratchpadDir, globalCfg, agentCfg }),
          null,
          2,
        ),
      );
    } else if (plat === "win32") {
      console.log(
        JSON.stringify(
          buildWindowsWslBwrapWhitelistArgs({
            workspaceRoot,
            scratchpadDir,
            distro,
            globalCfg,
            agentCfg,
          }),
          null,
          2,
        ),
      );
    } else if (plat === "darwin") {
      console.log(
        buildMacosSeatbeltWhitelistProfile({ workspaceRoot, scratchpadDir, globalCfg, agentCfg }),
      );
    } else {
      throw new Error(`[EMA Sandbox Panic] Unsupported platform '${plat}'`);
    }
    return;
  }
  console.error(`Unknown 'sandbox' subcommand: ${sub}. Use 'status', 'check-bin', or 'profile'.`);
  process.exitCode = 1;
}

async function runPluginWorldCli(
  pkgName: string,
  pluginDir: string,
  exportFn: string,
  missingMessage: string,
  sub: string | undefined,
  rest: string[],
): Promise<void> {
  let mod: Record<string, ((sub?: string, argv?: string[]) => Promise<void>) | undefined> | null =
    null;
  try {
    mod = await import(pkgName);
  } catch {
    try {
      // Only a source checkout has sibling workspace plugins. An installed
      // CLI must not try a guessed filesystem location outside its package.
      if (new URL("../", import.meta.url).pathname.endsWith("/packages/ema/")) {
        const entry = new URL(`../../../plugins/${pluginDir}/dist/index.js`, import.meta.url);
        mod = await import(entry.href);
      }
    } catch {
      mod = null;
    }
  }
  const fn = mod?.[exportFn];
  if (typeof fn !== "function") {
    throw new Error(missingMessage);
  }
  await fn(sub, rest);
}

export async function runEmaCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = argv;
  const command = args[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printEmaCliUsage();
    return;
  }

  switch (command) {
    case "sandbox":
      return runSandboxCliCommand(args);
    case "world":
      return (await import("./cli/world-commands.js")).runWorldCliCommand(args, printEmaCliUsage);
    case "schedule":
      return (await import("./cli/schedule-commands.js")).runScheduleCliCommand(args);
    case "memory":
      return (await import("./cli/memory-memo-commands.js")).runMemoryCliCommand(args);
    case "memo":
      return (await import("./cli/memory-memo-commands.js")).runMemoCliCommand(args);
    case "places":
      return (await import("./cli/telegram-places.js")).runPlacesCli(args);
    case "sticker":
      return (await import("./cli/sticker-commands.js")).runStickerCliCommand(args);
    case "qqbot":
    case "qq":
      return runPluginWorldCli(
        "@penguinharness/ema-world-qqbot",
        "ema-world-qqbot",
        "runQQBotCli",
        "Official QQ Bot plugin (@penguinharness/ema-world-qqbot) is not installed. Install it via `penguin plugin install` or run `ema-qqbot`.",
        args[1],
        args.slice(2),
      );
    case "bilibili":
      return runPluginWorldCli(
        "@penguinharness/ema-world-bilibili",
        "ema-world-bilibili",
        "runBilibiliCli",
        "Official Bilibili plugin (@penguinharness/ema-world-bilibili) is not installed. Install it via `penguin plugin install`.",
        args[1],
        args.slice(2),
      );
    case "wash":
    case "dataset":
      return (await import("./cli/training-commands.js")).runWashCliCommand(args);
    case "persona":
      return (await import("./cli/training-commands.js")).runPersonaCliCommand(args);
    case "train":
      return (await import("./cli/training-commands.js")).runTrainCliCommand(args);
    case "eval":
      return (await import("./cli/training-commands.js")).runEvalCliCommand(args);
    case "compact":
      return (await import("./cli/training-commands.js")).runCompactCliCommand(args);
    case "dream":
      return (await import("./cli/training-commands.js")).runDreamCliCommand(args);
    default:
      printEmaCliUsage();
      process.exitCode = 1;
  }
}
