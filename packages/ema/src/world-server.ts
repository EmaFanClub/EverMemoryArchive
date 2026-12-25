/**
 * WorldHub mounts World routes in the plugin. The CLI discovers a running
 * host or connects to an explicitly configured endpoint; it never serves.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  EMA_APP_ID,
  PENGUIN_SYSTEM_AGENT_ID,
  loadEmaAgentConfig,
  loadEmaGlobalConfig,
  resolveEmaPluginDataDir,
} from "./config.js";
import { SimpleEmaRouter } from "./router.js";
import { WorldActionRegistry } from "./world-actions.js";
import { WorldAccess, type AccessOperation } from "./world-access.js";
import { PenguinChannelWorld } from "./worlds/penguin-channel-world.js";
import type { Disposable, EmaWorld, EmaWorldRegistry } from "./interfaces.js";

export const USE_EMA_WORLD_ROUTE_PREFIX = "/api/plugins/@penguinharness/use-ema";

export function getDefaultWorldDataDir(configPath?: string): string {
  return loadEmaGlobalConfig(configPath).world.dataDir;
}

export function getDefaultWebWorldDbPath(configPath?: string): string {
  return loadEmaGlobalConfig(configPath).world.web.dbPath;
}

export function getDefaultBilibiliWorldDbPath(configPath?: string): string {
  return loadEmaGlobalConfig(configPath).world.bilibili.dbPath;
}

export function getDefaultChannelWorldDbPath(configPath?: string): string {
  return loadEmaGlobalConfig(configPath).world.channel.dbPath;
}

export function getDefaultWorldServerUrl(configPath?: string): string {
  return loadEmaGlobalConfig(configPath).world.url;
}

export interface SharedWorldHubOptions {
  configPath?: string;
  /** Optional horizontally contributed worlds (from `UseEmaPlugin.worlds`) mounted into this hub. */
  extraWorlds?: ReadonlyArray<{
    worldId: string;
    world: EmaWorld;
    operations?: readonly AccessOperation[];
    /** Supplied by trusted host registration, not contribution JSON. */
    installation?: string;
  }>;
  accessOwner?: { owner: string; project: string };
}

export interface SharedWorldHub {
  /** Host-only policy surface. Never mount on the World router. */
  access: WorldAccess;
  /** Host only. Never expose a provider, registry or executable turn to a client. */
  actionWorlds: ReadonlyMap<string,WorldActionRegistry>;
  configPath: string;
  worldDataDir: string;
  webDbPath: string;
  bilibiliDbPath: string;
  channelDbPath: string;
  router: SimpleEmaRouter;
  registry: EmaWorldRegistry;
  channelWorld: PenguinChannelWorld;
  bilibiliWorld?: EmaWorld;
  webWorld?: EmaWorld;
  listFormattedRoutes(): Array<{ worldName: string; prefix: string; description?: string }>;
  dispose(): void;
}

export interface DiscoveredWorldHub {
  url: string;
  token?: string;
  mode: "plugin-host" | "explicit" | "standalone";
  /** Effective `config.toml` path aligned with discovery / fallback target. */
  configPath?: string;
}

