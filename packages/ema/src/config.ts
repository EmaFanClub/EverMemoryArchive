/**
 * @prism-shadow/ema - Global & Agent-Specific TOML Configuration Loader
 *
 * Principles:
 * 1. Configuration is driven by global `config.toml` under Penguin's PRFC-0032/0034/0036
 *    system-app data folder (`~/.penguin/data/projects/default_project/agents/system_agent/app/data/ema/config.toml`)
 *    and agent-specific `config.toml` (`<app_data_dir>/agents/<agentId>/agent_state/config.toml`).
 *    No environment variable (`process.env`) lookups.
 * 2. Fail fast (panic) on missing or malformed configuration instead of silent fallbacks.
 */

import fs from "node:fs";
import { memoryModelsFor, parseCognitionConfig } from "./cognition/profile.js";
import os from "node:os";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  parseActivitiesConfig,
  parseBudgetConfig,
  parseQQBotConfig,
  parseSensesConfig,
  parseStringRecord,
  requireNonEmptyString,
  requireStringArray,
  resolveConfigRelativePath,
} from "./config-parsers.js";
import {
  DEFAULT_GLOBAL_CONFIG_PATH,
  DEFAULT_PENGUIN_PROJECT_ID,
  resolveEmaPluginDataDir,
  type EmaAgentSpecificConfig,
  type EmaGlobalConfig,
  type EmaModelConfig,
  type EmaPersonaModelOverride,
  type EnsureEmaGlobalConfigOptions,
} from "./config-types.js";

export * from "./config-types.js";
export * from "./config-writers.js";

export function parseQQBotChannelId(
  channelId: string,
): { scope: "c2c" | "group"; openId: string } | null {
  for (const scope of ["c2c", "group"] as const) {
    const prefix = `qqbot:${scope}:`;
    if (channelId.startsWith(prefix)) {
      const openId = channelId.slice(prefix.length).trim();
      return openId ? { scope, openId } : null;
    }
  }
  return null;
}

/** The QQ adapter and the host must agree on the override before applying a default. */
export function qqChannelPersona(
  map: Readonly<Record<string, string>> | undefined,
  channelId: string,
): string | undefined {
  if (!map) return undefined;
  if (Object.hasOwn(map, channelId) && map[channelId]) return map[channelId];
  const openId = parseQQBotChannelId(channelId)?.openId;
  return openId && Object.hasOwn(map, openId) ? map[openId] : undefined;
}

/**
 * Ensures an explicit global EMA `config.toml` and its core directories
 * (`personas_dir`, `world.data_dir`) exist on disk, then loads and validates
 * the file via `loadEmaGlobalConfig()`.
 *
 * Used by first-run onboarding (`@penguinharness/use-ema`) so fresh installs
 * materialize a valid TOML file instead of failing on a missing file.
 */
export function ensureEmaGlobalConfig(
  options: EnsureEmaGlobalConfigOptions = {},
): EmaGlobalConfig {
  const dataRoot = path.resolve(
    options.dataRoot ?? path.join(os.homedir(), ".penguin", "data"),
  );
  const projectId = options.projectId?.trim() || DEFAULT_PENGUIN_PROJECT_ID;
  const emaRoot = path.resolve(
    options.emaDataDir ?? resolveEmaPluginDataDir(dataRoot, projectId),
  );
  const configPath = path.resolve(
    options.configPath ?? path.join(emaRoot, "config.toml"),
  );

  if (!fs.existsSync(configPath)) {
    const appDataDir = path.resolve(
      options.appDataDir ?? path.join(dataRoot, "projects", projectId),
    );
    const personasDir = path.resolve(
      options.personasDir ?? path.join(emaRoot, "personas"),
    );
    const worldsDir = path.join(emaRoot, "worlds");

    fs.mkdirSync(path.dirname(configPath), { recursive: true, mode: 0o700 });
    fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(worldsDir, { recursive: true, mode: 0o700 });

    const initialDoc = {
      app_data_dir: appDataDir,
      personas_dir: personasDir,
      world: {
        data_dir: worldsDir,
        installed_by_persona: {},
        web: {
          db_path: path.join(worldsDir, "web-world.sqlite"),
          initial_sessions: ["default"],
        },
        qqbot: {
          db_path: path.join(worldsDir, "qqbot-world.sqlite"),
          app_id: "",
          transport: "websocket",
          sandbox: false,
        },
        bilibili: {
          db_path: path.join(worldsDir, "bilibili-world.sqlite"),
          rooms: [],
          video_targets: [],
          dm_targets: [],
        },
        channel: {
          db_path: path.join(worldsDir, "channel-world.sqlite"),
          channels: [],
        },
      },
    };
    fs.writeFileSync(configPath, stringifyToml(initialDoc), "utf8");
  }

  const loaded = loadEmaGlobalConfig(configPath);
  fs.mkdirSync(loaded.personasDir, { recursive: true });
  fs.mkdirSync(loaded.world.dataDir, { recursive: true });
  return loaded;
}

