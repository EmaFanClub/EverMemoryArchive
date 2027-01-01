import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import { worldBindingCandidates } from "@prism-shadow/ema-world/settings.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "./project.js";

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

type BindingClient = Pick<WorldClient, "mounted" | "inspect" | "bind">;

// Inventory can share a snapshot. After a write, reread the file after IPC.
export async function inspectWorld(config: EmaGlobalConfig | string, client: BindingClient | undefined, id: string) {
  const mount = client?.mounted.get(id);
  let facts;
  if (client && mount) {
    try { facts = await client.inspect(id); }
    catch { facts = null; }
  }
  const cfg = typeof config === "string" ? loadEmaGlobalConfig(config) : config;
  const saved = worldBindingCandidates(cfg, id)[0] ?? null;
  const world = client?.mounted.get(id) === mount ? mount : undefined;
  return { id, world, facts, saved };
}

export async function bindWorld(configPath: string, client: BindingClient | undefined, id: string, target: string | null) {
  updateProject(configPath, doc => {
    const bindings = table(table(doc, "world"), "bindings");
    if (target) bindings[id] = target;
    else delete bindings[id];
  });
  if (client?.mounted.get(id)?.binding) {
    try { await client.bind(id, target); }
    catch { /* The write committed. Inspect the World rather than retrying the setter. */ }
  }
  const after = await inspectWorld(configPath, client, id);
  const saved = after.saved === target;
  const applied = saved && !!after.world && after.facts?.configured === true &&
    after.facts.connection === "ready" && after.facts.defaultBinding?.personaId === target;
  return { after, saved, applied };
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