export interface DiscoverHostedWorldHubOptions {
  configPath?: string;
  dataRoot?: string;
  penguinApiUrl?: string;
  penguinApiToken?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface ResolveWorldHubConnectionOptions extends DiscoverHostedWorldHubOptions {
  explicitUrl?: string;
  agentId?: string;
}

const GLOBAL_HUBS_KEY = "__EMA_SHARED_WORLD_HUBS_V2__";

function getGlobalHubMap(): Map<string, SharedWorldHub> {
  const g = globalThis as Record<string, unknown>;
  let map = g[GLOBAL_HUBS_KEY] as Map<string, SharedWorldHub> | undefined;
  if (!map) {
    map = new Map<string, SharedWorldHub>();
    g[GLOBAL_HUBS_KEY] = map;
  }
  return map;
}

export function createWorldHubInstance(options: SharedWorldHubOptions = {}): SharedWorldHub {
  const cfg = loadEmaGlobalConfig(options.configPath);
  const { world } = cfg;

  fs.mkdirSync(world.dataDir, { recursive: true });

  const RESERVED_WORLD_IDS = new Set(["channel", "routes"]);
  const seenExtraIds = new Set<string>();
  for (const extra of options.extraWorlds ?? []) {
    if (RESERVED_WORLD_IDS.has(extra.worldId)) {
      throw new Error(
        `[EMA World Panic] Contributed worldId '${extra.worldId}' collides with a reserved built-in world ID.`,
      );
    }
    if (seenExtraIds.has(extra.worldId)) {
      throw new Error(`[EMA World Panic] Duplicate contributed worldId '${extra.worldId}'.`);
    }
    seenExtraIds.add(extra.worldId);
  }

  const router = new SimpleEmaRouter();
  const worldsMap = new Map<string, unknown>();
  const registry: EmaWorldRegistry = {
    register: (name, w) => {
      const existing = worldsMap.get(name);
      if (existing !== undefined) {
        if (existing === w) {
          // Idempotent self-registration by an already-registered world instance.
          return { dispose: () => {} };
        }
        throw new Error(`[EMA World Panic] World '${name}' is already registered.`);
      }
      worldsMap.set(name, w);
      return {
        dispose: () => {
          if (worldsMap.get(name) === w) {
            worldsMap.delete(name);
          }
        },
      };
    },
    get: (name) => worldsMap.get(name) as any,
    list: () => [...worldsMap.entries()].map(([name, w]) => ({ name, world: w as any })),
  };

  const ctx = {
    router,
    inputBatcher: { push: () => {}, onBatch: () => ({ dispose: () => {} }) },
    registry,
  };

  const realPenguinChannels = world.channel.channels.filter(
    (c) => typeof c === "string" && c.trim() && c.trim() !== "default_channel",
  );
  const channelWorld = new PenguinChannelWorld({
    channels: realPenguinChannels,
    passive: realPenguinChannels.length === 0 || !process.env.PENGUIN_ORG_ID,
    stateFile: world.channel.dbPath,
  });

  const extraWorldsList = options.extraWorlds ?? [];
  const contributedBilibili = extraWorldsList.find((e) => e.worldId === "bilibili")?.world;
  const contributedWeb = extraWorldsList.find((e) => e.worldId === "web")?.world;

  const disposeHandlesReverse = (list: Disposable[]) => {
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        list[i].dispose();
      } catch {
        // Continue unwinding remaining handles so one failure never strands others.
      }
    }
  };

  const access = new WorldAccess({
    partition: options.accessOwner && {
      ...options.accessOwner,
      file: path.join(world.dataDir, "access", "grants.sqlite"),
    },
  });
  const actionWorlds=new Map<string,WorldActionRegistry>();
  const handles: Disposable[] = [access];
  const startedExtras = new Set<EmaWorld>();
  try {
    // Resolve both identities before startup; the registration order cannot
    // affect discovery. The shared registry never holds the decision service.
    const mounted = extraWorldsList.map((extra) => {
      const { worldId, world: instance } = extra;
      handles.push(registry.register(worldId, instance));
      const endpoint = access.mount(worldId, {
        installation: extra.installation,
        declarations: extra.operations,
        alive: () => registry.get(worldId) === instance,
      });
      handles.push(endpoint);
      const actions = new WorldActionRegistry(worldId, endpoint.port);
      handles.push(actions);
      actionWorlds.set(worldId,actions);
      return { instance, access: endpoint.port, actions };
    });
    const channel = access.mount("channel", { installation: "ema/builtin/channel@1" });
    const channelActions = new WorldActionRegistry("channel", channel.port);
    actionWorlds.set("channel",channelActions);
    handles.push(channel, channelActions, channelWorld.start({ ...ctx, access: channel.port, actions: channelActions }));
    for (const row of mounted) {
      handles.push(row.instance.start({ ...ctx, access: row.access, actions: row.actions }));
      startedExtras.add(row.instance);
    }
  } catch (err) {
    disposeHandlesReverse(handles);
    for (let i = extraWorldsList.length - 1; i >= 0; i--) {
      const w = extraWorldsList[i].world;
      if (startedExtras.has(w)) continue;
      try {
        (w as EmaWorld & { dispose?: () => void }).dispose?.();
      } catch {
        // Ignore cleanup failure for unstarted world
      }
    }
    throw err;
  }

  const listFormattedRoutes = () => {
    return router
      .listRoutes()
      .filter((r) => r.prefix !== "/world/routes")
      .map((r) => {
        let worldName = r.worldName;
        if (!worldName) {
          if (r.prefix.startsWith("/world/channel")) worldName = "PenguinChannelWorld";
          else if (r.prefix.startsWith("/world/bilibili")) worldName = "BilibiliWorld";
          else if (r.prefix.startsWith("/world/web")) worldName = "WebWorld";
          else {
            const seg = r.prefix.replace(/^\/world\//, "").split("/")[0] || "world";
            worldName = `${seg}World`;
          }
        }
        return {
          worldName,
          prefix: r.prefix,
          description: r.description,
        };
      });
  };

  handles.push(
    router.serve(
      "/world/routes",
      () => ({
        worldDataDir: world.dataDir,
        routes: listFormattedRoutes(),
      }),
      "Lists all active worlds and their mounted route prefixes",
    ),
  );

  const hub: SharedWorldHub = {
    actionWorlds,
    access,
    configPath: cfg.configPath,
    worldDataDir: world.dataDir,
    webDbPath: world.web.dbPath,
    bilibiliDbPath: world.bilibili.dbPath,
    channelDbPath: world.channel.dbPath,
    router,
    registry,
    channelWorld,
    bilibiliWorld: contributedBilibili,
    webWorld: contributedWeb,
    listFormattedRoutes,
    dispose() {
      const key = path.resolve(cfg.configPath);
      const hubs = getGlobalHubMap();
      if (hubs.get(key) === hub) {
        hubs.delete(key);
      }
      disposeHandlesReverse(handles.splice(0));
    },
  };

  return hub;
}