function parseOptionalModelOverride(raw: unknown): EmaPersonaModelOverride | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const provider = typeof obj.provider === "string" ? obj.provider.trim() : undefined;
  const modelId =
    typeof obj.model_id === "string"
      ? obj.model_id.trim()
      : typeof obj.modelId === "string"
        ? obj.modelId.trim()
        : undefined;
  const rawThinking =
    typeof obj.thinking_level === "string"
      ? obj.thinking_level.trim()
      : typeof obj.thinkingLevel === "string"
        ? obj.thinkingLevel.trim()
        : undefined;
  const validThinking = new Set(["low", "medium", "high", "xhigh", "max"]);
  const thinkingLevel =
    rawThinking && validThinking.has(rawThinking)
      ? (rawThinking as EmaPersonaModelOverride["thinkingLevel"])
      : undefined;
  if (!provider && !modelId && !thinkingLevel) return undefined;
  return {
    ...(provider ? { provider } : {}),
    ...(modelId ? { modelId } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  };
}

function parseModelConfig(raw: unknown): EmaModelConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const base = parseOptionalModelOverride(obj) ?? {};
  let personas: Record<string, EmaPersonaModelOverride> | undefined;
  if (obj.personas && typeof obj.personas === "object" && !Array.isArray(obj.personas)) {
    const map: Record<string, EmaPersonaModelOverride> = {};
    for (const [pid, val] of Object.entries(obj.personas as Record<string, unknown>)) {
      const parsed = parseOptionalModelOverride(val);
      if (parsed) map[pid] = parsed;
    }
    if (Object.keys(map).length > 0) personas = map;
  }
  if (!base.provider && !base.modelId && !base.thinkingLevel && !personas) return undefined;
  return {
    ...base,
    ...(personas ? { personas } : {}),
  };
}

/**
 * Loads and validates the global EMA `config.toml` file.
 * Panics immediately if the file is missing, unreadable, or missing required fields.
 */
export function loadEmaGlobalConfig(
  configPath: string = DEFAULT_GLOBAL_CONFIG_PATH,
): EmaGlobalConfig {
  const resolvedPath = path.resolve(configPath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`[EMA Config Panic] Global config.toml not found at: ${resolvedPath}`);
  }

  const rawText = fs.readFileSync(resolvedPath, "utf8");
  return loadEmaGlobalConfigFromText(rawText, resolvedPath);
}

/**
 * Parses and validates global EMA configuration from an already-read TOML snapshot
 * so callers can hash and parse the exact same bytes without TOCTOU races.
 */
