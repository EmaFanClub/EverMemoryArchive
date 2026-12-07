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

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";

export const DEFAULT_PENGUIN_PROJECT_ID = "default_project";
export const PENGUIN_SYSTEM_AGENT_ID = "system_agent";
export const EMA_APP_ID = "ema";

/**
 * Resolves the Penguin PRFC-0032 / PRFC-0034 / PRFC-0036 compliant plugin data folder
 * for EMA inside a Penguin data root:
 * `<dataRoot>/projects/<projectId>/agents/system_agent/app/data/ema`
 */
export function resolveEmaPluginDataDir(
  dataRoot: string = path.join(os.homedir(), ".penguin", "data"),
  projectId: string = DEFAULT_PENGUIN_PROJECT_ID,
): string {
  return path.join(
    path.resolve(dataRoot),
    "projects",
    projectId,
    "agents",
    PENGUIN_SYSTEM_AGENT_ID,
    "app",
    "data",
    EMA_APP_ID,
  );
}

export const DEFAULT_GLOBAL_CONFIG_PATH = path.join(
  resolveEmaPluginDataDir(),
  "config.toml",
);

export interface EmaWorldWebConfig {
  dbPath: string;
  initialSessions: string[];
  channelId?: string;
}

export interface EmaWorldQQBotConfig {
  dbPath: string;
  appId: string;
  appSecret?: string;
  appSecretFile?: string;
  transport: "websocket" | "webhook" | "passive";
  sandbox: boolean;
  defaultPersona?: string;
  personaByOpenId?: Record<string, string>;
  aliases?: Record<string, string>;
  proactiveDailyLimit?: number;
  /** Optional Bearer / X-Signature / access_token protecting observer push & WS endpoints. */
  observerToken?: string;
  /** Optional Forward OneBot 11 Universal WebSocket URL (e.g. `ws://127.0.0.1:13001/`). */
  observerWsUrl?: string;
  /** Optional QQ group IDs observed by SnowLuma/OneBot for active `get_group_msg_history` WS lookup. */
  observerGroups?: string[];
}

export function resolveQQBotAppSecret(cfg: Pick<EmaWorldQQBotConfig, "appSecret" | "appSecretFile">): string {
  if (cfg.appSecretFile) {
    const resolved = path.resolve(cfg.appSecretFile);
    if (!fs.existsSync(resolved)) {
      throw new Error(`[EMA Config Panic] qqbot.app_secret_file not found: ${resolved}`);
    }
    return fs.readFileSync(resolved, "utf8").trim();
  }
  return (cfg.appSecret || "").trim();
}

function resolveConfigRelativePath(rawPath: string, configPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === ":memory:" || path.isAbsolute(trimmed)) return trimmed;
  return path.resolve(path.dirname(path.resolve(configPath)), trimmed);
}

/**
 * Atomically patches `[world]` in `config.toml` via same-directory temp file + rename.
 * Always writes atomically (preventing truncated config files on crash/error) and applies
 * `0600` permissions before rename whenever `chmod0600` is true.
 */
