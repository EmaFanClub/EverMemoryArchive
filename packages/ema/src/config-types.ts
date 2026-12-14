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
  /** Optional local per-app limit on proactive message bubbles per UTC day. Zero disables active sends. */
  proactiveDailyLimit?: number;
  /** Optional Bearer / X-Signature / access_token protecting observer push & WS endpoints. */
  observerToken?: string;
  /** Optional Forward OneBot 11 Universal WebSocket URL (e.g. `ws://127.0.0.1:13001/`). */
  observerWsUrl?: string;
  /** Optional QQ group IDs observed by SnowLuma/OneBot for active `get_group_msg_history` WS lookup. */
  observerGroups?: string[];
  /** Optional explicit map from official `group_openid` (or `qqbot:group:<openid>`) to OneBot numeric `group_id`. */
  observerGroupMap?: Record<string, string>;
  /** Bot's sender ID in OneBot, distinct from the observing account and official app ID. */
  observerBotUserId?: string;
  /** Verified human bindings: official member openid -> OneBot user ID. Never infer from names. */
  observerUserMap?: Record<string, string>;
  /** Max preceding observed group messages attached when @mentioned (0..15, default 6; 0 disables). */
  observerContextMessages?: number;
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
  /** Pinned target world (e.g. `"qqbot"`). Proactive messages NEVER drift away from this target. */
  world: string;
  /** Pinned target channel ID (e.g. `"qqbot:group:8FBC7C..."`). */
  channelId: string;
  /** Scope tag for memory & Open Loops isolation (defaults to `channelId`). */
  scope: string;
  /** Optional human-readable target label (e.g. `"示例交流群"`). */
  label?: string;
  /** Organic minimum wake interval in minutes (default 60). */
  minWakeMinutes?: number;
  /** Organic maximum wake interval in minutes (default 210). */
  maxWakeMinutes?: number;
  /** Legacy alias for wake interval in minutes (converted to organic band if min/max omitted). */
  heartbeatIntervalMinutes?: number;
  /** Whether to allow drifting to `lastActiveRoute` if unpinned (default `false`). */
  allowRouteDrift?: boolean;
  /** Optional per-persona Quiet Policy overrides. */
  quietPolicy?: Partial<QuietPolicyConfig>;
  /** Optional interest profile for autonomous social media browsing (Bilibili / HN / RSS). */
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