export function loadEmaGlobalConfigFromText(
  rawText: string,
  configPath: string = DEFAULT_GLOBAL_CONFIG_PATH,
): EmaGlobalConfig {
  const resolvedPath = path.resolve(configPath);
  const parsed = parseToml(rawText) as Record<string, any>;

  const appDataDir = requireNonEmptyString(parsed.app_data_dir, "app_data_dir", resolvedPath);
  const personasDir = requireNonEmptyString(parsed.personas_dir, "personas_dir", resolvedPath);

  const world = parsed.world;
  if (!world || typeof world !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world] section in ${resolvedPath}`);
  }

  const dataDir = requireNonEmptyString(world.data_dir, "world.data_dir", resolvedPath);

  if (!world.web || typeof world.web !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.web] section in ${resolvedPath}`);
  }
  if (!world.bilibili || typeof world.bilibili !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.bilibili] section in ${resolvedPath}`);
  }
  if (!world.channel || typeof world.channel !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.channel] section in ${resolvedPath}`);
  }

  const customDbPaths: Record<string, string> = Object.create(null);
  for (const [key, section] of Object.entries(world)) {
    if (
      section &&
      typeof section === "object" &&
      !Array.isArray(section) &&
      typeof (section as Record<string, unknown>).db_path === "string" &&
      ((section as Record<string, unknown>).db_path as string).trim()
    ) {
      customDbPaths[key] = resolveConfigRelativePath(
        (section as Record<string, unknown>).db_path as string,
        resolvedPath,
      );
    }
  }

  const senses = parseSensesConfig(parsed.senses, resolvedPath);
  const cognition = parseCognitionConfig(parsed.cognition);
  const activities = parseActivitiesConfig(parsed.activities, resolvedPath);
  const budget = parseBudgetConfig(parsed.budget);
  const bindings = parseStringRecord(world.bindings);
  const model = parseModelConfig(parsed.model);

  const cfg: EmaGlobalConfig = {
    configPath: resolvedPath,
    appDataDir,
    personasDir,
    world: {
      dataDir,
      web: {
        dbPath: resolveConfigRelativePath(
          requireNonEmptyString(world.web.db_path, "world.web.db_path", resolvedPath),
          resolvedPath,
        ),
        initialSessions: requireStringArray(
          world.web.initial_sessions,
          "world.web.initial_sessions",
          resolvedPath,
        ),
      },
      qqbot: parseQQBotConfig(world.qqbot, dataDir, resolvedPath),
      bilibili: {
        dbPath: resolveConfigRelativePath(
          requireNonEmptyString(world.bilibili.db_path, "world.bilibili.db_path", resolvedPath),
          resolvedPath,
        ),
        rooms: requireStringArray(world.bilibili.rooms, "world.bilibili.rooms", resolvedPath),
        videoTargets: requireStringArray(
          world.bilibili.video_targets,
          "world.bilibili.video_targets",
          resolvedPath,
        ),
        dmTargets: requireStringArray(
          world.bilibili.dm_targets,
          "world.bilibili.dm_targets",
          resolvedPath,
        ),
      },
      channel: {
        dbPath: resolveConfigRelativePath(
          requireNonEmptyString(world.channel.db_path, "world.channel.db_path", resolvedPath),
          resolvedPath,
        ),
        channels: requireStringArray(
          world.channel.channels,
          "world.channel.channels",
          resolvedPath,
        ),
      },
      customDbPaths,
      ...(bindings ? { bindings } : {}),
    },
    ...(senses ? { senses } : {}),
    ...(cognition ? { cognition } : {}),
    ...(activities ? { activities } : {}),
    ...(budget ? { budget } : {}),
    ...(model ? { model } : {}),
    ...(parsed.sandbox && typeof parsed.sandbox === "object"
      ? {
          sandbox: {
            owner: requireNonEmptyString(parsed.sandbox.owner, "sandbox.owner", resolvedPath),
            allowedBins: requireStringArray(
              parsed.sandbox.allowed_bins,
              "sandbox.allowed_bins",
              resolvedPath,
            ),
            ...(Array.isArray(parsed.sandbox.ro_paths)
              ? {
                  roPaths: requireStringArray(
                    parsed.sandbox.ro_paths,
                    "sandbox.ro_paths",
                    resolvedPath,
                  ),
                }
              : {}),
            ...(Array.isArray(parsed.sandbox.ema_agents)
              ? {
                  emaAgents: requireStringArray(
                    parsed.sandbox.ema_agents,
                    "sandbox.ema_agents",
                    resolvedPath,
                  ),
                }
              : {}),
          },
        }
      : {}),
  };
  // Reject incomplete actor model bindings at configuration time, not on the first live batch.
  for (const id of Object.keys(cognition?.personas ?? {})) memoryModelsFor(cfg, id);
  return cfg;
}

/**
 * Loads and validates an agent-specific `config.toml` file
 * (`<app_data_dir>/agents/<agentId>/agent_state/config.toml`).
 * Panics immediately if the file is missing or malformed.
 */