function assertAccessOwner(hub: SharedWorldHub, options: SharedWorldHubOptions) {
  if (!hub.access.matchesPartition(options.accessOwner))
    throw Error("Cannot share a WorldHub between access partitions");
  return hub;
}
/**
 * Returns (and lazily initializes) the process-wide in-process `SharedWorldHub`
 * singleton WITHOUT binding a separate TCP port.
 *
 * Only for library callers without an injected instance. UseEmaPlugin owns its own hub.
 */
export function getOrCreateSharedWorldHub(options: SharedWorldHubOptions = {}): SharedWorldHub {
  const cfg = loadEmaGlobalConfig(options.configPath);
  const key = path.resolve(cfg.configPath);
  const hubs = getGlobalHubMap();
  const existing = hubs.get(key);
  if (existing) {
    if (options.extraWorlds && options.extraWorlds.length > 0) {
      const missing = options.extraWorlds.filter(
        (e) => existing.registry.get(e.worldId) !== e.world,
      );
      if (missing.length > 0) {
        throw new Error(
          `[EMA World Panic] SharedWorldHub for '${cfg.configPath}' already exists; cannot silently ignore extraWorlds (${missing.map((m) => m.worldId).join(", ")}). Dispose the existing hub first or pass extraWorlds on initial creation.`,
        );
      }
    }
    return assertAccessOwner(existing, options);
  }
  const hub = createWorldHubInstance({
    configPath: cfg.configPath,
    accessOwner: options.accessOwner,
    ...(options.extraWorlds ? { extraWorlds: options.extraWorlds } : {}),
  });
  hubs.set(key, hub);
  return hub;
}

