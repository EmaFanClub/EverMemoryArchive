/** The World child owns the registry, adapters, routes and access grants. No listener. */
import fs from "node:fs";
import path from "node:path";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "./config.js";
import { SimpleEmaRouter } from "./router.js";
import { WorldActionRegistry } from "./world-actions.js";
import { WorldAccess, type AccessOperation } from "./world-access.js";
import { PenguinChannelWorld } from "./worlds/penguin-channel-world.js";
import type { Disposable, EmaCtx, EmaWorld } from "./interfaces.js";

export interface SharedWorldHubOptions {
  /** Use the same snapshot that the child passed to the factories. */
  config?: EmaGlobalConfig;
  /** Internal physical world. Room borrows its real-world port only while paired. */
  hd0?: EmaWorld;
  configPath?: string;
  /** Parent routes are listed for discovery only. They never execute in World. */
  hostRoutes?: ReturnType<SimpleEmaRouter["listRoutes"]>;
  /** Optional horizontally contributed worlds (from `UseEmaPlugin.worlds`) mounted into this hub. */
  extraWorlds?: Iterable<{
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
  actionWorlds: ReadonlyMap<string, WorldActionRegistry>;
  router: SimpleEmaRouter;
  registry: ReadonlyMap<string, EmaWorld>;
  listFormattedRoutes(): Array<{ worldName: string; prefix: string; description?: string }>;
  dispose(): void;
}

export function createWorldHubInstance(options: SharedWorldHubOptions = {}): SharedWorldHub {
  // Each successful start trades the unstarted adapter for its returned handle.
  const pending = new Set<EmaWorld>();
  if (options.hd0) pending.add(options.hd0);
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
    const realPenguinChannels = world.channel.channels.filter(
      (c) => typeof c === "string" && c.trim() && c.trim() !== "default_channel",
    );
    const channelWorld = new PenguinChannelWorld({
      channels: realPenguinChannels,
      passive: !process.env.PENGUIN_ORG_ID,
      stateFile: world.channel.dbPath,
    });

    pending.add(channelWorld);
    registry.set("channel", channelWorld);
    if (options.hd0) registry.set("hd0", options.hd0);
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
    // Mount every port before starting the first adapter, independent of order.
    const mounted = entries.map(({ worldId, world: instance, installation, operations }) => {
      const { port } = own(access.mount(worldId, {
        installation, declarations: operations,
      }));
      const actions = own(new WorldActionRegistry(worldId, port));
      actionWorlds.set(worldId, actions);
      const name = instance === channelWorld ? "PenguinChannelWorld"
        : worldId.charAt(0).toUpperCase() + worldId.slice(1) + "World";
      const ctx: EmaCtx = {
        access: port, actions,
        router: {
          serve: (path, handler, description) => router.serve(path, handler, description, name),
          read: router.read.bind(router),
          listRoutes: router.listRoutes.bind(router),
        },
      };
      return { instance, ctx };
    });
    for (const { instance, ctx } of mounted) {
      own(instance.start(ctx));
      pending.delete(instance);
    }

    if (options.hd0) {
      own(options.hd0.start({ router }));
      pending.delete(options.hd0);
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