export function loadEmaAgentConfig(
  agentId: string,
  options:
    | string
    | {
        globalConfigPath?: string;
        agentConfigPath?: string;
        appDataDir?: string;
      } = {},
): EmaAgentSpecificConfig {
  const opts = typeof options === "string" ? { appDataDir: options } : options;
  if (!opts.agentConfigPath) {
    if (!agentId || agentId === "." || agentId === ".." || !/^[A-Za-z0-9._-]+$/.test(agentId)) {
      throw new Error(`[EMA Config Panic] Invalid agentId '${agentId}'.`);
    }
  }
  const appDataDir = opts.appDataDir || loadEmaGlobalConfig(opts.globalConfigPath).appDataDir;
  const resolvedAgentPath = opts.agentConfigPath
    ? path.resolve(opts.agentConfigPath)
    : path.join(appDataDir, "agents", agentId, "agent_state", "config.toml");

  if (!fs.existsSync(resolvedAgentPath)) {
    throw new Error(
      `[EMA Config Panic] Agent config.toml for '${agentId}' not found at: ${resolvedAgentPath}`,
    );
  }

  const rawText = fs.readFileSync(resolvedAgentPath, "utf8");
  const parsed = parseToml(rawText) as Record<string, any>;

  if (!parsed.agent || typeof parsed.agent !== "object") {
    throw new Error(`[EMA Config Panic] Missing [agent] section in ${resolvedAgentPath}`);
  }
  if (!parsed.world || typeof parsed.world !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world] section in ${resolvedAgentPath}`);
  }
  if (!parsed.world.web || typeof parsed.world.web !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.web] section in ${resolvedAgentPath}`);
  }

  return {
    configPath: resolvedAgentPath,
    agent: {
      id: requireNonEmptyString(parsed.agent.id, "agent.id", resolvedAgentPath),
      name: requireNonEmptyString(parsed.agent.name, "agent.name", resolvedAgentPath),
      owner: requireNonEmptyString(parsed.agent.owner, "agent.owner", resolvedAgentPath),
    },
    world: {
      web: {
        channelId: requireNonEmptyString(
          parsed.world.web.channel_id,
          "world.web.channel_id",
          resolvedAgentPath,
        ),
      },
    },
    ...(parsed.sandbox && typeof parsed.sandbox === "object"
      ? {
          sandbox: {
            ownerApprovedBins: requireStringArray(
              parsed.sandbox.owner_approved_bins,
              "sandbox.owner_approved_bins",
              resolvedAgentPath,
            ),
          },
        }
      : {}),
  };
}

/**
 * Verifies that `binName` is in the global `allowed_bins` or the agent's `owner_approved_bins`.
 * Panics immediately if the binary is not whitelisted, requiring explicit EMA Agent Owner approval.
 */
export function assertSandboxBinaryAllowed(
  binName: string,
  globalCfg: EmaGlobalConfig,
  agentCfg?: EmaAgentSpecificConfig | null,
): void {
  if (!globalCfg.sandbox || globalCfg.sandbox.allowedBins.length === 0) {
    throw new Error(
      `[EMA Sandbox Panic] Missing or empty [sandbox].allowed_bins in ${globalCfg.configPath}`,
    );
  }
  const baseName = path.basename(binName.trim());
  const allowed = new Set([
    ...globalCfg.sandbox.allowedBins,
    ...(agentCfg?.sandbox?.ownerApprovedBins ?? []),
  ]);
  if (!allowed.has(baseName)) {
    const owner = agentCfg?.agent.owner || globalCfg.sandbox.owner;
    const targetConfig = agentCfg?.configPath || globalCfg.configPath;
    throw new Error(
      `[EMA Sandbox Panic] Binary '${baseName}' is blocked (not in sandbox bin whitelist). Execution requires explicit approval from the EMA Agent Owner ('${owner}') via [sandbox].owner_approved_bins in ${targetConfig}.`,
    );
  }
}

/**
 * Determines whether a given agent is an EMA companion agent subject to the
 * Dual-Whitelist sandbox. An agent is an EMA companion if:
 * 1. It is explicitly listed in `[sandbox].ema_agents` in global `config.toml`, OR
 * 2. Its agent directory contains `agent_state/config.toml` with valid `[agent]` and `[world]` sections.
 */
export function isEmaAgent(
  agentId: string,
  options: {
    globalCfg?: EmaGlobalConfig | null;
    agentDir?: string;
    appDataDir?: string;
  } = {},
): boolean {
  if (options.globalCfg?.sandbox?.emaAgents?.includes(agentId)) {
    return true;
  }
  const appDataDir = options.appDataDir ?? options.globalCfg?.appDataDir;
  const agentDir =
    options.agentDir ??
    (appDataDir ? path.join(appDataDir, "agents", agentId) : undefined);
  if (agentDir) {
    const agentCfgPath = path.join(agentDir, "agent_state", "config.toml");
    if (fs.existsSync(agentCfgPath)) {
      try {
        const raw = fs.readFileSync(agentCfgPath, "utf8");
        const parsed = parseToml(raw) as Record<string, any>;
        if (parsed && typeof parsed === "object" && parsed.agent && parsed.world) {
          return true;
        }
      } catch {
        return false;
      }
    }
  }
  return false;
}