export function resolveEffectiveWorldConfigPath(
  options: {
    configPath?: string;
    dataRoot?: string;
    projectId?: string;
  } = {},
): string | undefined {
  if (options.configPath) {
    return path.resolve(options.configPath);
  }
  const explicitRoot = options.dataRoot || process.env.PENGUIN_HOME;
  if (explicitRoot) {
    return path.join(resolveEmaPluginDataDir(explicitRoot, options.projectId), "config.toml");
  }
  return undefined;
}

function normalizeLoopbackHost(rawHost: string | undefined): string {
  const host = (rawHost || "").trim().toLowerCase();
  // Penguin Server binds its API on `localhost` and rejects `127.0.0.1` as the preview host (HTTP 401).
  // When server.lock omits `host`, default to `localhost`.
  if (!host) return "localhost";
  if (host === "localhost" || host === "127.0.0.1") return host;
  if (host === "::1" || host === "[::1]") return "[::1]";
  return "127.0.0.1";
}

function inferPenguinDataRootFromConfigPath(configPath: string): string | null {
  const resolved = path.resolve(configPath);
  if (path.basename(resolved) !== "config.toml") {
    return null;
  }
  // Canonical Penguin PRFC-0032/0034/0036 system-app path:
  // <dataRoot>/projects/<projectId>/agents/system_agent/app/data/ema/config.toml
  const emaDir = path.dirname(resolved);
  const dataDir = path.dirname(emaDir);
  const appDir = path.dirname(dataDir);
  const agentDir = path.dirname(appDir);
  const agentsDir = path.dirname(agentDir);
  const projectDir = path.dirname(agentsDir);
  const projectsDir = path.dirname(projectDir);
  const rootDir = path.dirname(projectsDir);
  if (
    path.basename(emaDir) === EMA_APP_ID &&
    path.basename(dataDir) === "data" &&
    path.basename(appDir) === "app" &&
    path.basename(agentDir) === PENGUIN_SYSTEM_AGENT_ID &&
    path.basename(agentsDir) === "agents" &&
    path.basename(projectDir).length > 0 &&
    path.basename(projectsDir) === "projects" &&
    rootDir !== projectsDir
  ) {
    return rootDir;
  }
  return null;
}

function inferPenguinDataRoot(options: DiscoverHostedWorldHubOptions): string | null {
  if (options.dataRoot) {
    return path.resolve(options.dataRoot);
  }
  if (options.configPath) {
    // Only associate an explicit --config with a Penguin dataRoot when it matches
    // the canonical PRFC-0032/0034/0036 system-app path under <dataRoot>.
    return inferPenguinDataRootFromConfigPath(options.configPath);
  }
  if (process.env.PENGUIN_HOME) {
    return path.resolve(process.env.PENGUIN_HOME);
  }
  return path.join(os.homedir(), ".penguin", "data");
}

/**
 * Auto-discovers a live `UseEmaPlugin`-hosted World Hub inside PenguinHarness
 * by reading `<dataRoot>/server.lock` and `<dataRoot>/api-token` and probing
 * `/api/plugins/@penguinharness/use-ema/world/routes`.
 *
 * Security & fail-closed contracts:
 * - Local disk `<dataRoot>/api-token` is ONLY read when the endpoint itself came from
 *   that data root's `server.lock` (normalized to loopback); explicit URL overrides
 *   require explicit credentials (`penguinApiToken` / `PENGUIN_API_TOKEN`).
 * - HTTP 401/403 from the Penguin host throws immediately instead of silently falling back
 *   to another standalone endpoint.
 */
