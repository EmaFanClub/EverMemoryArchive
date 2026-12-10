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
import type { EmaPersonaInterestConfig, QuietPolicyConfig } from "./activities/types.js";
import { validatePublicHttpsFeedUrl } from "./activities/net-guard.js";
import {
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
} from "./budget/index.js";
import { MAX_OBSERVER_CONTEXT_MESSAGES } from "./input-batcher.js";
import {
  DEFAULT_MINIMAX_TTS_MAX_CHARS,
  DEFAULT_MINIMAX_TTS_MODEL,
  DEFAULT_STT_MODEL,
  type EmaSensesConfig,
  type EmaSttConfig,
  type EmaTtsConfig,
  type EmaTtsTimberWeight,
  validateSttEndpointUrl,
} from "./senses/index.js";

export const DEFAULT_PENGUIN_PROJECT_ID = "default_project";
export const PENGUIN_SYSTEM_AGENT_ID = "system_agent";
export const EMA_APP_ID = "ema-beta";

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
  /** Optional explicit map from official `group_openid` (or `qqbot:group:<openid>`) to OneBot numeric `group_id`. */
  observerGroupMap?: Record<string, string>;
  /** Max preceding observed group messages attached when @mentioned (0..15, default 6; 0 disables). */
  observerContextMessages?: number;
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

function tomlContainsSecrets(rawToml: Record<string, any>): boolean {
  const hasSecretStr = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  return Boolean(
    hasSecretStr(rawToml?.world?.qqbot?.app_secret) ||
      hasSecretStr(rawToml?.world?.qqbot?.observer_token) ||
      hasSecretStr(rawToml?.senses?.tts?.api_key) ||
      hasSecretStr(rawToml?.senses?.stt?.api_key),
  );
}

/**
 * Cross-process atomic lockfile around read-modify-write config updates so concurrent
 * writers cannot clobber each other or resurrect a freshly removed secret.
 */
function withConfigFileLock<T>(resolvedPath: string, fn: () => T): T {
  const lockPath = `${resolvedPath}.lock`;
  const maxWaitMs = 5_000;
  const staleMs = 30_000;
  const deadline = Date.now() + maxWaitMs;
  let lockFd: number | null = null;

  while (lockFd === null) {
    try {
      lockFd = fs.openSync(
        lockPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      fs.writeFileSync(lockFd, `${process.pid}\n${Date.now()}\n`, "utf8");
    } catch (err: any) {
      if (err?.code !== "EEXIST") throw err;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`[EMA Config Panic] Timed out acquiring lock on ${resolvedPath}`);
      }
      // Synchronous short yield (5ms) using Atomics.wait on a private buffer.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }

  try {
    return fn();
  } finally {
    try {
      if (lockFd !== null) fs.closeSync(lockFd);
    } catch {
      // Ignore close error
    }
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore unlink error
    }
  }
}

