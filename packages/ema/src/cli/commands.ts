import { cliCommandKeyFault } from "@prismshadow/penguin-core/cli";
import { plugins } from "./plugins.js";

type Command = {
  key: string;
  aliases?: string[];
  usage: string;
  summary?: string;
  unavailable?: boolean;
  run(args: string[], usage: () => void): Promise<void>;
};

const training = () => import("./training-commands.js");
const memory = () => import("./memory-memo-commands.js");

const builtins: Command[] = [
  {
    key: "wash", aliases: ["dataset"],
    usage: '--config <persona.toml> [--prompt "<what to wash>"]',
    summary: "Wash script chapters & autonomy tracks from a single TOML config into a causal dataset",
    run: async args => (await training()).runWashCliCommand(args),
  },
  {
    key: "train",
    usage: '--config <persona.toml> [--prompt "<training focus>"] [--scenes <n>]',
    summary: "Execute supervised causal window RSI training from the single TOML config & prompt",
    run: async args => (await training()).runTrainCliCommand(args),
  },
  {
    key: "persona",
    usage: '[show|sync|init] --config <persona.toml> [--prompt "<directive>"]',
    summary: "Inspect, initialize, or sync a persona's AGENTS.md from the single TOML config",
    run: async args => (await training()).runPersonaCliCommand(args),
  },
  {
    key: "eval",
    usage: "--baseline <v1/AGENTS.md> --candidate <v2/AGENTS.md> [--config <persona.toml>] [--judge] [--out-md <report.md>] [--out-json <report.json>]",
    summary: "Run held-out multi-turn IM A/B evaluation with zero-LLM objective telemetry & blind transcripts",
    run: async args => (await training()).runEvalCliCommand(args),
  },
  {
    key: "world",
    usage: `ls [--config <path>] [--url <url>]
    List routes on the running UseEma host or an explicit --url

  ema world get <path> [--config <path>] [--url <url>]
    Query resources from the EMA Router

  ema world post <path> [jsonBody] [--channel <id>] [--message <text>] [--voice <text>] [--emotion <auto|happy|calm|sad|surprised|angry>] [--image|--audio|--video|--file <path>] [--reply-to-msg-id <id>] [--via <phone|computer>] [--message-id <id>] [--proactive] [--config <path>] [--url <url>]
    Dispatch an action or post text, local media (<= 5 MiB), or native TTS voice to an EMA Router endpoint

  ema world defer (--list | --channel <id> [--world <name>] [--seconds <n>] [--reason <text>] [--cancel]) [--url <url>]
    Schedule or cancel one channel timer. Without --world, use the channel prefix or "world".`,
    run: async (args, usage) => (await import("./world-commands.js")).runWorldCliCommand(args, usage),
  },
  {
    key: "schedule",
    usage: "ls [--all] [--persona <id>]\n  ema schedule cancel <id> [--persona <id>]",
    summary: "List or cancel existing schedules. These records no longer trigger wakeups.",
    run: async args => (await import("./schedule-commands.js")).runScheduleCliCommand(args),
  },
  {
    key: "memo",
    usage: "[add|ls|done|reopen|archive|update|rm] [options]",
    summary: "Manage scoped personal todos, memos, and bookmarks via the hosted EMA Hub",
    run: async args => (await memory()).runMemoCliCommand(args),
  },
  {
    key: "places.list",
    usage: "--persona <id>",
    summary: "List configured reading sources",
    run: async args => (await import("./places.js")).runPlacesCli(args),
  },
  {
    key: "sticker",
    usage: "[save|ls|rm] [options]",
    summary: "Manage companion stickers and search for --image replies",
    run: async args => (await import("./sticker-commands.js")).runStickerCliCommand(args),
  },
  {
    key: "compact",
    usage: "--route-session <id> [--agent <id>] [--state <path>] [--archive <path>]",
    run: async args => (await training()).runCompactCliCommand(args),
  },
  {
    key: "dream",
    usage: "[--agent <id>] [--route-session <id>] [--watch] [--force-refine]",
    run: async args => (await training()).runDreamCliCommand(args),
  },
  {
    key: "memory",
    usage: "[ls|read <sceneId>|epoch <epochId>] [--persona <id>] [--url <hubUrl>] [--json]",
    run: async args => (await memory()).runMemoryCliCommand(args),
  },
  {
    key: "sandbox",
    usage: "[status|check-bin|profile] [--agent <id>] [--config <path>]",
    run: async args => (await import("./sandbox-commands.js")).runSandboxCliCommand(args),
  },
];

const declared: Command[] = [...builtins, ...plugins.map(plugin => ({
  key: plugin.key,
  aliases: plugin.aliases,
  usage: plugin.usage,
  summary: plugin.summary.en,
  unavailable: !plugin.load,
  run: async (args: string[]) => {
    if (!plugin.load) {
      throw Error(`Command unavailable. Install or build ${plugin.name} with its ./cli export.`);
    }
    return (await plugin.load()).default(args);
  },
}))];

export const commands = declared.flatMap(command => [
  command, ...(command.aliases ?? []).map(key => ({ ...command, key })),
]);
const seen = new Set<string>();
for (const { key } of commands) {
  const fault = cliCommandKeyFault(key);
  if (fault || seen.has(key)) throw Error(`Invalid EMA command "${key}": ${fault ?? "duplicate key"}`);
  seen.add(key);
}

export function printEmaCliUsage(list: Command[] = declared): void {
  const rows = list.filter(c => !c.unavailable).map(({ key, usage, summary }) =>
    `  ema ${key.replaceAll(".", " ")} ${usage}` + (summary ? `\n    ${summary}` : ""));
  console.log(`EMA Command-Line Interface (RFC-0001 .. RFC-0008)\n\n${rows.join("\n\n")}\n`);
}
