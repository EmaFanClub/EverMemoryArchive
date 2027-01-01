import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { requireNonEmptyString } from "@prism-shadow/ema-core/config.js";
import { parseWorldSettings, splitList, worldStringList, type WorldSettings as WorldConfig } from "@prism-shadow/ema-world/settings.js";
import type { EmaRouter } from "@prism-shadow/ema-world/interfaces.js";
import type { EmaWorldContribution } from "@prism-shadow/ema-world/world-ipc.js";
import { parseActivitiesConfig, type EmaActivitiesConfig } from "./activities.js";
import { parseBudgetConfig } from "@prism-shadow/ema-budget/config.js";
import type { EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import { parseCognitionConfig, type EmaCognitionConfig } from "@prism-shadow/ema-cognition/profile.js";
import { parseSensesConfig } from "@prism-shadow/ema-cognition/senses/config.js";
import type { EmaSensesConfig } from "@prism-shadow/ema-cognition/senses/types.js";
import { DEFAULT_GLOBAL_CONFIG_PATH, DEFAULT_PENGUIN_PROJECT_ID, resolveEmaPluginDataDir } from "./paths.js";
import { memoryModelsFor, parseModelConfig, type EmaModelConfig } from "./model.js";
import { parseSandboxConfig, type EmaGlobalSandboxConfig } from "./sandbox-policy.js";

export interface EmaGlobalConfig extends WorldConfig {
  appDataDir: string;
  personasDir: string;
  model?: EmaModelConfig;
  cognition?: EmaCognitionConfig;
  senses?: EmaSensesConfig;
  activities?: EmaActivitiesConfig;
  budget?: EmaBudgetPolicyConfig;
  sandbox?: EmaGlobalSandboxConfig;
}

type Fields = Record<string, unknown>;
type Router = Pick<EmaRouter, "read">;

/** Only the World knows its settings. The host owns the configuration write and live router. */
export type WorldSettings = {
  read(config: EmaGlobalConfig, agent: Fields): Fields;
  save(
    config: EmaGlobalConfig,
    input: Fields,
    commit: (patch: (section: Fields) => void, agent?: Fields) => void,
    test: boolean,
    router?: Router,
  ): Promise<Fields | void> | void;
  disconnect?(router: Router): Promise<unknown>;
  binding?(config: EmaGlobalConfig): string | undefined;
  setBinding?(world: Fields, target: string | null): void;
};

export const channelSettings = {
  worldId: "channel",
  configFields: [{ key: "channels", label: "频道", type: "text" }],
  read: cfg => ({ channels: worldStringList(cfg, "channel", "channels") }),
  save: (_cfg, input, commit) => commit(section => { section.channels = splitList(input.channels); }),
} satisfies WorldSettings & Pick<EmaWorldContribution, "worldId" | "configFields">;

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
      },
    };
    fs.writeFileSync(configPath, stringifyToml(initialDoc), { mode: 0o600 });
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
  const parsed = parseToml(rawText);

  const appDataDir = requireNonEmptyString(parsed.app_data_dir, "app_data_dir", resolvedPath);
  const personasDir = requireNonEmptyString(parsed.personas_dir, "personas_dir", resolvedPath);
  const world = parseWorldSettings(parsed.world, resolvedPath);
  const senses = parseSensesConfig(parsed.senses, resolvedPath);
  const cognition = parseCognitionConfig(parsed.cognition);
  const activities = parseActivitiesConfig(parsed.activities, resolvedPath);
  const budget = parseBudgetConfig(parsed.budget);
  const model = parseModelConfig(parsed.model);
  const sandbox = parseSandboxConfig(parsed.sandbox, resolvedPath);

  const cfg: EmaGlobalConfig = {
    configPath: resolvedPath, appDataDir, personasDir, world,
    ...(senses && { senses }),
    ...(cognition && { cognition }),
    ...(activities && { activities }),
    ...(budget && { budget }),
    ...(model && { model }),
    ...(sandbox && { sandbox }),
  };
  // Reject incomplete actor model bindings at configuration time, not on the first live batch.
  for (const id of Object.keys(cognition?.personas ?? {})) memoryModelsFor(cfg, id);
  return cfg;
}

export type EmaPaths = Pick<EnsureEmaGlobalConfigOptions, "dataRoot" | "configPath" | "personasDir" | "appDataDir">;

// Background services can keep using their own startup settings during a config rewrite.
export function configReader(initial: EmaGlobalConfig) {
  return () => {
    try { return loadEmaGlobalConfig(initial.configPath); }
    catch { return initial; }
  };
}

function ensurePersonasDir(dir: string): string {
  const absolute = path.resolve(dir);
  fs.mkdirSync(absolute, { recursive: true });
  return absolute;
}

export function resolveEmaConfig({ dataRoot, configPath, appDataDir, personasDir }: EmaPaths = {}): EmaGlobalConfig {
  const cfg = ensureEmaGlobalConfig({ dataRoot, configPath, appDataDir, personasDir });
  return personasDir && personasDir !== cfg.personasDir ? { ...cfg, personasDir: ensurePersonasDir(personasDir) } : cfg;
}

export function getPersonasDir(paths: EmaPaths = {}): string {
  return paths.personasDir ? ensurePersonasDir(paths.personasDir) : resolveEmaConfig(paths).personasDir;
}