function writeTomlDocumentAtomic(
  resolvedPath: string,
  rawToml: Record<string, any>,
  options: { chmod0600?: boolean } = {},
): void {
  const serialized = stringifyToml(rawToml);
  const dir = path.dirname(resolvedPath);
  const tmpPath = path.join(
    dir,
    `.config.toml.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  const mustBe0600 = Boolean(options.chmod0600) || tomlContainsSecrets(rawToml);
  let targetMode = 0o644;
  if (mustBe0600) {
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
      if (process.platform !== "win32") {
        try {
          fs.fchmodSync(fd, targetMode);
        } catch {
          // Ignore fchmod failure on restricted filesystems
        }
      }
      try {
        fs.fsyncSync(fd);
      } catch {
        // Ignore fsync failure on virtual filesystems
      }
    } finally {
      fs.closeSync(fd);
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
}

/**
 * Atomically patches `[world]` in `config.toml` under a cross-process lock via same-directory
 * temp file + fsync + rename. Automatically enforces `0600` whenever any secret field is present.
 */
export function updateEmaWorldConfig(
  configPath: string,
  updater: (world: Record<string, unknown>) => void,
  options: { chmod0600?: boolean } = {},
): Record<string, unknown> {
  const initialPath = path.resolve(configPath);
  const resolvedPath = fs.existsSync(initialPath) ? fs.realpathSync(initialPath) : initialPath;
  return withConfigFileLock(resolvedPath, () => {
    const rawToml = parseToml(fs.readFileSync(resolvedPath, "utf8")) as Record<string, any>;
    if (!rawToml.world || typeof rawToml.world !== "object") {
      rawToml.world = {};
    }
    updater(rawToml.world as Record<string, unknown>);
    writeTomlDocumentAtomic(resolvedPath, rawToml, options);
    return rawToml.world as Record<string, unknown>;
  });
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

/**
 * Atomically patches `[senses.<senseKey>]` in `config.toml` under the shared cross-process lock.
 * Automatically enforces `0600` whenever secret fields are present.
 */
export function updateEmaSensesSection(
  configPath: string,
  senseKey: string,
  updater: (prev: Record<string, unknown>) => Record<string, unknown>,
  options: { chmod0600?: boolean } = {},
): Record<string, unknown> {
  const initialPath = path.resolve(configPath);
  const resolvedPath = fs.existsSync(initialPath) ? fs.realpathSync(initialPath) : initialPath;
  return withConfigFileLock(resolvedPath, () => {
    const rawToml = parseToml(fs.readFileSync(resolvedPath, "utf8")) as Record<string, any>;
    if (!rawToml.senses || typeof rawToml.senses !== "object" || Array.isArray(rawToml.senses)) {
      rawToml.senses = {};
    }
    const prev =
      rawToml.senses[senseKey] &&
      typeof rawToml.senses[senseKey] === "object" &&
      !Array.isArray(rawToml.senses[senseKey])
        ? ({ ...(rawToml.senses[senseKey] as Record<string, unknown>) } as Record<string, unknown>)
        : {};
    const result = updater(prev);
    rawToml.senses[senseKey] = result;
    writeTomlDocumentAtomic(resolvedPath, rawToml, options);
    return result;
  });
}

/**
 * Atomically patches `[activities.personas.<personaId>]` in `config.toml` under the shared lock.
 */
export function updateEmaActivitiesPersonaSection(
  configPath: string,
  personaId: string,
  updater: (prev: Record<string, unknown>) => Record<string, unknown>,
): Record<string, unknown> {
  const initialPath = path.resolve(configPath);
  const resolvedPath = fs.existsSync(initialPath) ? fs.realpathSync(initialPath) : initialPath;
  return withConfigFileLock(resolvedPath, () => {
    const rawToml = parseToml(fs.readFileSync(resolvedPath, "utf8")) as Record<string, any>;
    if (
      !rawToml.activities ||
      typeof rawToml.activities !== "object" ||
      Array.isArray(rawToml.activities)
    ) {
      rawToml.activities = {};
    }
    if (
      !rawToml.activities.personas ||
      typeof rawToml.activities.personas !== "object" ||
      Array.isArray(rawToml.activities.personas)
    ) {
      rawToml.activities.personas = {};
    }
    const prev =
      rawToml.activities.personas[personaId] &&
      typeof rawToml.activities.personas[personaId] === "object" &&
      !Array.isArray(rawToml.activities.personas[personaId])
        ? ({ ...(rawToml.activities.personas[personaId] as Record<string, unknown>) } as Record<
            string,
            unknown
          >)
        : {};
    const result = updater(prev);
    rawToml.activities.personas[personaId] = result;
    writeTomlDocumentAtomic(resolvedPath, rawToml);
    return result;
  });
}

export function updateEmaBudgetConfig(
  configPath: string,
  patch: Partial<EmaBudgetPolicyConfig>,
): EmaBudgetPolicyConfig {
  const initialPath = path.resolve(configPath);
  const resolvedPath = fs.existsSync(initialPath) ? fs.realpathSync(initialPath) : initialPath;
  return withConfigFileLock(resolvedPath, () => {
    const rawToml = parseToml(fs.readFileSync(resolvedPath, "utf8")) as Record<string, any>;
    const existing = parseBudgetConfig(rawToml.budget);
    const next = validateBudgetPolicyConfig({ ...(existing || {}), ...patch });
    rawToml.budget = {
      mode: next.mode,
      time_zone: next.timeZone,
      essential_daily_warn_usd: next.essentialDailyWarnUsd,
      essential_monthly_warn_usd: next.essentialMonthlyWarnUsd,
      leisure_daily_cap_usd: next.leisureDailyCapUsd,
      leisure_monthly_cap_usd: next.leisureMonthlyCapUsd,
      max_watch_frames_per_day: next.maxWatchFramesPerDay,
      max_frames_per_watch: next.maxFramesPerWatch,
      max_listen_clips_per_day: next.maxListenClipsPerDay,
      max_listen_clip_seconds: next.maxListenClipSeconds,
      confirm_threshold_usd: next.confirmThresholdUsd,
      audio_provider: next.audioProvider,
      audio_model: next.audioModel,
      vision_provider: next.visionProvider,
      vision_model: next.visionModel,
      image_gen_enabled: next.imageGenEnabled,
      image_gen_daily_cap_usd: next.imageGenDailyCapUsd,
      image_gen_monthly_cap_usd: next.imageGenMonthlyCapUsd,
      max_image_gen_per_day: next.maxImageGenPerDay,
      image_gen_unit_cost_usd: next.imageGenUnitCostUsd,
      image_gen_provider: next.imageGenProvider,
      image_gen_model: next.imageGenModel,
    };
    writeTomlDocumentAtomic(resolvedPath, rawToml);
    return next;
  });
}

function parseBudgetConfig(raw: unknown): EmaBudgetPolicyConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: Partial<EmaBudgetPolicyConfig> = {};
  if (typeof r.mode === "string") out.mode = r.mode as EmaBudgetPolicyConfig["mode"];
  if (typeof r.time_zone === "string") out.timeZone = r.time_zone;
  if (typeof r.essential_daily_warn_usd === "number") out.essentialDailyWarnUsd = r.essential_daily_warn_usd;
  if (typeof r.essential_monthly_warn_usd === "number") out.essentialMonthlyWarnUsd = r.essential_monthly_warn_usd;
  if (typeof r.leisure_daily_cap_usd === "number") out.leisureDailyCapUsd = r.leisure_daily_cap_usd;
  if (typeof r.leisure_monthly_cap_usd === "number") out.leisureMonthlyCapUsd = r.leisure_monthly_cap_usd;
  if (typeof r.max_watch_frames_per_day === "number") out.maxWatchFramesPerDay = r.max_watch_frames_per_day;
  if (typeof r.max_frames_per_watch === "number") out.maxFramesPerWatch = r.max_frames_per_watch;
  if (typeof r.max_listen_clips_per_day === "number") out.maxListenClipsPerDay = r.max_listen_clips_per_day;
  if (typeof r.max_listen_clip_seconds === "number") out.maxListenClipSeconds = r.max_listen_clip_seconds;
  if (typeof r.confirm_threshold_usd === "number") out.confirmThresholdUsd = r.confirm_threshold_usd;
  if (typeof r.audio_provider === "string") out.audioProvider = r.audio_provider;
  if (typeof r.audio_model === "string") out.audioModel = r.audio_model;
  if (typeof r.vision_provider === "string") out.visionProvider = r.vision_provider;
  if (typeof r.vision_model === "string") out.visionModel = r.vision_model;
  if (typeof r.image_gen_enabled === "boolean") out.imageGenEnabled = r.image_gen_enabled;
  if (typeof r.image_gen_daily_cap_usd === "number") out.imageGenDailyCapUsd = r.image_gen_daily_cap_usd;
  if (typeof r.image_gen_monthly_cap_usd === "number") out.imageGenMonthlyCapUsd = r.image_gen_monthly_cap_usd;
  if (typeof r.max_image_gen_per_day === "number") out.maxImageGenPerDay = r.max_image_gen_per_day;
  if (typeof r.image_gen_unit_cost_usd === "number") out.imageGenUnitCostUsd = r.image_gen_unit_cost_usd;
  if (typeof r.image_gen_provider === "string") out.imageGenProvider = r.image_gen_provider;
  if (typeof r.image_gen_model === "string") out.imageGenModel = r.image_gen_model;
  return validateBudgetPolicyConfig(out);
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
    observerGroupMap: parseStringRecord(obj.observer_group_map),
    observerContextMessages:
      obj.observer_context_messages === undefined
        ? undefined
        : typeof obj.observer_context_messages === "number" &&
            Number.isInteger(obj.observer_context_messages) &&
            obj.observer_context_messages >= 0 &&
            obj.observer_context_messages <= MAX_OBSERVER_CONTEXT_MESSAGES
          ? obj.observer_context_messages
          : (() => {
              throw new Error(
                `[EMA Config Panic] Invalid world.qqbot.observer_context_messages in ${sourcePath} (expected integer 0..${MAX_OBSERVER_CONTEXT_MESSAGES})`,
              );
            })(),
  };
}

function parseSensesConfig(raw: unknown, sourcePath: string): EmaSensesConfig | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`[EMA Config Panic] Invalid [senses] section in ${sourcePath}`);
  }
  const obj = raw as Record<string, unknown>;
  let tts: EmaTtsConfig | undefined;
  if (obj.tts !== undefined) {
    if (!obj.tts || typeof obj.tts !== "object" || Array.isArray(obj.tts)) {
      throw new Error(`[EMA Config Panic] Invalid [senses.tts] section in ${sourcePath}`);
    }
    const rawTts = obj.tts as Record<string, unknown>;
    if (rawTts.base_url !== undefined) {
      throw new Error(
        `[EMA Config Panic] senses.tts.base_url is not permitted in ${sourcePath}; official MiniMax endpoints are pinned.`,
      );
    }
    if (rawTts.provider !== undefined && typeof rawTts.provider !== "string") {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.provider in ${sourcePath}`);
    }
    const provider =
      typeof rawTts.provider === "string" && rawTts.provider.trim()
        ? rawTts.provider.trim().toLowerCase()
        : "minimax";
    if (provider !== "minimax") {
      throw new Error(
        `[EMA Config Panic] Unsupported senses.tts.provider '${provider}' in ${sourcePath} (expected minimax)`,
      );
    }
    if (rawTts.speed !== undefined && typeof rawTts.speed !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.speed must be a number in ${sourcePath}`);
    }
    const speed = rawTts.speed !== undefined ? rawTts.speed : 1.02;
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.speed in ${sourcePath} (expected 0.5..2.0)`,
      );
    }
    if (rawTts.pitch !== undefined && typeof rawTts.pitch !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.pitch must be an integer in ${sourcePath}`);
    }
    const pitch = rawTts.pitch !== undefined ? rawTts.pitch : 0;
    if (!Number.isInteger(pitch) || pitch < -12 || pitch > 12) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.pitch in ${sourcePath} (expected integer -12..12)`,
      );
    }
    if (rawTts.volume !== undefined && typeof rawTts.volume !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.volume must be a number in ${sourcePath}`);
    }
    const volume = rawTts.volume !== undefined ? rawTts.volume : 1;
    if (!Number.isFinite(volume) || volume <= 0 || volume > 10) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.volume in ${sourcePath} (expected (0, 10])`,
      );
    }
    if (rawTts.max_chars !== undefined && typeof rawTts.max_chars !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.max_chars must be an integer in ${sourcePath}`);
    }
    const maxChars =
      rawTts.max_chars !== undefined ? rawTts.max_chars : DEFAULT_MINIMAX_TTS_MAX_CHARS;
    if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2000) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.tts.max_chars in ${sourcePath} (expected integer 1..2000)`,
      );
    }
    if (
      rawTts.allow_official_tags !== undefined &&
      typeof rawTts.allow_official_tags !== "boolean"
    ) {
      throw new Error(
        `[EMA Config Panic] senses.tts.allow_official_tags must be a boolean in ${sourcePath}`,
      );
    }
    const allowOfficialTags =
      rawTts.allow_official_tags !== undefined ? rawTts.allow_official_tags : true;

    if (rawTts.voice_id !== undefined && typeof rawTts.voice_id !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.voice_id must be a string in ${sourcePath}`);
    }
    const voiceId = typeof rawTts.voice_id === "string" ? rawTts.voice_id.trim() : "";
    if (voiceId.length > 128) {
      throw new Error(
        `[EMA Config Panic] senses.tts.voice_id exceeds 128 character limit in ${sourcePath}`,
      );
    }

    let timberWeights: EmaTtsTimberWeight[] | undefined;
    if (rawTts.timber_weights !== undefined) {
      if (!Array.isArray(rawTts.timber_weights) || rawTts.timber_weights.length > 4) {
        throw new Error(
          `[EMA Config Panic] Invalid senses.tts.timber_weights in ${sourcePath} (expected array of 1..4 entries)`,
        );
      }
      timberWeights = rawTts.timber_weights.map((item, idx) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          throw new Error(
            `[EMA Config Panic] Invalid senses.tts.timber_weights[${idx}] in ${sourcePath}`,
          );
        }
        const entry = item as Record<string, unknown>;
        const entryVoiceId = requireNonEmptyString(
          entry.voice_id,
          `senses.tts.timber_weights[${idx}].voice_id`,
          sourcePath,
        );
        if (entryVoiceId.length > 128) {
          throw new Error(
            `[EMA Config Panic] senses.tts.timber_weights[${idx}].voice_id exceeds 128 chars in ${sourcePath}`,
          );
        }
        if (typeof entry.weight !== "number" || !Number.isInteger(entry.weight) || entry.weight < 1 || entry.weight > 100) {
          throw new Error(
            `[EMA Config Panic] Invalid senses.tts.timber_weights[${idx}].weight in ${sourcePath} (expected integer 1..100)`,
          );
        }
        return { voiceId: entryVoiceId, weight: entry.weight };
      });
    }

    if (rawTts.api_key !== undefined && typeof rawTts.api_key !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.api_key must be a string in ${sourcePath}`);
    }
    if (rawTts.api_key_file !== undefined && typeof rawTts.api_key_file !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.api_key_file must be a string in ${sourcePath}`);
    }
    if (rawTts.model !== undefined && typeof rawTts.model !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.model must be a string in ${sourcePath}`);
    }

    tts = {
      provider: "minimax",
      apiKey:
        typeof rawTts.api_key === "string" && rawTts.api_key.trim()
          ? rawTts.api_key.trim()
          : undefined,
      apiKeyFile:
        typeof rawTts.api_key_file === "string" && rawTts.api_key_file.trim()
          ? resolveConfigRelativePath(rawTts.api_key_file, sourcePath)
          : undefined,
      model:
        typeof rawTts.model === "string" && rawTts.model.trim()
          ? rawTts.model.trim()
          : DEFAULT_MINIMAX_TTS_MODEL,
      voiceId,
      ...(timberWeights && timberWeights.length > 0 ? { timberWeights } : {}),
      speed,
      pitch,
      volume,
      allowOfficialTags,
      maxChars,
    };
  }

  let stt: EmaSttConfig | undefined;
  if (obj.stt !== undefined) {
    if (!obj.stt || typeof obj.stt !== "object" || Array.isArray(obj.stt)) {
      throw new Error(`[EMA Config Panic] Invalid [senses.stt] section in ${sourcePath}`);
    }
    const rawStt = obj.stt as Record<string, unknown>;
    const provider = requireNonEmptyString(rawStt.provider, "senses.stt.provider", sourcePath);
    if (provider !== "openai-compatible") {
      throw new Error(
        `[EMA Config Panic] Unsupported senses.stt.provider '${provider}' in ${sourcePath} (expected 'openai-compatible')`,
      );
    }
    const rawBaseUrl = requireNonEmptyString(rawStt.base_url, "senses.stt.base_url", sourcePath);
    // Validate clean HTTPS port 443 endpoint at config load time
    validateSttEndpointUrl(rawBaseUrl);
    if (rawStt.api_key !== undefined && typeof rawStt.api_key !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.api_key must be a string in ${sourcePath}`);
    }
    if (rawStt.api_key_file !== undefined && typeof rawStt.api_key_file !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.api_key_file must be a string in ${sourcePath}`);
    }
    if (rawStt.model !== undefined && typeof rawStt.model !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.model must be a string in ${sourcePath}`);
    }
    if (rawStt.language !== undefined && typeof rawStt.language !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.language must be a string in ${sourcePath}`);
    }
    if (
      rawStt.timeout_ms !== undefined &&
      (typeof rawStt.timeout_ms !== "number" ||
        !Number.isInteger(rawStt.timeout_ms) ||
        rawStt.timeout_ms < 2000 ||
        rawStt.timeout_ms > 60_000)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.stt.timeout_ms in ${sourcePath} (expected integer 2000..60000)`,
      );
    }
    if (
      rawStt.max_duration_sec !== undefined &&
      (typeof rawStt.max_duration_sec !== "number" ||
        !Number.isInteger(rawStt.max_duration_sec) ||
        rawStt.max_duration_sec < 5 ||
        rawStt.max_duration_sec > 120)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid senses.stt.max_duration_sec in ${sourcePath} (expected integer 5..120)`,
      );
    }
    stt = {
      provider: "openai-compatible",
      apiKey:
        typeof rawStt.api_key === "string" && rawStt.api_key.trim()
          ? rawStt.api_key.trim()
          : undefined,
      apiKeyFile:
        typeof rawStt.api_key_file === "string" && rawStt.api_key_file.trim()
          ? resolveConfigRelativePath(rawStt.api_key_file, sourcePath)
          : undefined,
      baseUrl: rawBaseUrl.trim(),
      model:
        typeof rawStt.model === "string" && rawStt.model.trim()
          ? rawStt.model.trim()
          : DEFAULT_STT_MODEL,
      ...(typeof rawStt.language === "string" && rawStt.language.trim()
        ? { language: rawStt.language.trim() }
        : {}),
      ...(typeof rawStt.timeout_ms === "number" ? { timeoutMs: rawStt.timeout_ms } : {}),
      ...(typeof rawStt.max_duration_sec === "number"
        ? { maxDurationSec: rawStt.max_duration_sec }
        : {}),
    };
  }

  return tts || stt ? { ...(tts ? { tts } : {}), ...(stt ? { stt } : {}) } : undefined;
}

