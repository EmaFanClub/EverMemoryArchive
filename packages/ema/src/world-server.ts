/**
 * @prism-shadow/ema - Shared World Data & HTTP Server Hub
 *
 * Centralizes all EMA World state on the same machine under the unified directory
 * configured in global `config.toml`
 * (`~/.penguin/data/projects/default_project/agents/system_agent/app/data/ema/config.toml`)
 * and serves the unified `SimpleEmaRouter`.
 *
 * Deployment modes:
 * 1. **Plugin-hosted (primary)**: `UseEmaPlugin` hosts the in-process `SharedWorldHub`
 *    singleton via `getOrCreateSharedWorldHub()` and serves `/world/*` under
 *    `/api/plugins/@penguinharness/use-ema/world/*` without opening a separate TCP port.
 *    CLI calls (`ema world ls|get|post`) auto-discover this hosted hub via Penguin's
 *    `server.lock` + `api-token` (`discoverHostedWorldHub()` / `resolveWorldHubConnection()`).
 * 2. **Standalone fallback (headless)**: `ema world serve` or `ensureSharedWorldServer()`
 *    binds a dedicated HTTP listener on `world.host:world.port` from `config.toml`.
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  EMA_APP_ID,
  PENGUIN_SYSTEM_AGENT_ID,
  loadEmaAgentConfig,
  loadEmaGlobalConfig,
  resolveEmaPluginDataDir,
} from "./config.js";
import { EMA_ROUTER_MAX_BODY_BYTES, SimpleEmaRouter } from "./router.js";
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
  httpServer: http.Server | null;
  port: number;
  host: string;
  url: string;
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
const GLOBAL_HUB_LOCKS_KEY = "__EMA_SHARED_WORLD_HUB_LOCKS_V2__";
const GLOBAL_DISPOSED_HUBS_KEY = "__EMA_SHARED_WORLD_DISPOSED_HUBS_V2__";

function getGlobalHubMap(): Map<string, SharedWorldHub> {
  const g = globalThis as Record<string, unknown>;
  let map = g[GLOBAL_HUBS_KEY] as Map<string, SharedWorldHub> | undefined;
  if (!map) {
    map = new Map<string, SharedWorldHub>();
    g[GLOBAL_HUBS_KEY] = map;
  }
  return map;
}

function getGlobalHubLockMap(): Map<string, Promise<SharedWorldHub>> {
  const g = globalThis as Record<string, unknown>;
  let map = g[GLOBAL_HUB_LOCKS_KEY] as Map<string, Promise<SharedWorldHub>> | undefined;
  if (!map) {
    map = new Map<string, Promise<SharedWorldHub>>();
    g[GLOBAL_HUB_LOCKS_KEY] = map;
  }
  return map;
}

function getGlobalDisposedHubSet(): WeakSet<SharedWorldHub> {
  const g = globalThis as Record<string, unknown>;
  let set = g[GLOBAL_DISPOSED_HUBS_KEY] as WeakSet<SharedWorldHub> | undefined;
  if (!set) {
    set = new WeakSet<SharedWorldHub>();
    g[GLOBAL_DISPOSED_HUBS_KEY] = set;
  }
  return set;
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
    httpServer: null,
    port: world.port,
    host: world.host,
    url: world.url,
    listFormattedRoutes,
    dispose() {
      getGlobalDisposedHubSet().add(hub);
      const key = path.resolve(cfg.configPath);
      const hubs = getGlobalHubMap();
      if (hubs.get(key) === hub) {
        hubs.delete(key);
      }
      if (this.httpServer) {
        this.httpServer.close();
        this.httpServer = null;
      }
      disposeHandlesReverse(handles);
    },
  };

  return hub;
}

function disposeWorldsReverse(worlds: ReadonlyArray<{ world: EmaWorld }>): void {
  for (let i = worlds.length - 1; i >= 0; i--) {
    try {
      (worlds[i].world as EmaWorld & { dispose?: () => void }).dispose?.();
    } catch {
      // Continue unwinding remaining worlds so one failure never leaks handles.
    }
  }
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
 * Used by `UseEmaPlugin` to host EMA Worlds directly inside PenguinHarness.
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

async function discoverStandaloneWorldPlugins(
  cfg: ReturnType<typeof loadEmaGlobalConfig>,
): Promise<Array<{ worldId: string; world: EmaWorld }>> {
  const discovered: Array<{ worldId: string; world: EmaWorld }> = [];
  const loadOptionalPlugin = async (pkgName: string, siblingRel: string): Promise<any> => {
    try {
      return await import(pkgName);
    } catch {
      try {
        return await import(new URL(siblingRel, import.meta.url).href);
      } catch {
        return null;
      }
    }
  };

  try {
    const webMod = await loadOptionalPlugin(
      "@penguinharness/ema-world-web",
      "../../ema-world-web/dist/index.js",
    );
    if (typeof webMod?.WebWorld === "function") {
      const pinnedPersonaId = Object.keys(cfg.activities?.personas || {})[0];
      discovered.push({
        worldId: "web",
        world: new webMod.WebWorld({
          initialSessions: cfg.world.web.initialSessions,
          companionId: pinnedPersonaId || "companion",
          companionName: pinnedPersonaId || "EMA Companion",
          dbPath: cfg.world.web.dbPath,
          heartbeatIntervalMs: 0,
        }),
      });
    }

    const biliMod = await loadOptionalPlugin(
      "@penguinharness/ema-world-bilibili",
      "../../ema-world-bilibili/dist/index.js",
    );
    if (typeof biliMod?.BilibiliWorld === "function") {
      const hasPollTargets =
        cfg.world.bilibili.rooms.length > 0 ||
        cfg.world.bilibili.videoTargets.length > 0 ||
        cfg.world.bilibili.dmTargets.length > 0;
      discovered.push({
        worldId: "bilibili",
        world: new biliMod.BilibiliWorld({
          rooms: cfg.world.bilibili.rooms,
          videoTargets: cfg.world.bilibili.videoTargets,
          dmTargets: cfg.world.bilibili.dmTargets,
          userDataDir: path.join(cfg.world.dataDir, "bilibili-profile"),
          passive: !hasPollTargets,
          dbPath: cfg.world.bilibili.dbPath,
        }),
      });
    }
  } catch (err) {
    disposeWorldsReverse(discovered);
    throw err;
  }

  return discovered;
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

/**
 * Returns (and lazily initializes) the process-wide singleton `SharedWorldHub`,
 * binding a standalone HTTP server on the host/port configured in `config.toml`.
 * Panics on bind error.
 */
