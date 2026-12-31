/** World main. No server socket, session, model loop or independent configuration discovery. */
import path from "node:path";
import type { Socket } from "node:net";
import { createWorldHubInstance } from "@prism-shadow/ema-penguin/world-hub.js";
import { loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { worldDbPath } from "@prism-shadow/ema-world/settings.js";
import { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";
import {
  DEFAULT_BUDGET_POLICY, validateBudgetPolicyConfig, type EmaBudgetPolicyConfig,
} from "@prism-shadow/ema-budget/pricing-policy.js";
import { DEFAULT_PENGUIN_PROJECT_ID, EMA_APP_ID } from "@prism-shadow/ema-penguin/paths.js";
import type { ContextSource, EmaInput, EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import type { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import type { SharedWorldHub } from "@prism-shadow/ema-world";
import type { EmaWorldFactory } from "./world-contract.js";
import { connect, type Handlers, type Upgrade } from "./fork-ipc.js";
import type { HostCalls, WorldBoot, WorldCalls } from "./world-ipc.js";
import { worldRequests } from "./world-http.js";
import { registerHubStickerAndSurfRoutes } from "./routes/hub-sticker-surf-routes.js";
import { createSenseRuntime } from "./services/sense-runtime.js";
import { closeAllBudgetLedgers, getOrCreateBudgetLedgerForPersona } from "./services/budget-ledger.js";
import { resolveTargetPersonaId } from "./services/persona-store.js";

type Adapter = EmaWorld & Partial<ContextSource> & {
  request?: Handlers<WorldCalls>["scene"];
  ensureBatchFacesEnriched?(batch: readonly EmaInput[]): Promise<EmaInput[]>;
  handleObserverWsUpgrade?(req: Omit<Upgrade,"head">, socket: Socket, head: Buffer): boolean;
  ownerRequest?(req: Request): Response | Promise<Response>;
  attachBudgetRuntime?(deps: {
    projectConfigPath: string;
    getPolicy: () => EmaBudgetPolicyConfig;
    getLedger: (forActor?: string) => EmaBudgetLedger | null;
  }): void;
};

if (!process.send || !process.connected) throw Error("World must be started by UseEma");
const resources = new DisposableStack();
const stores = resources.use(new DisposableStack());
resources.defer(closeAllBudgetLedgers);
let hub: SharedWorldHub;
let personal: ReturnType<typeof registerHubStickerAndSurfRoutes>;
const adapter = (id: string) => hub.registry.get(id) as Adapter | undefined;
let residence: { world: string; request: NonNullable<Adapter["request"]> } | undefined;
let room: ReturnType<SharedWorldHub["access"]["mount"]> | undefined;
let sequence = 0;
const lines = new WeakMap<object, number>();

function bindHost(id: string, world: Adapter) {
  world.bindContextPerception?.(notice => {
    const ref = ++sequence;
    return {
      accepted: host("observe", id, ref, notice).catch(() => false),
      bind: line => { lines.set(line, ref); },
      supersede: () => { void host("drop", ref, true).catch(() => {}); },
      release: () => { void host("drop", ref, false).catch(() => {}); },
    };
  });
  world.bindResponseGate?.(
    channel => host("available", id, channel),
    async (channel, passive, via) => {
      const ref = await host("prepare", id, channel, passive, via);
      return {
        valid: () => host("valid", ref),
        posted: () => host("finish", ref, true),
        cancel: () => { void host("finish", ref, false).catch(() => {}); },
      };
    },
  );
}

async function boot({ dataRoot, configPath, entries, hostRoutes, residence: selected }: WorldBoot) {
  const loadLatestConfig = () => loadEmaGlobalConfig(configPath);
  const config = loadLatestConfig();
  const { world } = config;
  const senses = createSenseRuntime(configPath);
  // Resolve installed code before opening databases. No factory is reconstructed from source text.
  const factories = await Promise.all(entries.map(async ({ moduleUrl, worldId }): Promise<EmaWorldFactory> => {
    const source = await import(moduleUrl);
    if (source.WORLD_ID !== worldId || typeof source.createWorld !== "function")
      throw Error(`Invalid installed World module: ${worldId}`);
    return source.createWorld;
  }));
  if (hub) throw Error("World already started");
  if (resources.disposed) throw Error("World stopped during boot");
  const residenceIndex = selected ? entries.findIndex(entry => entry.worldId === selected) : -1;
  function* installed() {
    for (const [index, { worldId: id, installation, operations }] of entries.entries()) {
      const physical = index === residenceIndex;
      const dbPath = worldDbPath(config, id);
      let store: SqliteWorldStore | undefined;
      const instance: Adapter = factories[index]({
        config, dbPath,
        ...(physical && { publishScene: (ref, frame) => host("physical", id, ref, frame) }),
        get store() {
          return store ??= stores.adopt(SqliteWorldStore.open(dbPath, id), db => db.close());
        },
        getTtsSynthesizer: senses.refreshSensesFromConfig,
        dispatchToCompanion: input => host("dispatch", { ...input, worldId: id }),
        enrichPendingMessage: input => host("media", { ...input, worldId: id }),
      });
      // Transfer ownership before binding. Only a paired Room can supply the home access identity.
      yield { worldId: id, installation, operations, world: instance, mountAccess: physical ? false as const : undefined };
      if (physical) {
        if (typeof instance.request !== "function") throw Error("Missing residence scene port");
        residence = { world: id, request: instance.request.bind(instance) };
      }
      bindHost(id, instance);
    }
  }
  hub = resources.adopt(createWorldHubInstance({
    config, hostRoutes, extraWorlds: installed(),
    accessOwner: {
      owner: path.resolve(dataRoot || world.dataDir),
      project: [EMA_APP_ID, DEFAULT_PENGUIN_PROJECT_ID, path.resolve(configPath)].join(":"),
    },
  }), hub => hub.dispose());
  personal = resources.adopt(registerHubStickerAndSurfRoutes(hub, { loadLatestConfig }), routes => routes.dispose());
  adapter("bilibili")?.attachBudgetRuntime?.({
    projectConfigPath: path.join(dataRoot, "projects", DEFAULT_PENGUIN_PROJECT_ID, ".project_config.toml"),
    getPolicy() {
      try { return validateBudgetPolicyConfig(loadLatestConfig().budget); }
      catch { return validateBudgetPolicyConfig(config.budget ?? DEFAULT_BUDGET_POLICY); }
    },
    getLedger(forActor) {
      try {
        const latest = loadLatestConfig();
        const actor = resolveTargetPersonaId(latest.world.bindings?.bilibili, latest.personasDir);
        if (forActor !== undefined && actor !== forActor) return null;
        return actor ? getOrCreateBudgetLedgerForPersona(actor, latest.personasDir) : null;
      } catch { return null; }
    },
  });
  // A mounted adapter (e.g. Real) need not publish an HTTP route.
  return new Map(Array.from(hub.registry, ([id, a]: [string, Adapter]) => [id, {
    setup: !!a.setupStatus, binding: !!a.setDefaultPersona,
    actions: !!hub.actionWorlds.get(id)?.bound,
    enrich: !!a.ensureBatchFacesEnriched, upgrade: !!a.handleObserverWsUpgrade,
  }] as const));
}

const { dispose: closeRequests, ...requests } = worldRequests((req, owner) => {
  if (owner === "actor") return personal.ownerRequest(req);
  if (owner) return adapter(owner.world)?.ownerRequest?.(req) ?? new Response(null, {status: 404});
  return hub.router.app.fetch(req);
});
const host = connect<HostCalls>(process, {
  boot,
  releaseActor: (persona, instance) => personal.releaseActor(persona, instance),
  ...requests,
  scene(id, command) {
    // The command never gets to choose which World receives a checkpoint.
    if (!residence) throw Error("residence_missing");
    return residence.request(id, command);
  },
  act(id, actor, action) {
    // Inspecting an action grants nothing. Choose against the provider's current observation.
    const turn = hub.actionWorlds.get(id)?.offer(actor);
    if (!turn) return;
    return action === undefined ? { actions: turn.menu.available } : turn.choose(action);
  },
  inspect: id => adapter(id)?.setupStatus?.(),
  bind: (id, personaId) => adapter(id)!.setDefaultPersona!(personaId),
  reality(installation, fields) {
    // The launcher's verified identity comes from UseEma, not a frame or a URL.
    if (!residence) return { connected: false, permissions: {}, data: {} };
    room ??= hub.access.mount(residence.world, { installation });
    return fields === undefined
      ? room.port.read("real")
      : room.port.request("real", fields, "住处：同步窗外光照与天气，估算室外体感和室温变化。");
  },
  leaveRoom() {
    room?.dispose();
    room = undefined;
  },
  listAccess: () => hub.access.list(),
  decide: (...args) => hub.access.decide(...args),
  async enrich(id, input) {
    const batch = await adapter(id)!.ensureBatchFacesEnriched!(input);
    // Advanced serialization preserves identity inside a single packet. Receipts
    // stay beside the batch, never in user-controlled or persisted metadata.
    const links: [object, number][] = [];
    for (const item of batch) {
      const context = item.metadata?.recentGroupContext;
      if (!Array.isArray(context)) continue;
      for (const line of context) {
        const ref = lines.get(line);
        if (ref !== undefined) links.push([line, ref]);
      }
    }
    return { batch, links };
  },
} satisfies Handlers<WorldCalls>, ({ url, headers, head }, socket) => {
  const qq = adapter("qqbot");
  if (!qq?.handleObserverWsUpgrade?.({ url, headers }, socket, head)) socket.destroy();
  else socket.resume();
}, stop);

function stop() {
  if (resources.disposed) return;
  if (process.connected) process.disconnect();
  setTimeout(() => process.exit(process.exitCode ?? 0), 3000).unref();
  closeRequests();
  resources.dispose();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