function parseActivitiesConfig(
  raw: unknown,
  sourcePath: string,
): EmaActivitiesConfig | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`[EMA Config Panic] Invalid [activities] section in ${sourcePath}`);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.personas === undefined) return undefined;
  if (!obj.personas || typeof obj.personas !== "object" || Array.isArray(obj.personas)) {
    throw new Error(`[EMA Config Panic] Invalid [activities.personas] section in ${sourcePath}`);
  }
  const personas: Record<string, EmaPersonaActivityConfig> = Object.create(null);
  for (const [personaId, entryRaw] of Object.entries(obj.personas as Record<string, unknown>)) {
    if (!entryRaw || typeof entryRaw !== "object" || Array.isArray(entryRaw)) {
      throw new Error(
        `[EMA Config Panic] Invalid [activities.personas.${personaId}] in ${sourcePath}`,
      );
    }
    const entry = entryRaw as Record<string, unknown>;
    const world = requireNonEmptyString(
      entry.world,
      `activities.personas.${personaId}.world`,
      sourcePath,
    );
    const channelId = requireNonEmptyString(
      entry.channel_id,
      `activities.personas.${personaId}.channel_id`,
      sourcePath,
    );
    if (
      world === "qqbot" &&
      !channelId.startsWith("qqbot:c2c:") &&
      !channelId.startsWith("qqbot:group:")
    ) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.channel_id for world='qqbot' must start with 'qqbot:c2c:' or 'qqbot:group:' (got '${channelId}') in ${sourcePath}`,
      );
    }
    if (entry.scope !== undefined && typeof entry.scope !== "string") {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.scope must be a string in ${sourcePath}`,
      );
    }
    const scope =
      typeof entry.scope === "string" && entry.scope.trim() ? entry.scope.trim() : channelId;
    if (entry.label !== undefined && typeof entry.label !== "string") {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.label must be a string in ${sourcePath}`,
      );
    }
    if (
      entry.min_wake_minutes !== undefined &&
      (typeof entry.min_wake_minutes !== "number" ||
        !Number.isInteger(entry.min_wake_minutes) ||
        entry.min_wake_minutes < 15 ||
        entry.min_wake_minutes > 1440)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid activities.personas.${personaId}.min_wake_minutes in ${sourcePath} (expected integer 15..1440)`,
      );
    }
    if (
      entry.max_wake_minutes !== undefined &&
      (typeof entry.max_wake_minutes !== "number" ||
        !Number.isInteger(entry.max_wake_minutes) ||
        entry.max_wake_minutes < 15 ||
        entry.max_wake_minutes > 1440)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid activities.personas.${personaId}.max_wake_minutes in ${sourcePath} (expected integer 15..1440)`,
      );
    }
    if (
      typeof entry.min_wake_minutes === "number" &&
      typeof entry.max_wake_minutes === "number" &&
      entry.max_wake_minutes < entry.min_wake_minutes
    ) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.max_wake_minutes must be >= min_wake_minutes in ${sourcePath}`,
      );
    }
    if (
      entry.heartbeat_interval_minutes !== undefined &&
      (typeof entry.heartbeat_interval_minutes !== "number" ||
        !Number.isInteger(entry.heartbeat_interval_minutes) ||
        entry.heartbeat_interval_minutes < 1 ||
        entry.heartbeat_interval_minutes > 1440)
    ) {
      throw new Error(
        `[EMA Config Panic] Invalid activities.personas.${personaId}.heartbeat_interval_minutes in ${sourcePath} (expected integer 1..1440)`,
      );
    }
    if (
      entry.allow_route_drift !== undefined &&
      typeof entry.allow_route_drift !== "boolean"
    ) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.allow_route_drift must be a boolean in ${sourcePath}`,
      );
    }
    if (entry.allow_route_drift === true) {
      throw new Error(
        `[EMA Config Panic] activities.personas.${personaId}.allow_route_drift=true conflicts with pinned route (world/channel_id/scope) in ${sourcePath}`,
      );
    }

    let quietPolicy: Partial<QuietPolicyConfig> | undefined;
    if (entry.quiet_policy !== undefined) {
      if (
        !entry.quiet_policy ||
        typeof entry.quiet_policy !== "object" ||
        Array.isArray(entry.quiet_policy)
      ) {
        throw new Error(
          `[EMA Config Panic] Invalid activities.personas.${personaId}.quiet_policy in ${sourcePath}`,
        );
      }
      const qp = entry.quiet_policy as Record<string, unknown>;
      const parsedQp: Partial<QuietPolicyConfig> = {};
      if (qp.time_zone !== undefined) {
        parsedQp.timeZone = requireNonEmptyString(
          qp.time_zone,
          `activities.personas.${personaId}.quiet_policy.time_zone`,
          sourcePath,
        );
      }
      if (qp.quiet_hours_start_minute !== undefined) {
        if (typeof qp.quiet_hours_start_minute !== "number" || !Number.isInteger(qp.quiet_hours_start_minute)) {
          throw new Error(
            `[EMA Config Panic] Invalid quiet_hours_start_minute in ${sourcePath}`,
          );
        }
        parsedQp.quietHoursStartMinute = qp.quiet_hours_start_minute;
      }
      if (qp.quiet_hours_end_minute !== undefined) {
        if (typeof qp.quiet_hours_end_minute !== "number" || !Number.isInteger(qp.quiet_hours_end_minute)) {
          throw new Error(
            `[EMA Config Panic] Invalid quiet_hours_end_minute in ${sourcePath}`,
          );
        }
        parsedQp.quietHoursEndMinute = qp.quiet_hours_end_minute;
      }
      if (qp.daily_proactive_cap !== undefined) {
        if (typeof qp.daily_proactive_cap !== "number" || !Number.isInteger(qp.daily_proactive_cap)) {
          throw new Error(`[EMA Config Panic] Invalid daily_proactive_cap in ${sourcePath}`);
        }
        parsedQp.dailyProactiveCap = qp.daily_proactive_cap;
      }
      if (qp.min_cooldown_minutes !== undefined) {
        if (typeof qp.min_cooldown_minutes !== "number" || !Number.isInteger(qp.min_cooldown_minutes)) {
          throw new Error(`[EMA Config Panic] Invalid min_cooldown_minutes in ${sourcePath}`);
        }
        parsedQp.minCooldownMinutes = qp.min_cooldown_minutes;
      }
      if (qp.max_consecutive_unanswered !== undefined) {
        if (typeof qp.max_consecutive_unanswered !== "number" || !Number.isInteger(qp.max_consecutive_unanswered)) {
          throw new Error(`[EMA Config Panic] Invalid max_consecutive_unanswered in ${sourcePath}`);
        }
        parsedQp.maxConsecutiveUnanswered = qp.max_consecutive_unanswered;
      }
      if (qp.recent_user_grace_minutes !== undefined) {
        if (typeof qp.recent_user_grace_minutes !== "number" || !Number.isInteger(qp.recent_user_grace_minutes)) {
          throw new Error(`[EMA Config Panic] Invalid recent_user_grace_minutes in ${sourcePath}`);
        }
        parsedQp.recentUserGraceMinutes = qp.recent_user_grace_minutes;
      }
      quietPolicy = parsedQp;
    }

    let interests: EmaPersonaInterestConfig | undefined;
    if (entry.interests !== undefined) {
      if (!entry.interests || typeof entry.interests !== "object" || Array.isArray(entry.interests)) {
        throw new Error(
          `[EMA Config Panic] Invalid activities.personas.${personaId}.interests in ${sourcePath}`,
        );
      }
      const rawInt = entry.interests as Record<string, unknown>;
      const topics =
        rawInt.topics !== undefined
          ? requireStringArray(
              rawInt.topics,
              `activities.personas.${personaId}.interests.topics`,
              sourcePath,
            ).filter(Boolean)
          : [];
      const bilibiliKeywords =
        rawInt.bilibili_keywords !== undefined
          ? requireStringArray(
              rawInt.bilibili_keywords,
              `activities.personas.${personaId}.interests.bilibili_keywords`,
              sourcePath,
            ).filter(Boolean)
          : undefined;
      if (rawInt.bilibili_enabled !== undefined && typeof rawInt.bilibili_enabled !== "boolean") {
        throw new Error(
          `[EMA Config Panic] activities.personas.${personaId}.interests.bilibili_enabled must be boolean in ${sourcePath}`,
        );
      }
      if (rawInt.hn_enabled !== undefined && typeof rawInt.hn_enabled !== "boolean") {
        throw new Error(
          `[EMA Config Panic] activities.personas.${personaId}.interests.hn_enabled must be boolean in ${sourcePath}`,
        );
      }
      if (
        rawInt.max_items_per_browse !== undefined &&
        (typeof rawInt.max_items_per_browse !== "number" ||
          !Number.isInteger(rawInt.max_items_per_browse) ||
          rawInt.max_items_per_browse < 1 ||
          rawInt.max_items_per_browse > 10)
      ) {
        throw new Error(
          `[EMA Config Panic] Invalid max_items_per_browse in ${sourcePath} (expected integer 1..10)`,
        );
      }
      let rssFeeds: string[] | undefined;
      if (rawInt.rss_feeds !== undefined) {
        const rawFeeds = requireStringArray(
          rawInt.rss_feeds,
          `activities.personas.${personaId}.interests.rss_feeds`,
          sourcePath,
        ).filter(Boolean);
        rssFeeds = rawFeeds.map((u) => validatePublicHttpsFeedUrl(u));
      }
      interests = {
        topics,
        ...(rawInt.bilibili_enabled !== undefined ? { bilibiliEnabled: rawInt.bilibili_enabled } : {}),
        ...(bilibiliKeywords ? { bilibiliKeywords } : {}),
        ...(rawInt.hn_enabled !== undefined ? { hnEnabled: rawInt.hn_enabled } : {}),
        ...(rssFeeds ? { rssFeeds } : {}),
        ...(typeof rawInt.max_items_per_browse === "number"
          ? { maxItemsPerBrowse: rawInt.max_items_per_browse }
          : {}),
      };
    }

    personas[personaId] = {
      world,
      channelId,
      scope,
      ...(typeof entry.label === "string" && entry.label.trim() ? { label: entry.label.trim() } : {}),
      ...(typeof entry.min_wake_minutes === "number"
        ? { minWakeMinutes: entry.min_wake_minutes }
        : {}),
      ...(typeof entry.max_wake_minutes === "number"
        ? { maxWakeMinutes: entry.max_wake_minutes }
        : {}),
      ...(typeof entry.heartbeat_interval_minutes === "number"
        ? { heartbeatIntervalMinutes: entry.heartbeat_interval_minutes }
        : {}),
      allowRouteDrift: false,
      ...(quietPolicy ? { quietPolicy } : {}),
      ...(interests ? { interests } : {}),
    };
  }
  return Object.keys(personas).length > 0 ? { personas } : undefined;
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
    const port = options.worldPort ?? 17481;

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

  const senses = parseSensesConfig(parsed.senses, resolvedPath);
  const activities = parseActivitiesConfig(parsed.activities, resolvedPath);
  const budget = parseBudgetConfig(parsed.budget);
  const bindings = parseStringRecord(world.bindings);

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
      ...(bindings ? { bindings } : {}),
    },
    ...(senses ? { senses } : {}),
    ...(activities ? { activities } : {}),
    ...(budget ? { budget } : {}),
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
