/** The World child owns the registry, adapters, routes and access grants. No listener. */
import fs from "node:fs";
import path from "node:path";
import { loadEmaGlobalConfig, worldDbPath, type EmaGlobalConfig } from "./config.js";
import { SimpleEmaRouter } from "./router.js";
import { WorldActionRegistry } from "./world-actions.js";
import { WorldAccess, type AccessOperation } from "./world-access.js";
import { PenguinChannelWorld, penguinChannels } from "./worlds/penguin-channel-world.js";
import type { Disposable, EmaCtx, EmaWorld } from "./interfaces.js";

export interface SharedWorldHubOptions {
  /** Use the same snapshot that the child passed to the factories. */
  config?: EmaGlobalConfig;
  configPath?: string;
  /** Parent routes are listed for discovery only. They never execute in World. */
  hostRoutes?: ReturnType<SimpleEmaRouter["listRoutes"]>;
  /** Host registrations, including adapters contributed by `UseEmaPlugin.worlds`. */
  extraWorlds?: Iterable<{
    worldId: string;
    world: EmaWorld;
    operations?: readonly AccessOperation[];
    /** Supplied by trusted host registration, not contribution JSON. */
    installation?: string;
    /** Host only: start with just the router; the host owns any later access mount. */
    mountAccess?: false;
  }>;
  accessOwner?: { owner: string; project: string };
}

export interface SharedWorldHub {
  /** Host-only policy surface. Never mount on the World router. */
  access: WorldAccess;
  /** Host only. Never expose a provider, registry or executable turn to a client. */
  actionWorlds: ReadonlyMap<string, WorldActionRegistry>;
  router: SimpleEmaRouter;
  registry: ReadonlyMap<string, EmaWorld>;
  listFormattedRoutes(): Array<{ worldName: string; prefix: string; description?: string }>;
  dispose(): void;
}

export function createWorldHubInstance(options: SharedWorldHubOptions = {}): SharedWorldHub {
  // Each successful start trades the unstarted adapter for its returned handle.
  const pending = new Set<EmaWorld>();
  const registry = new Map<string, EmaWorld>();
  const actionWorlds = new Map<string, WorldActionRegistry>();
  const handles: Disposable[] = [];
  const own = <T extends Disposable>(resource: T) => {
    handles.push(resource);
    return resource;
  };
  const dispose = () => {
    const cleanup = [...handles.splice(0), ...pending];
    pending.clear();
    for (const h of cleanup.reverse()) {
      try { h.dispose?.(); } catch { /* continue unwinding the other adapters */ }
    }
    actionWorlds.clear();
    registry.clear();
  };

  try {
    // Take ownership before asking for the next factory, and before validating any ids.
    const extras = Array.from(options.extraWorlds ?? [], entry => {
      pending.add(entry.world);
      return entry;
    });
    const cfg = options.config ?? loadEmaGlobalConfig(options.configPath);
    const { world } = cfg;
    fs.mkdirSync(world.dataDir, { recursive: true });

    const router = new SimpleEmaRouter();
    const realPenguinChannels = penguinChannels(cfg).filter(
      (c) => typeof c === "string" && c.trim() && c.trim() !== "default_channel",
    );
    const channelWorld = new PenguinChannelWorld({
      channels: realPenguinChannels,
      passive: !process.env.PENGUIN_ORG_ID,
      stateFile: worldDbPath(cfg, "channel"),
    });

    pending.add(channelWorld);
    registry.set("channel", channelWorld);
    for (const { worldId, world: instance } of extras) {
      if (worldId === "channel" || worldId === "routes") throw Error(`Reserved worldId: ${worldId}`);
      if (registry.has(worldId)) throw Error(`Duplicate worldId: ${worldId}`);
      registry.set(worldId, instance);
    }
    const access = own(new WorldAccess({
      partition: options.accessOwner && {
        ...options.accessOwner,
        file: path.join(world.dataDir, "access", "grants.sqlite"),
      },
    }));
    const entries: typeof extras = [
      { worldId: "channel", world: channelWorld, installation: "ema/builtin/channel@1" },
      ...extras,
    ];
    // Mount all startup ports before starting the first adapter, independent of order.
    const mounted = entries.map(({ worldId, world: instance, installation, operations, mountAccess }) => {
      const name = instance === channelWorld ? "PenguinChannelWorld"
        : worldId.charAt(0).toUpperCase() + worldId.slice(1) + "World";
      const routes: EmaCtx["router"] = {
        serve: (path, handler, description) => router.serve(path, handler, description, name),
        read: router.read.bind(router),
        listRoutes: router.listRoutes.bind(router),
      };
      if (mountAccess === false) return { instance, ctx: { router: routes } };
      const { port } = own(access.mount(worldId, {
        installation, declarations: operations,
      }));
      const actions = own(new WorldActionRegistry(worldId, port));
      actionWorlds.set(worldId, actions);
      return { instance, ctx: { access: port, actions, router: routes } };
    });
    for (const { instance, ctx } of mounted) {
      own(instance.start(ctx));
      pending.delete(instance);
    }

    const listFormattedRoutes = () => [...router.listRoutes(), ...(options.hostRoutes ?? [])]
      .filter(r => r.prefix !== "/world/routes")
      .map(({ prefix, description, worldName = "World" }) => ({ worldName, prefix, description }));

    own(
      router.serve(
        "/world/routes",
        () => ({
          worldDataDir: world.dataDir,
          routes: listFormattedRoutes(),
        }),
        "Lists route prefixes handled by UseEma and the World child",
      ),
    );

    return {
      actionWorlds,
      access,
      router,
      registry,
      listFormattedRoutes,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
