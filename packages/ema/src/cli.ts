/**
 * @prism-shadow/EverMemoryArchive - Unified TypeScript CLI Entrypoint (`runEmaCli`)
 *
 * Implements the canonical CLI entrypoint for EMA (bound in `ema-specs/specs/main.vil`):
 * - Training & Persona management: `wash`, `train`, `persona`, `eval`
 * - Memory & Dreaming maintenance: `compact`, `dream`, `memory`
 * - World interaction & platform login: `world ls|get|post|defer|serve`, `memo`, `qqbot`, `bilibili`, `run`
 * - Sandbox policy & profiling: `sandbox status|check-bin|profile`
 */

import { execFileSync } from "node:child_process";
import { runMemoCliCommand, runMemoryCliCommand } from "./cli/memory-memo-commands.js";
import { runScheduleCliCommand } from "./cli/schedule-commands.js";
import { runPlacesCli } from "./cli/telegram-places.js";
import { runStickerCliCommand } from "./cli/sticker-commands.js";
import {
  runCompactCliCommand,
  runDreamCliCommand,
  runEvalCliCommand,
  runPersonaCliCommand,
  runTrainCliCommand,
  runWashCliCommand,
} from "./cli/training-commands.js";
import { runWorldCliCommand } from "./cli/world-commands.js";
import { assertSandboxBinaryAllowed, loadEmaAgentConfig, loadEmaGlobalConfig } from "./config.js";
import {
  assertAgentIdentity,
  createMinimalPrototype,
  DEFAULT_MINIMAL_SYSTEM_PROMPT,
  parseWatchDuration,
} from "./minimal.js";
import {
  buildLinuxBwrapWhitelistArgs,
  buildMacosSeatbeltWhitelistProfile,
  buildWindowsWslBwrapWhitelistArgs,
  getEmaSandboxStatus,
} from "./sandbox/index.js";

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
    List active worlds (auto-discovers UseEmaPlugin-hosted World Hub, falls back to standalone world.url)

  ema world get <path> [--config <path>] [--url <url>]
    Query resources from the EMA Router (e.g. /world/web/channels/web:chatroom:default/items)

  ema world post <path> [jsonBody] [--channel <id>] [--message <text>] [--voice <text>] [--emotion <auto|happy|calm|sad|surprised|angry>] [--image|--audio|--video|--file <path>] [--reply-to-msg-id <id>] [--via <phone|computer>] [--message-id <id>] [--proactive] [--config <path>] [--url <url>]
    Dispatch an action or post text, local media (<= 5 MiB), or native TTS voice to an EMA Router endpoint

  ema world defer --channel <id> [--seconds <n>] [--reason <text>] [--cancel] [--list] [--url <url>]
    Schedule (or cancel/list) a non-blocking, interruptible patience timer for a channel

  ema schedule [set|ls|cancel] (--in <dur> | --at <time>) --note "<text>" [--kind thought|commitment|self_activity]
    Companion-owned Self-Schedule for intentional future wakeups & commitments

  ema memo [add|ls|done|reopen|archive|update|rm] [options]
    Manage scoped personal todos, memos, and bookmarks via the hosted EMA Hub

  ema places list --persona <id> | ema places telegram --persona <id> [--once]
    List configured sources or run the optional private Telegram recommendation receiver

  ema sticker [save|ls|rm] [options]
    Manage companion sticker & meme vault (collect received stickers, index local drop-ins, search for --image replies)

  ema world serve [--config <path>]
    Run a standalone Shared World HTTP Server for headless usage without PenguinHarness

  ema qqbot [setup|status|run|send] [options]
    Official QQ Bot headless CLI (WebSocket Gateway / Ed25519 Webhook, via @penguinharness/ema-world-qqbot)

  ema bilibili [login|post-dynamic] [options]
    Interactive QR login or dynamic publishing for Bilibili

  ema run [options]
    Run the Minimal Prototype with PenguinChannelWorld and transactional input batcher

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

  const globalCfg = loadEmaGlobalConfig(configPath);
  const agentCfg = agentId
    ? loadEmaAgentConfig(agentId, { globalConfigPath: configPath })
    : null;

  if (sub === "status") {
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
  siblingDir: string,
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
      const siblingEntry = new URL(`../../${siblingDir}/dist/index.js`, import.meta.url).href;
      mod = await import(siblingEntry);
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

async function runMinimalPrototypeCliCommand(args: string[]): Promise<void> {
  let channel = "ch_ema_minimal_test";
  let session = "session-2026-11-05-10-19-24-d6815237";
  let watch = false;
  let watchFor = "12h";
  let pollInterval = 5000;
  let stateFile = "/tmp/ema-minimal-workspace/seen-messages.json";

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--channel") channel = args[++i];
    else if (arg === "--session") session = args[++i];
    else if (arg === "--watch") watch = true;
    else if (arg === "--watch-for") watchFor = args[++i];
    else if (arg === "--poll-interval") pollInterval = parseInt(args[++i], 10);
    else if (arg === "--state-file") stateFile = args[++i];
  }

  const agentId = assertAgentIdentity(process.env);
  const durationMs = parseWatchDuration(watchFor);
  const endTime = Date.now() + durationMs;

  console.log("=== Minimal EMA Prototype Runner (RFC-0001) ===");
  console.log(`World:           PenguinChannelWorld (/world/channel)`);
  console.log(`Target Part:     ${channel}`);
  console.log(`Persistent Sess: ${session}`);
  console.log(`Operating Agent: ${agentId}`);
  console.log(`Watch Mode:      ${watch}`);
  console.log(`Watch Duration:  ${watchFor} (until ${new Date(endTime).toISOString()})`);
  console.log(`Poll Interval:   ${pollInterval} ms`);
  console.log(`State File:      ${stateFile}`);
  console.log("-----------------------------------------------");

  const proto = createMinimalPrototype({
    channels: [channel],
    pollInterval,
    stateFile,
    systemPrompt: DEFAULT_MINIMAL_SYSTEM_PROMPT,
    batcherOptions: { debounceMs: 400, maxWaitMs: 1500 },
    actor: {
      id: "actor-ema-minimal",
      name: "Ema Minimal",
      session,
      agentId,
    },
    llmInvoker: async (xmlPayload) => {
      console.log(`\n[Input Pusher -> session ${session}]:\n${xmlPayload}`);

      const stdout = execFileSync(
        "penguin",
        ["run", "--session", session, "-m", xmlPayload, "--approve", "deny-all"],
        { encoding: "utf8", env: process.env },
      );

      return stdout.trim();
    },
  });

  if (!watch) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    proto.dispose();
    return;
  }

  const shutdown = () => {
    console.log("\n[Runner] Shutting down Minimal Prototype...");
    proto.dispose();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  const waitInterval = setInterval(() => {
    if (Date.now() >= endTime) {
      clearInterval(waitInterval);
      console.log(`\n[Runner] Watch duration (${watchFor}) completed. Exiting.`);
      proto.dispose();
      process.exit(0);
    }
  }, 10000);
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
      return runWorldCliCommand(args, printEmaCliUsage);
    case "schedule":
      return runScheduleCliCommand(args);
    case "memory":
      return runMemoryCliCommand(args);
    case "memo":
      return runMemoCliCommand(args);
    case "places":
      return runPlacesCli(args);
    case "sticker":
      return runStickerCliCommand(args);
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
    case "run":
      return runMinimalPrototypeCliCommand(args);
    case "wash":
    case "dataset":
      return runWashCliCommand(args);
    case "persona":
      return runPersonaCliCommand(args);
    case "train":
      return runTrainCliCommand(args);
    case "eval":
      return runEvalCliCommand(args);
    case "compact":
      return runCompactCliCommand(args);
    case "dream":
      return runDreamCliCommand(args);
    default:
      printEmaCliUsage();
      process.exitCode = 1;
  }
}
