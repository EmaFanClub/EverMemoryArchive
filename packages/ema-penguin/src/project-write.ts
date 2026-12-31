import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
} from "@prism-shadow/ema-budget/pricing-policy.js";
import { encodeBudgetConfig, parseBudgetConfig } from "@prism-shadow/ema-budget/config.js";

type Table = Record<string, unknown>;
type UpdateSection = (prev: Table) => Table;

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
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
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
    fs.writeFileSync(lockFd, `${process.pid}\n${Date.now()}\n`, "utf8");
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

function writeTomlDocumentAtomic(resolvedPath: string, rawToml: Table): void {
  const serialized = stringifyToml(rawToml);
  const dir = path.dirname(resolvedPath);
  const tmpPath = path.join(
    dir,
    `.config.toml.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  // Opaque World tables may contain credentials unknown to the host.
  // Every replacement is private, even if a different section was edited.
  const targetMode = 0o600;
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

// Read the latest bytes only after taking the lock. Failed callbacks never replace the file.
function updateProject<T>(configPath: string, update: (doc: Table) => T): T {
  const initialPath = path.resolve(configPath);
  const resolvedPath = fs.existsSync(initialPath) ? fs.realpathSync(initialPath) : initialPath;
  return withConfigFileLock(resolvedPath, () => {
    const doc = parseToml(fs.readFileSync(resolvedPath, "utf8"));
    const result = update(doc);
    writeTomlDocumentAtomic(resolvedPath, doc);
    return result;
  });
}

function table(parent: Table, key: string): Table {
  const value = parent[key];
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Table;
  return (parent[key] = {});
}

function replaceSection(parent: Table, key: string, update: UpdateSection): Table {
  const result = update({ ...table(parent, key) });
  parent[key] = result;
  return result;
}

// Keep the historical chmod option for callers. It may never relax private mode.
export function updateEmaWorldConfig(
  configPath: string,
  updater: (world: Table) => void,
  _options: { chmod0600?: boolean } = {},
): Table {
  return updateProject(configPath, doc => {
    const world = table(doc, "world");
    updater(world);
    return world;
  });
}

export function updateEmaWorldSection(
  configPath: string,
  worldKey: string,
  updater: UpdateSection,
  _options: { chmod0600?: boolean } = {},
): Table {
  return updateProject(configPath, doc => replaceSection(table(doc, "world"), worldKey, updater));
}

export function updateEmaSensesSection(
  configPath: string,
  senseKey: string,
  updater: UpdateSection,
  _options: { chmod0600?: boolean } = {},
): Table {
  return updateProject(configPath, doc => replaceSection(table(doc, "senses"), senseKey, updater));
}

export function updateEmaActivitiesPersonaSection(
  configPath: string,
  personaId: string,
  updater: UpdateSection,
): Table {
  return updateProject(configPath, doc => {
    const personas = table(table(doc, "activities"), "personas");
    return replaceSection(personas, personaId, updater);
  });
}

export function updateEmaBudgetConfig(
  configPath: string,
  patch: Partial<EmaBudgetPolicyConfig>,
): EmaBudgetPolicyConfig {
  return updateProject(configPath, doc => {
    const existing = parseBudgetConfig(doc.budget);
    const next = validateBudgetPolicyConfig({ ...existing, ...patch });
    doc.budget = encodeBudgetConfig(next);
    return next;
  });
}
