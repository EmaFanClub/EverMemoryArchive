/**
 * @prism-shadow/ema - Cross-Process Locked Atomic TOML Config Writers
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
} from "./budget/index.js";
import { parseBudgetConfig } from "./config-parsers.js";
import type { EmaWorldQQBotConfig } from "./config-types.js";
import { readRegularFileBounded } from "./safe-file-read.js";

const MAX_APP_SECRET_FILE_BYTES = 4096;

export function resolveQQBotAppSecret(
  cfg: Pick<EmaWorldQQBotConfig, "appSecret" | "appSecretFile">,
): string {
  if (cfg.appSecretFile) {
    const resolved = path.resolve(cfg.appSecretFile);
    if (!fs.existsSync(resolved)) {
      throw new Error(`[EMA Config Panic] qqbot.app_secret_file not found: ${resolved}`);
    }
    return readRegularFileBounded(resolved, MAX_APP_SECRET_FILE_BYTES, "qqbot.app_secret_file")
      .toString("utf8")
      .trim();
  }
  return (cfg.appSecret || "").trim();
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
    };
    writeTomlDocumentAtomic(resolvedPath, rawToml);
    return next;
  });
}