export async function ensureSharedWorldServer(
  options: SharedWorldHubOptions = {},
): Promise<SharedWorldHub> {
  const cfg = loadEmaGlobalConfig(options.configPath);
  const key = path.resolve(cfg.configPath);
  const hubs = getGlobalHubMap();
  const locks = getGlobalHubLockMap();

  const inflight = locks.get(key);
  if (inflight) {
    return assertAccessOwner(await inflight, options);
  }

  let hub = hubs.get(key);
  if (hub) assertAccessOwner(hub, options);
  if (hub?.httpServer) {
    return hub;
  }

  const initPromise = (async () => {
    let createdHere = !hub;
    if (!hub) {
      const discoveredHere = options.extraWorlds === undefined;
      const extraWorlds = discoveredHere
        ? await discoverStandaloneWorldPlugins(cfg)
        : options.extraWorlds!;
      const racedHub = hubs.get(key);
      if (racedHub && discoveredHere) {
        disposeWorldsReverse(extraWorlds);
        hub = assertAccessOwner(racedHub, options);
        createdHere = false;
      } else {
        hub = getOrCreateSharedWorldHub({
          configPath: cfg.configPath,
          accessOwner: options.accessOwner,
          ...(extraWorlds.length > 0 ? { extraWorlds } : {}),
        });
      }
    }

    if (!hub.httpServer) {
      const server = http.createServer(async (req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", `http://${hub!.host}:${hub!.port}`);
          const method = req.method || "GET";
          let bodyBuf: Buffer | undefined;
          if (method === "POST" || method === "PUT" || method === "PATCH") {
            const contentLengthHeader = req.headers["content-length"];
            const declaredLength =
              typeof contentLengthHeader === "string"
                ? Number.parseInt(contentLengthHeader, 10)
                : NaN;
            if (Number.isFinite(declaredLength) && declaredLength > EMA_ROUTER_MAX_BODY_BYTES) {
              res.statusCode = 413;
              res.setHeader("content-type", "application/json; charset=utf-8");
              res.end(
                JSON.stringify({
                  error: `Request body exceeds maximum size (${EMA_ROUTER_MAX_BODY_BYTES} bytes).`,
                }),
              );
              req.destroy();
              return;
            }
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            for await (const chunk of req) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              totalBytes += buf.length;
              if (totalBytes > EMA_ROUTER_MAX_BODY_BYTES) {
                res.statusCode = 413;
                res.setHeader("content-type", "application/json; charset=utf-8");
                res.end(
                  JSON.stringify({
                    error: `Request body exceeds maximum size (${EMA_ROUTER_MAX_BODY_BYTES} bytes).`,
                  }),
                );
                req.destroy();
                return;
              }
              chunks.push(buf);
            }
            bodyBuf = Buffer.concat(chunks, totalBytes);
          }

          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === "string") headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(", "));
          }

          const webReq = new Request(reqUrl.toString(), {
            method,
            headers,
            body: bodyBuf && bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
          });

          const webRes = await hub!.router.app.fetch(webReq);
          res.statusCode = webRes.status;
          webRes.headers.forEach((val, key) => {
            res.setHeader(key, val);
          });
          const arrayBuf = await webRes.arrayBuffer();
          res.end(Buffer.from(arrayBuf));
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader("content-type", "text/plain; charset=utf-8");
          res.end(err?.message || String(err));
        }
      });

      const disposedHubs = getGlobalDisposedHubSet();
      try {
        await new Promise<void>((resolve, reject) => {
          if (disposedHubs.has(hub!)) {
            reject(new Error("[EMA World Server Panic] SharedWorldHub was disposed before bind."));
            return;
          }
          server.once("error", (err) => {
            reject(
              new Error(
                `[EMA World Server Panic] Failed to bind HTTP server on ${hub!.host}:${hub!.port}: ${err.message}`,
              ),
            );
          });
          server.listen(hub!.port, hub!.host, () => {
            if (disposedHubs.has(hub!)) {
              server.close(() => {
                reject(
                  new Error(
                    "[EMA World Server Panic] SharedWorldHub was disposed during HTTP bind.",
                  ),
                );
              });
              return;
            }
            hub!.httpServer = server;
            resolve();
          });
        });
      } catch (err) {
        if (createdHere && !disposedHubs.has(hub)) {
          hub.dispose();
        }
        throw err;
      }
    }

    return hub;
  })();

  locks.set(key, initPromise);
  try {
    return await initPromise;
  } finally {
    locks.delete(key);
  }
}
