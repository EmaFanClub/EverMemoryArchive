/** The World child owns the registry, adapters, routes and access grants. No listener. */
import path from "node:path";
import { SimpleEmaRouter } from "./router.js";
import { WorldActionRegistry } from "./world-actions.js";
import { WorldAccess, type AccessOperation } from "./world-access.js";
import type { Disposable, EmaCtx, EmaWorld } from "./interfaces.js";

interface WorldRegistration {
  worldId: string;
  world: EmaWorld;
  operations?: readonly AccessOperation[];
  /** Supplied by trusted host registration, not contribution JSON. */
  installation?: string;
  /** Host only: start with just the router; the host owns any later access mount. */
  mountAccess?: false;
}

export interface WorldHubOptions {
  /** Parent routes are listed for discovery only. They never execute in World. */
  hostRoutes?: ReturnType<SimpleEmaRouter["listRoutes"]>;
  extraWorlds?: Iterable<WorldRegistration>;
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

export function createWorldHub(
  options: WorldHubOptions,
  prepare: () => { dataDir: string; builtin?: WorldRegistration & { name: string } },
): SharedWorldHub {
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
    // Configuration and built-in setup can fail too; all yielded adapters are now owned.
    const { dataDir, builtin } = prepare();
    if (builtin) {
      pending.add(builtin.world);
      registry.set(builtin.worldId, builtin.world);
    }
    const router = new SimpleEmaRouter();
    for (const { worldId, world: instance } of extras) {
      if (worldId === builtin?.worldId || worldId === "routes") throw Error(`Reserved worldId: ${worldId}`);
      if (registry.has(worldId)) throw Error(`Duplicate worldId: ${worldId}`);
      registry.set(worldId, instance);
    }
    const access = own(new WorldAccess({
      partition: options.accessOwner && {
        ...options.accessOwner,
        file: path.join(dataDir, "access", "grants.sqlite"),
      },
    }));
    const entries = builtin ? [builtin, ...extras] : extras;
    // Mount all startup ports before starting the first adapter, independent of order.
    const mounted = entries.map(({ worldId, world: instance, installation, operations, mountAccess }) => {
      const name = builtin && instance === builtin.world ? builtin.name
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
          worldDataDir: dataDir,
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
