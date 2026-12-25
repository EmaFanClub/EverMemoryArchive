/** The World child owns the registry, adapters, routes and access grants. No listener. */
import fs from "node:fs";
import path from "node:path";
import { loadEmaGlobalConfig } from "./config.js";
import { SimpleEmaRouter } from "./router.js";
import { WorldActionRegistry } from "./world-actions.js";
import { WorldAccess, type AccessOperation } from "./world-access.js";
import { PenguinChannelWorld } from "./worlds/penguin-channel-world.js";
import type { Disposable, EmaWorld, EmaWorldRegistry } from "./interfaces.js";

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

export interface SharedWorldHubOptions {
  configPath?: string;
  /** Parent routes are listed for discovery only. They never execute in World. */
  hostRoutes?: ReturnType<SimpleEmaRouter["listRoutes"]>;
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
    return [...router.listRoutes(), ...(options.hostRoutes ?? [])]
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
      disposeHandlesReverse(handles.splice(0));
    },
  };

  return hub;
}