export async function discoverHostedWorldHub(
  options: DiscoverHostedWorldHubOptions = {},
): Promise<DiscoveredWorldHub | null> {
  const dataRoot = inferPenguinDataRoot(options);
  const explicitTarget = Boolean(options.configPath || options.dataRoot);
  const explicitApiUrl = (
    options.penguinApiUrl ||
    (explicitTarget ? "" : process.env.PENGUIN_API_URL) ||
    ""
  ).trim();
  let baseUrl = explicitApiUrl;
  let fromLocalLock = false;
  let token = (
    options.penguinApiToken ||
    (explicitTarget ? "" : process.env.PENGUIN_API_TOKEN) ||
    ""
  ).trim();

  if (!baseUrl && dataRoot) {
    const lockPath = path.join(dataRoot, "server.lock");
    if (fs.existsSync(lockPath)) {
      try {
        const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as {
          port?: number;
          host?: string;
        };
        if (typeof lock?.port === "number" && lock.port > 0) {
          const host = normalizeLoopbackHost(lock.host);
          baseUrl = `http://${host}:${lock.port}`;
          fromLocalLock = true;
        }
      } catch {
        // Ignore malformed server.lock
      }
    }
  }

  if (!baseUrl) {
    return null;
  }

  // Only read the local Penguin admin token from disk for the endpoint selected from that data root's server.lock.
  if (!token && fromLocalLock && dataRoot) {
    const tokenPath = path.join(dataRoot, "api-token");
    if (fs.existsSync(tokenPath)) {
      try {
        token = fs.readFileSync(tokenPath, "utf8").trim();
      } catch {
        // Ignore unreadable api-token
      }
    }
  }

  const normalizedOrigin = baseUrl.replace(/\/+$/, "");
  const pluginBaseUrl = `${normalizedOrigin}${USE_EMA_WORLD_ROUTE_PREFIX}`;
  const probeUrl = `${pluginBaseUrl}/world/routes`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 1500;
  const effectiveConfigPath = resolveEffectiveWorldConfigPath(options);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    res = await fetchImpl(probeUrl, {
      method: "GET",
      headers,
      redirect: "error",
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      res.body?.cancel().catch(() => {});
      throw new Error(
        `[EMA World Auth Panic] Penguin host at ${normalizedOrigin} rejected credentials (HTTP ${res.status}). Check api-token or PENGUIN_API_TOKEN.`,
      );
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return null;
    }
    const data = (await res.json()) as { routes?: unknown };
    if (!data || !Array.isArray(data.routes)) {
      return null;
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("[EMA World Auth Panic]")) {
      throw err;
    }
    return null;
  } finally {
    clearTimeout(timer);
  }

  return {
    url: pluginBaseUrl,
    token: token || undefined,
    mode: "plugin-host",
    configPath: effectiveConfigPath,
  };
}

/**
 * Resolves the target World Hub HTTP endpoint for CLI commands:
 * 1. Explicit `--url` override (`mode: "explicit"`).
 * 2. Live `UseEmaPlugin`-hosted hub inside PenguinHarness (`mode: "plugin-host"`).
 * 3. Configured standalone `world.url` from agent/global `config.toml` (`mode: "standalone"`).
 */
export async function resolveWorldHubConnection(
  options: ResolveWorldHubConnectionOptions = {},
): Promise<DiscoveredWorldHub> {
  const effectiveConfigPath = resolveEffectiveWorldConfigPath(options);

  if (options.explicitUrl && options.explicitUrl.trim()) {
    return {
      url: options.explicitUrl.trim().replace(/\/+$/, ""),
      mode: "explicit",
      configPath: effectiveConfigPath,
    };
  }

  const hosted = await discoverHostedWorldHub(options);
  if (hosted) {
    return hosted;
  }

  const globalCfg = loadEmaGlobalConfig(effectiveConfigPath);
  const agentCfg = options.agentId
    ? loadEmaAgentConfig(options.agentId, { globalConfigPath: globalCfg.configPath })
    : null;
  const fallbackUrl = (agentCfg ? agentCfg.world.url : globalCfg.world.url).replace(/\/+$/, "");
  return {
    url: fallbackUrl,
    mode: "standalone",
    configPath: globalCfg.configPath,
  };
}
