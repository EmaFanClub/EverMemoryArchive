import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
} from "@prism-shadow/ema-budget/pricing-policy.js";
import { encodeBudgetConfig, parseBudgetConfig } from "@prism-shadow/ema-budget/config.js";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import type { EmaWorldConfigField, EmaWorldContribution } from "@prism-shadow/ema-world/world-ipc.js";
import { publicWorldFields, setWorldInstalled, worldBindingCandidates, worldFields, worldSection } from "@prism-shadow/ema-world/settings.js";
import { SAFE_SEGMENT_RE, toErrorMessage, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import { getAgentStateDir } from "./paths.js";
import { channelSettings, loadEmaGlobalConfig, type EmaGlobalConfig, type WorldSettings } from "./project.js";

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

type BindingClient = Pick<WorldClient<{ settings?: WorldSettings }>, "local" | "mounted" | "inspect" | "bind" | "router">;

function agentWorldSettings(cfg: EmaGlobalConfig, persona: string | null): Record<string, Table> {
  if (!persona || !SAFE_SEGMENT_RE.test(persona)) return {};
  const file = path.join(getAgentStateDir(persona, cfg), "config.toml");
  if (!fs.existsSync(file)) return {};
  try { return (parseToml(fs.readFileSync(file, "utf8")).world ?? {}) as Record<string, Table>; }
  catch (err) { warnNonFatal("world:settings", err); return {}; }
}

export function worldConnector(id: string, client?: BindingClient, declared?: EmaWorldConfigField[]) {
  const owner: WorldSettings | undefined = id === channelSettings.worldId ? channelSettings : client?.local?.(id)?.settings;
  const fields = worldFields(owner === channelSettings ? channelSettings.configFields : declared);
  return { id, owner, fields, client };
}

export async function worldConfiguration(cfg: EmaGlobalConfig, persona: string | null,
  plugins: readonly EmaWorldContribution[], client?: BindingClient) {
  const agent = agentWorldSettings(cfg, persona);
  const mounted = client?.mounted;
  const bindings = { ...cfg.world.bindings };
  const connectors: Record<string, Table> = {};
  const live: Record<string, unknown> = {};
  await Promise.all([channelSettings, ...plugins].map(async ({ worldId: id, configFields }) => {
    const { owner, fields } = worldConnector(id, client, configFields);
    if (!fields.size) return;
    const values = owner?.read(cfg, agent[id] ?? {}) ?? worldSection(cfg, id);
    const view = publicWorldFields(fields, values);
    if (owner?.binding) {
      const bound = worldBindingCandidates(cfg, id, undefined, owner)[0];
      if (bound) bindings[id] = bound;
      view.defaultPersona = bound ?? "";
    }
    connectors[id] = view;
    live[id] = client && mounted?.has(id) ? await client.router.read(`/world/${id}/status`).catch(() => null) : null;
  }));
  return { connectors, bindings, live, activeWorlds: mounted ? [...mounted.keys()] : [] };
}

export async function installWorld(cfg: EmaGlobalConfig, id: string, enable: boolean, client?: BindingClient) {
  const owner = !enable ? client?.local?.(id)?.settings : undefined;
  const { installed } = updateEmaWorldConfig(cfg.configPath, world => {
    setWorldInstalled(world, id, enable);
    if (!enable) setWorldBinding(world, id, null, owner);
  });
  if (owner?.disconnect && client?.mounted.has(id)) await owner.disconnect(client.router);
  return installed;
}

export async function configureWorld(cfg: EmaGlobalConfig, { id, owner, client }: ReturnType<typeof worldConnector>,
  input: Table | undefined, test: boolean | undefined, target: () => string | null
): Promise<{ saved: boolean; result?: Table; failure?: string }> {
  const router = client?.mounted.has(id) ? client.router : undefined;
  let committed: Table | undefined;
  function commit(patch: (section: Table) => void, personal?: Table) {
    const persona = personal && target();
    if (personal && (!persona || !SAFE_SEGMENT_RE.test(persona))) throw Error("Persona not found.");
    const saved = updateEmaWorldConfig(cfg.configPath, doc => {
      patch(table(doc, id));
      setWorldInstalled(doc, id, true);
    });
    if (personal && persona) {
      const dir = getAgentStateDir(persona, cfg);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "config.toml");
      if (fs.existsSync(file)) updateEmaWorldConfig(file, doc => { doc[id] = personal; });
      else fs.writeFileSync(file, stringifyToml({ world: { [id]: personal } }), { flag: "wx", mode: 0o600 });
    }
    committed = saved;
  }
  const reply = input && (owner ? await owner.save(cfg, input, commit, test !== false, router)
    : commit(section => Object.assign(section, input)));
  const saved = !!committed, installed = committed?.installed ?? cfg.world.installed ?? [];
  if (input && !saved && (!reply || reply.success !== false)) return { saved };
  if (reply) return { saved, result: { ...reply, installed } };
  let connected = false, failure: string | undefined;
  if (test && router) {
    try { await router.read(`/world/${id}`, { method: "GET" }); connected = true; }
    catch (err) { failure = toErrorMessage(err); }
  }
  return { saved, failure, result: { installed, saved, success: !test || connected, restartRequired: saved, ...(test && { connected }) } };
}

// Inventory can share a snapshot. After a write, reread the file after IPC.
export async function inspectWorld(config: EmaGlobalConfig | string, client: BindingClient | undefined, id: string) {
  const mount = client?.mounted.get(id);
  let facts;
  if (client && mount) {
    try { facts = await client.inspect(id); }
    catch { facts = null; }
  }
  const cfg = typeof config === "string" ? loadEmaGlobalConfig(config) : config;
  const stored = worldBindingCandidates(cfg, id, undefined, client?.local?.(id)?.settings);
  const saved = stored[0] ?? null;
  const world = client?.mounted.get(id) === mount ? mount : undefined;
  return { id, world, facts, saved, consistent: stored.every(x => x === saved) };
}

function setWorldBinding(world: Table, id: string, target: string | null, owner?: WorldSettings) {
  const bindings = table(world, "bindings");
  if (target) bindings[id] = target;
  else delete bindings[id];
  owner?.setBinding?.(world, target);
}

export async function bindWorld(configPath: string, client: BindingClient | undefined, id: string, target: string | null) {
  updateEmaWorldConfig(configPath, world => setWorldBinding(world, id, target, client?.local?.(id)?.settings));
  if (client?.mounted.get(id)?.binding) {
    try { await client.bind(id, target); }
    catch { /* The write committed. Inspect the World rather than retrying the setter. */ }
  }
  const after = await inspectWorld(configPath, client, id);
  const saved = after.consistent && after.saved === target;
  const applied = saved && !!after.world && after.facts?.configured === true &&
    after.facts.connection === "ready" && after.facts.defaultBinding?.personaId === target;
  return { after, saved, applied };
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