export function updateEmaWorldConfig(
  configPath: string,
  updater: (world: Record<string, unknown>) => void,
  options: { chmod0600?: boolean } = {},
): Record<string, unknown> {
  const initialPath = path.resolve(configPath);
  // Follow existing symlinks so atomic rename updates the target file instead of replacing the link.
  const resolvedPath = fs.existsSync(initialPath) ? fs.realpathSync(initialPath) : initialPath;
  const rawToml = parseToml(fs.readFileSync(resolvedPath, "utf8")) as Record<string, any>;
  if (!rawToml.world || typeof rawToml.world !== "object") {
    rawToml.world = {};
  }
  updater(rawToml.world as Record<string, unknown>);
  const serialized = stringifyToml(rawToml);

  const dir = path.dirname(resolvedPath);
  const tmpPath = path.join(
    dir,
    `.config.toml.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  let targetMode = 0o644;
  if (options.chmod0600) {
    targetMode = 0o600;
  } else if (process.platform !== "win32") {
    try {
      targetMode = fs.statSync(resolvedPath).mode & 0o777;
    } catch {
      targetMode = 0o644;
    }
  }
  try {
    const fd = fs.openSync(
      tmpPath,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
      targetMode,
    );
    try {
      fs.writeFileSync(fd, serialized, "utf8");
    } finally {
      fs.closeSync(fd);
    }
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(tmpPath, targetMode);
      } catch {
        // Ignore chmod failure on restricted filesystems
      }
    }
    fs.renameSync(tmpPath, resolvedPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
  return rawToml.world as Record<string, unknown>;
}

/**
 * Safely patches a single `[world.<worldKey>]` table in `config.toml` and persists it atomically.
 * Used by horizontal world plugins (e.g. `ema qqbot setup`) so they do not need
 * their own TOML parser dependency.
 */
export function updateEmaWorldSection(
  configPath: string,
  worldKey: string,
  updater: (prev: Record<string, unknown>) => Record<string, unknown>,
  options: { chmod0600?: boolean } = {},
): Record<string, unknown> {
  let result: Record<string, unknown> = {};
  updateEmaWorldConfig(
    configPath,
    (world) => {
      const prev =
        world[worldKey] && typeof world[worldKey] === "object"
          ? ({ ...(world[worldKey] as Record<string, unknown>) } as Record<string, unknown>)
          : {};
      result = updater(prev);
      world[worldKey] = result;
    },
    options,
  );
  return result;
}

export interface EmaWorldBilibiliConfig {
  dbPath: string;
  rooms: string[];
  videoTargets: string[];
  dmTargets: string[];
}

export interface EmaWorldChannelConfig {
  dbPath: string;
  channels: string[];
}

export interface EmaGlobalSandboxConfig {
  owner: string;
  allowedBins: string[];
  roPaths?: string[];
  emaAgents?: string[];
}

export interface EmaGlobalConfig {
  configPath: string;
  appDataDir: string;
  personasDir: string;
  world: {
    host: string;
    port: number;
    url: string;
    dataDir: string;
    web: EmaWorldWebConfig;
    qqbot?: EmaWorldQQBotConfig;
    bilibili: EmaWorldBilibiliConfig;
    channel: EmaWorldChannelConfig;
    /** Resolved `db_path` overrides for any horizontally contributed `[world.<id>]` tables. */
    customDbPaths?: Record<string, string>;
    /** Explicit per-world companion bindings (`[world.bindings]`, e.g. `qqbot = "sakana-kawaii"`). */
    bindings?: Record<string, string>;
  };
  sandbox?: EmaGlobalSandboxConfig;
}

export interface EmaAgentSpecificConfig {
  configPath: string;
  agent: {
    id: string;
    name: string;
    owner: string;
  };
  world: {
    url: string;
    web: {
      channelId: string;
    };
  };
  sandbox?: {
    ownerApprovedBins: string[];
  };
}

function requireNonEmptyString(val: unknown, fieldName: string, sourcePath: string): string {
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid required string field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.trim();
}

function requirePositiveInt(val: unknown, fieldName: string, sourcePath: string): number {
  if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid positive integer field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val;
}

function requireStringArray(val: unknown, fieldName: string, sourcePath: string): string[] {
  if (!Array.isArray(val) || val.some((item) => typeof item !== "string")) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid string array field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.map((item) => item.trim());
}

function parseStringRecord(val: unknown): Record<string, string> | undefined {
  if (!val || typeof val !== "object" || Array.isArray(val)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) {
      out[k] = v.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseQQBotConfig(
  raw: unknown,
  worldsDir: string,
  sourcePath: string,
): EmaWorldQQBotConfig | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const rawTransport = typeof obj.transport === "string" ? obj.transport.trim() : "websocket";
  if (rawTransport !== "websocket" && rawTransport !== "webhook" && rawTransport !== "passive") {
    throw new Error(
      `[EMA Config Panic] Invalid world.qqbot.transport '${rawTransport}' in ${sourcePath} (expected websocket | webhook | passive)`,
    );
  }
  const dbPath =
    typeof obj.db_path === "string" && obj.db_path.trim()
      ? resolveConfigRelativePath(obj.db_path, sourcePath)
      : path.join(worldsDir, "qqbot-world.sqlite");
  return {
    dbPath,
    appId: typeof obj.app_id === "string" ? obj.app_id.trim() : "",
    appSecret: typeof obj.app_secret === "string" && obj.app_secret.trim() ? obj.app_secret.trim() : undefined,
    appSecretFile:
      typeof obj.app_secret_file === "string" && obj.app_secret_file.trim()
        ? resolveConfigRelativePath(obj.app_secret_file, sourcePath)
        : undefined,
    transport: rawTransport,
    sandbox: Boolean(obj.sandbox),
    defaultPersona:
      typeof obj.default_persona === "string" && obj.default_persona.trim()
        ? obj.default_persona.trim()
        : undefined,
    personaByOpenId: parseStringRecord(obj.persona_by_openid),
    aliases: parseStringRecord(obj.aliases),
    proactiveDailyLimit:
      typeof obj.proactive_daily_limit === "number" &&
      Number.isInteger(obj.proactive_daily_limit) &&
      obj.proactive_daily_limit >= 0
        ? obj.proactive_daily_limit
        : undefined,
    observerToken:
      typeof obj.observer_token === "string" && obj.observer_token.trim()
        ? obj.observer_token.trim()
        : undefined,
    observerWsUrl:
      typeof obj.observer_ws_url === "string" && obj.observer_ws_url.trim()
        ? obj.observer_ws_url.trim()
        : undefined,
    observerGroups: Array.isArray(obj.observer_groups)
      ? obj.observer_groups
          .map((g) => String(g ?? "").trim())
          .filter(Boolean)
      : undefined,
  };
}

export interface EnsureEmaGlobalConfigOptions {
  /** Penguin server data root (e.g. `~/.penguin/data` or injected `Paths.root`). */
  dataRoot?: string;
  /** Penguin project id owning this EMA app instance (defaults to `default_project`). */
  projectId?: string;
  /**
   * Explicit EMA plugin data directory (e.g. from Penguin `AppData.dataPaths(projectId, "ema").dataDir`).
   * Defaults to `<dataRoot>/projects/<projectId>/agents/system_agent/app/data/ema`.
   */
  emaDataDir?: string;
  /** Explicit path to global `config.toml` (defaults to `<emaDataDir>/config.toml`). */
  configPath?: string;
  /** Explicit Penguin project app data dir (defaults to `<dataRoot>/projects/<projectId>`). */
  appDataDir?: string;
  /** Explicit personas directory (defaults to `<emaDataDir>/personas`). */
  personasDir?: string;
  /** Shared world server port (defaults to 17480). */
  worldPort?: number;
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
    const port = options.worldPort ?? 17480;

    fs.mkdirSync(path.dirname(configPath), { recursive: true, mode: 0o700 });
    fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(worldsDir, { recursive: true, mode: 0o700 });

    const initialDoc = {
      app_data_dir: appDataDir,
      personas_dir: personasDir,
      world: {
        host: "127.0.0.1",
        port,
        url: `http://127.0.0.1:${port}`,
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
  const parsed = parseToml(rawText) as Record<string, any>;

  const appDataDir = requireNonEmptyString(parsed.app_data_dir, "app_data_dir", resolvedPath);
  const personasDir = requireNonEmptyString(parsed.personas_dir, "personas_dir", resolvedPath);

  const world = parsed.world;
  if (!world || typeof world !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world] section in ${resolvedPath}`);
  }

  const host = requireNonEmptyString(world.host, "world.host", resolvedPath);
  const port = requirePositiveInt(world.port, "world.port", resolvedPath);
  const url = requireNonEmptyString(world.url, "world.url", resolvedPath).replace(/\/$/, "");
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

  return {
    configPath: resolvedPath,
    appDataDir,
    personasDir,
    world: {
      host,
      port,
      url,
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
      ...(parseStringRecord(world.bindings) ? { bindings: parseStringRecord(world.bindings) } : {}),
    },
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
      url: requireNonEmptyString(parsed.world.url, "world.url", resolvedAgentPath).replace(
        /\/$/,
        "",
      ),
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
