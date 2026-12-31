/**
 * @prism-shadow/ema - Global & Agent Configuration Types and Canonical Path Helpers
 */

import os from "node:os";
import path from "node:path";
import type { EmaPersonaInterestConfig, QuietPolicyConfig } from "./activities/types.js";
import type { EmaBudgetPolicyConfig } from "./budget/index.js";
import type { EmaSensesConfig } from "./senses/index.js";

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

export interface EmaGlobalSandboxConfig {
  owner: string;
  allowedBins: string[];
  roPaths?: string[];
  emaAgents?: string[];
}

export interface EmaPersonaActivityConfig {
  /** Explicit opt-in for a single pinned channel; never inferred from persona or world. */
  initiative?: "outgoing";
  /** Private operator-provided preference, for this route only. */
  contactNote?: string;
  /** Confirmed background supplied locally for this route, not messages or inferred interests. */
  contactFacts?: string[];
  /** Read-only opt-ins on this persona's pinned route. Neither enables posting. */
  publicShelf?: boolean;
  /** Exact transport / conversation / sender triples, never nickname based. */
  placeGuides?: Array<{ world: string; channelId: string; senderId: string }>;
  /** Operator names for already-configured source hosts; not additional URLs. */
  placeAliases?: Record<string, string>;
  placeFeeds?: boolean;
  placeAddress?: string;
  stickerDrawer?: boolean;
  /** Pinned target world. Proactive messages NEVER drift away from this target. */
  world: string;
  /** Pinned target channel ID. */
  channelId: string;
  /** Scope tag for memory & Open Loops isolation (defaults to `channelId`). */
  scope: string;
  /** Optional human-readable target label (e.g. `"示例交流群"`). */
  label?: string;
  /** Minimum interval for an idle Actor observation, in minutes (default 120). */
  minWakeMinutes?: number;
  /** Maximum interval for an idle Actor observation, in minutes (default 240). */
  maxWakeMinutes?: number;
  /** Legacy cadence in minutes, used only when both interval bounds are omitted. */
  heartbeatIntervalMinutes?: number;
  /** Whether to allow drifting to `lastActiveRoute` if unpinned (default `false`). */
  allowRouteDrift?: boolean;
  /** Optional per-persona Quiet Policy overrides. */
  quietPolicy?: Partial<QuietPolicyConfig>;
  /** Optional interest profile for autonomous social media browsing. */
  interests?: EmaPersonaInterestConfig;
}

export interface EmaActivitiesConfig {
  personas: Record<string, EmaPersonaActivityConfig>;
}

export interface EmaPersonaModelOverride {
  provider?: string;
  modelId?: string;
  thinkingLevel?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface EmaModelConfig extends EmaPersonaModelOverride {
  personas?: Record<string, EmaPersonaModelOverride>;
}

export interface EmaGlobalConfig {
  configPath: string;
  appDataDir: string;
  personasDir: string;
  model?: EmaModelConfig;
  cognition?: import("./cognition/profile.js").EmaCognitionConfig;
  world: {
    dataDir: string;
    /** TOML snapshot. Installed Worlds own validation and defaults for their own table. */
    sections?: Readonly<Record<string, unknown>>;
    /** Resolved `db_path` overrides for any horizontally contributed `[world.<id>]` tables. */
    customDbPaths?: Record<string, string>;
    /** Explicit per-world companion bindings (`[world.bindings]`). */
    bindings?: Record<string, string>;
  };
  senses?: EmaSensesConfig;
  activities?: EmaActivitiesConfig;
  budget?: EmaBudgetPolicyConfig;
  sandbox?: EmaGlobalSandboxConfig;
}

export interface EmaAgentSpecificConfig {
  configPath: string;
  agent: {
    id: string;
    name: string;
    owner: string;
  };
  world: Record<string, {channelId: string}>;
  sandbox?: {
    ownerApprovedBins: string[];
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
}

export function requireStringArray(val: unknown, fieldName: string, sourcePath: string): string[] {
  if (!Array.isArray(val) || val.some((item) => typeof item !== "string")) {
    throw new Error(
      `[EMA Config Panic] Missing or invalid string array field '${fieldName}' in ${sourcePath}`,
    );
  }
  return val.map((item) => item.trim());
}
