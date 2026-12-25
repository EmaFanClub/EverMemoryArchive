/**
 * @penguinharness/use-ema — Penguin Hybrid Plugin for EverMemoryArchive (EMA).
 *
 * Contributes:
 * - `PluginLibraryModule.cards` with `onboarding: "ema"` so installing onto an Agent
 *   immediately opens the Multi-Companion Studio;
 * - `PluginLibraryModule.workbenches` shipping the zero-dependency `workbenches/ema` shell;
 * - `HttpModule.routes` mounting the Studio API at `/api/plugins/@penguinharness/use-ema`;
 * - `UseEmaPlugin.personas` slot (`EmaPersonaRegistry`) accepting built-in character card
 *   contributions from separate persona plugin packages.
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { Bind, Interface, Module, Provide, Use } from "@prismshadow/penguin-core/plugin";
import type { ClassCtx, Plugin } from "@prismshadow/penguin-core/plugin";
import type { Hono } from "hono";
import {
  DEFAULT_BUDGET_POLICY,
  DEFAULT_PENGUIN_PROJECT_ID,
  EMA_APP_ID,
  EmaMediaScratchpad,
  SqliteWorldStore,
  VrcWorld,
  createWorldHubInstance,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  validateBudgetPolicyConfig,
  type EmaBudgetLedger,
  type EmaBudgetPolicyConfig,
  type EmaWorld,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  closeAllBudgetLedgers,
  getOrCreateBudgetLedgerForPersona,
  listPersonas,
} from "./module.js";
import {
  EmaPersonaRegistry,
  type BuiltinPersonaEntry,
  type EmaPersonaCardContribution,
  type EmaPersonaCardSource,
} from "./persona-contract.js";
import {
  EmaWorldPluginRegistry,
  type BindRoom,
  type EmaWorldContribution,
  type EmaWorldFactory,
  type EmaWorldFactoryDeps,
  type RegisteredWorldPluginEntry,
} from "./world-contract.js";
import { createUseEmaRoutes } from "./routes.js";
import { RoomProcess } from "./children.js";
import { LifeHost } from "./services/life-host.js";
import { teacherCommand } from "./services/teacher-setup.js";
import type { CliCommandCode } from "@prismshadow/penguin-core/cli";
import { registerHubCognitiveRoutes } from "./routes/hub-cognitive-routes.js";
import { registerHubMemoryAndMemoRoutes } from "./routes/hub-memory-memo-routes.js";
import { registerHubStickerAndSurfRoutes } from "./routes/hub-sticker-surf-routes.js";
import { createCompanionRuntime } from "./services/companion-runtime.js";
import { createSenseRuntime } from "./services/sense-runtime.js";

export const USE_EMA_PACKAGE = "@penguinharness/use-ema";
export const USE_EMA_API_PREFIX = "/api/plugins/@penguinharness/use-ema";

/** Consumer-side structural interface matching Penguin Server's `Paths` capability. */
@Interface()
export abstract class PenguinPaths {
  abstract root: string;
}

/** One system app's three folders in a Penguin Project (PRFC-0036 `AppDataPaths`). */
export interface PenguinAppDataPaths {
  dataDir: string;
  cacheDir: string;
  stateDir: string;
}

/** Consumer-side structural interface matching Penguin Server's `AppData` capability (PRFC-0036). */
@Interface()
export abstract class PenguinAppData {
  abstract dataPaths(projectId: string, appId: string): Promise<PenguinAppDataPaths>;
}

// The host resolves this narrow structural contract against UsageQueries.
@Interface()
export abstract class PenguinSetupUsage {
  abstract dailyCostForSessions(
    projectId: string, sessionIds: readonly string[], fromTs: string, toTs: string,
  ): Promise<Array<{ date: string; cost: number }>>;
}

const RESERVED_WORLD_IDS = new Set(["channel", "routes"]);

function closeStoresReverse(stores: SqliteWorldStore[]): void {
  for (let i = stores.length - 1; i >= 0; i--) {
    try {
      stores[i].close();
    } catch {
      // Ignore already-closed store so every remaining store is still closed.
    }
  }
}

function collectWorldContributions(
  rawContributions: ReadonlyArray<{ id: string; from?: string; data: unknown; code?: unknown }>,
): Map<string, RegisteredWorldPluginEntry> {
  const worldsById = new Map<string, RegisteredWorldPluginEntry>();
  for (const entry of rawContributions) {
    const data = entry.data as unknown as EmaWorldContribution;
    const factory = entry.code as EmaWorldFactory | undefined;
    if (typeof data?.worldId !== "string" || typeof factory !== "function") continue;
    let safeWorldId: string;
    try {
      safeWorldId = assertSafeId(data.worldId, "worldId");
    } catch {
      continue;
    }
    if (RESERVED_WORLD_IDS.has(safeWorldId)) {
      throw new Error(
        `[use-ema] Contributed worldId '${safeWorldId}' collides with a reserved built-in world ID.`,
      );
    }
    if (worldsById.has(safeWorldId)) {
      throw new Error(`[use-ema] Duplicate world contribution for worldId '${safeWorldId}'.`);
    }
    worldsById.set(safeWorldId, {
      contributionId: entry.id,
      // Penguin supplies "from" for an installed contribution. Never trust a
      // self-reported package/world name alone. Direct/test contributions
      // without host provenance can only request a session grant.
      installation:
        entry.from?.trim() && entry.id
          ? createHash("sha256")
              .update(
                JSON.stringify([entry.from, entry.id, Function.prototype.toString.call(factory)]),
              )
              .digest("hex")
          : undefined,
      operations: Array.isArray(data.operations) ? data.operations : undefined,
      worldId: safeWorldId,
      displayName:
        typeof data.displayName === "string" && data.displayName.trim()
          ? data.displayName.trim()
          : safeWorldId,
      description: typeof data.description === "string" ? data.description : undefined,
      packageName: typeof data.packageName === "string" ? data.packageName : undefined,
      capabilities: data.capabilities,
      configFields: Array.isArray(data.configFields) ? data.configFields : undefined,
      create: factory,
    });
  }
  return worldsById;
}

function collectPersonaContributions(
  rawContributions: ReadonlyArray<{ id: string; data: unknown; code?: unknown }>,
): Map<string, BuiltinPersonaEntry> {
  const byId = new Map<string, BuiltinPersonaEntry>();
  for (const entry of rawContributions) {
    const data = entry.data as unknown as EmaPersonaCardContribution;
    const source = entry.code as EmaPersonaCardSource | undefined;
    if (typeof data?.personaId !== "string" || typeof source !== "function") continue;
    let safeId: string;
    try {
      safeId = assertSafeId(data.personaId, "personaId");
    } catch {
      continue;
    }
    let bundle: ReturnType<EmaPersonaCardSource>;
    try {
      bundle = source();
    } catch {
      continue;
    }
    if (!bundle || typeof bundle.personaDir !== "string") continue;
    const resolvedDir = path.resolve(bundle.personaDir);
    if (!fs.existsSync(resolvedDir)) continue;
    byId.set(safeId, {
      contributionId: entry.id,
      personaId: safeId,
      name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : safeId,
      displayName:
        typeof data.displayName === "string" && data.displayName.trim()
          ? data.displayName.trim()
          : typeof data.name === "string" && data.name.trim()
            ? data.name.trim()
            : safeId,
      description: typeof data.description === "string" ? data.description : undefined,
      packageName: bundle.packageName ?? data.packageName,
      personaDir: resolvedDir,
    });
  }
  return byId;
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "use-ema.card",
        title: "EMA Studio",
        titleZh: "EMA 伴侣工坊",
        descriptionZh:
          "EverMemoryArchive 多伴侣工坊：创建与管理多个终身 AI 伴侣，支持基础设定、剧本与约束训练、实时陪伴对话（含内心独白与记忆档案）及外部世界按需接入。",
        shortDescription:
          "Multi-companion studio to create, train, chat with, and connect lifelong AI companions.",
        shortDescriptionZh: "多伴侣工坊：设定、训练、陪伴对话与外部世界按需接入。",
        category: "learning-life",
        icon: "icon.png",
        preinstall: false,
        onboarding: "ema",
      },
    ],
    "PluginCliCommandsProvider.commands": [
      {
        id: "use-ema.cli.setup",
        key: "ema.setup",
        summary: {
          en: "Inspect EMA, create a companion, manage Life and its allowance, select a Studio voice or bind a World",
          zh: "查看 EMA 接入状态、创建伴侣、管理 Life 和零花钱、选择 Studio 音色或绑定世界",
        },
        // Use request-scoped output, never capture the server's stdout during a
        // registration. The handler still requires an admin, including for inspect.
        access: "member",
        tokenCaller: "session-driver",
        requiresProjectListing: true,
      },
    ],
    "PluginLibraryModule.skills": [
      {
        id: "use-ema.skill.ema-teacher",
        name: "ema-teacher",
        path: "skills/ema-teacher",
      },
      {
        id: "use-ema.skill.ema-world",
        name: "ema-world",
        path: "skills/ema-world",
      },
    ],
    "PluginLibraryModule.workbenches": [
      {
        id: "use-ema.workbench.ema",
        name: "ema",
        path: "workbenches/ema",
      },
    ],
    "HttpModule.routes": [
      {
        id: "UseEmaRoutes.routes",
        prefix: "/api/plugins/@penguinharness/use-ema",
        auth: "user",
        order: 69,
      },
    ],
  },
})
export class UseEmaPlugin {
  @Use() private readonly paths!: PenguinPaths;
  @Use() private readonly appData!: PenguinAppData;
  @Use() private readonly usage!: PenguinSetupUsage;
  @Provide() personaRegistry!: EmaPersonaRegistry;
  @Provide() worldPluginRegistry!: EmaWorldPluginRegistry;
  @Bind("UseEmaRoutes.routes") routes!: Hono;
  @Bind("use-ema.cli.setup") teacher!: CliCommandCode;
  worldHub!: SharedWorldHub;
  private mountedWorlds = new Map<string, EmaWorld>();

  /**
   * Optional HTTP Upgrade hook for worlds that accept inbound WebSocket connections
   * (e.g. Reverse OneBot 11 Universal WebSocket at `/world/qqbot/observer/ws`).
   */
  handleUpgrade(req: any, socket: any, head: Buffer): boolean {
    const pathname = (() => {
      try {
        return new URL(req.url || "/", "http://localhost").pathname;
      } catch {
        return "";
      }
    })();
    if (pathname === "/world/qqbot/observer/ws") {
      const qqbot = this.mountedWorlds.get("qqbot") as
        | (EmaWorld & { handleObserverWsUpgrade?: (r: any, s: any, h: Buffer) => boolean })
        | undefined;
      if (qqbot?.handleObserverWsUpgrade) {
        return qqbot.handleObserverWsUpgrade(req, socket, head);
      }
    }
    return false;
  }

  async setup({ contributions, effect }: ClassCtx) {
    const dataRoot = this.paths.root;
    if (dataRoot && !process.env.EMA_PENGUIN_DATA_ROOT) {
      process.env.EMA_PENGUIN_DATA_ROOT = dataRoot;
    }
    let emaDataDir: string | undefined;
    if (this.appData && typeof this.appData.dataPaths === "function") {
      try {
        const resolved = await this.appData.dataPaths(DEFAULT_PENGUIN_PROJECT_ID, EMA_APP_ID);
        if (resolved && typeof resolved.dataDir === "string" && resolved.dataDir.trim()) {
          emaDataDir = resolved.dataDir;
        }
      } catch {
        // Brand-new server before default_project exists or system_agent held by user agent;
        // fall back cleanly to the deterministic PRFC-0032/0034 path under dataRoot.
      }
    }
    const emaConfig = ensureEmaGlobalConfig({ dataRoot, emaDataDir });

    // Built-in, opt-in contribution. Never start a desktop client from Penguin.
    const vrcAgent = process.env.EMA_VRC_AGENT_ID?.trim();
    const worldsById = collectWorldContributions([
      ...(contributions.worlds ?? []),
      ...(vrcAgent
        ? [
            {
              id: "ema-world-vrc.world",
              data: {
                worldId: "vrc",
                displayName: "VRChat",
                description: "本地 Profile 1，由操作者启动；不自动登录或进房。",
                packageName: "@penguinharness/use-ema",
              },
              code: () => new VrcWorld(vrcAgent),
            },
          ]
        : []),
    ]);
    const contributedWorldMeta: EmaWorldContribution[] = [...worldsById.values()].map(
      ({ create: _create, contributionId: _cid, installation: _install, ...meta }) => meta,
    );
    this.worldPluginRegistry = {
      list: () => contributedWorldMeta,
      get: (worldId: string) => {
        const found = worldsById.get(worldId);
        if (!found) return undefined;
        const { create: _create, contributionId: _cid, installation: _install, ...meta } = found;
        return meta;
      },
      createInstance: (worldId: string, deps: EmaWorldFactoryDeps) => {
        const found = worldsById.get(worldId);
        return found ? found.create(deps) : undefined;
      },
    };

    const senses = createSenseRuntime(emaConfig.configPath);
    const mediaScratchpad = new EmaMediaScratchpad({
      dir: path.join(emaConfig.world.dataDir, "media-scratchpad"),
      getAudioTranscriber: senses.getSttTranscriber,
    });
    const life = new LifeHost(dataRoot, emaConfig, undefined, undefined, async (method, path, body) => {
      const res = await this.routes.request("/world/qqbot/" + path, {
        method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      return res.json();
    });
    const companion = createCompanionRuntime({
      lifeOwnsClock: id => life.ownsClock(id),
      dataRoot,
      emaConfig,
      getWorldHub: () => this.worldHub,
      mountedWorlds: this.mountedWorlds,
      mediaScratchpad,
    });

    const extraWorlds: Array<{
      worldId: string;
      world: EmaWorld;
      installation?: string;
      operations?: EmaWorldContribution["operations"];
    }> = [];
    const worldStores: SqliteWorldStore[] = [];
    let hub: SharedWorldHub;
    try {
      for (const [worldId, entry] of worldsById.entries()) {
        const configuredDbPath =
          emaConfig.world.customDbPaths && Object.hasOwn(emaConfig.world.customDbPaths, worldId)
            ? emaConfig.world.customDbPaths[worldId]
            : undefined;
        const defaultDbPath =
          worldId === "bilibili"
            ? emaConfig.world.bilibili.dbPath
            : worldId === "web"
              ? emaConfig.world.web.dbPath
              : path.join(emaConfig.world.dataDir, `${worldId}-world.sqlite`);
        const dbPath =
          typeof configuredDbPath === "string" && configuredDbPath.trim()
            ? configuredDbPath
            : defaultDbPath;
        const isSelfManagedDbWorld = worldId === "bilibili" || worldId === "web";
        const storeDbPath = isSelfManagedDbWorld
          ? path.join(emaConfig.world.dataDir, `${worldId}-plugin-store.sqlite`)
          : dbPath;
        let lazyStore: SqliteWorldStore | null = null;
        const store: SqliteWorldStore = isSelfManagedDbWorld
          ? new Proxy({} as SqliteWorldStore, {
              get(_target, prop) {
                if (!lazyStore) {
                  lazyStore = SqliteWorldStore.open(storeDbPath, worldId);
                  worldStores.push(lazyStore);
                }
                const val = (lazyStore as any)[prop];
                return typeof val === "function" ? val.bind(lazyStore) : val;
              },
            })
          : (() => {
              const opened = SqliteWorldStore.open(storeDbPath, worldId);
              worldStores.push(opened);
              return opened;
            })();
        const world = entry.create({
          config: emaConfig,
          store,
          dbPath,
          getTtsSynthesizer: senses.refreshSensesFromConfig,
          dispatchToCompanion: companion.dispatchToCompanion,
          enrichPendingMessage: companion.enrichPendingMessage,
        });
        this.mountedWorlds.set(worldId, world);
        companion.bindPerception(worldId,world);
        extraWorlds.push({
          worldId,
          world,
          installation: entry.installation,
          operations: entry.operations,
        });
      }

      hub = createWorldHubInstance({
        configPath: emaConfig.configPath,
        extraWorlds,
        // Studio currently hosts the personal EMA app of the default project.
        // Take this boundary from the host, not a query parameter/persona.
        accessOwner: {
          owner: path.resolve(dataRoot || emaConfig.world.dataDir),
          project:
            EMA_APP_ID +
            ":" +
            DEFAULT_PENGUIN_PROJECT_ID +
            ":" +
            path.resolve(emaConfig.configPath),
        },
      });

      registerHubCognitiveRoutes(hub, { companion, senses });
      registerHubMemoryAndMemoRoutes(hub, companion);
      registerHubStickerAndSurfRoutes(hub, companion);
    } catch (err) {
      this.mountedWorlds.clear();
      for (let i = extraWorlds.length - 1; i >= 0; i--) {
        try {
          (extraWorlds[i].world as EmaWorld & { dispose?: () => void }).dispose?.();
        } catch {
          // Continue unwinding remaining worlds so no SQLite handle is leaked.
        }
      }
      companion.dispose();
      closeStoresReverse(worldStores);
      throw err;
    }

    // Assign `this.worldHub` BEFORE booting activity schedulers so idle wakeups can reach mounted Worlds.
    this.worldHub = hub;

    // Attach dual-track BudgetGate & media sense ledger runtime to any budget-aware mounted World (e.g. BilibiliWorld)
    const bilibiliWorldInstance = hub.registry?.get("bilibili") as
      | (EmaWorld & {
          attachBudgetRuntime?: (deps: {
            projectConfigPath: string;
            getPolicy: () => EmaBudgetPolicyConfig;
            getLedger: () => EmaBudgetLedger | null;
          }) => void;
        })
      | undefined;
    if (bilibiliWorldInstance && typeof bilibiliWorldInstance.attachBudgetRuntime === "function") {
      const projectConfigPath = path.join(
        dataRoot,
        "projects",
        DEFAULT_PENGUIN_PROJECT_ID,
        ".project_config.toml",
      );
      bilibiliWorldInstance.attachBudgetRuntime({
        projectConfigPath,
        getPolicy: (): EmaBudgetPolicyConfig => {
          try {
            const latest = loadEmaGlobalConfig(emaConfig.configPath);
            return validateBudgetPolicyConfig(latest.budget);
          } catch {
            return validateBudgetPolicyConfig(emaConfig.budget ?? DEFAULT_BUDGET_POLICY);
          }
        },
        getLedger: () => {
          try {
            const latest = loadEmaGlobalConfig(emaConfig.configPath);
            const pid =
              latest.world.bindings?.bilibili ||
              latest.world.qqbot?.defaultPersona ||
              listPersonas(latest.personasDir)[0]?.id;
            if (!pid) return null;
            return getOrCreateBudgetLedgerForPersona(pid, latest.personasDir);
          } catch {
            return null;
          }
        },
      });
    }

    const room = new RoomProcess();
    for (const { code } of contributions.rooms ?? []) {
      if (typeof code === "function") effect((code as BindRoom)(room.start));
    }
    companion.startConfiguredActivitySchedulers();

    effect(async () => {
      await Promise.all([room.dispose(), life.dispose()]);
      for (const step of [
        () => companion.dispose(),
        () => closeAllBudgetLedgers(),
        () => hub.dispose(),
        () => closeStoresReverse(worldStores),
      ]) {
        try {
          step();
        } catch (err) {
          console.warn("[use-ema] Warning during plugin teardown:", err);
        }
      }
    });

    const byId = collectPersonaContributions(contributions.personas ?? []);
    const builtinPersonas = [...byId.values()];
    this.personaRegistry = {
      list: () => builtinPersonas,
      get: (personaId: string) => byId.get(personaId),
    };
    const runtime = {
      dataRoot,
      configPath: emaConfig.configPath,
      life,
      builtinPersonas,
      worldPlugins: contributedWorldMeta,
      worldHub: this.worldHub,
      getTtsSynthesizer: senses.refreshSensesFromConfig,
      checkProactiveOutboundBrake: companion.checkProactiveOutboundBrake,
    };
    this.routes = createUseEmaRoutes(runtime);
    this.teacher = teacherCommand(runtime, this.mountedWorlds, life, this.usage);
    life.restore();
  }
}

export { EmaPersonaRegistry } from "./persona-contract.js";
export type {
  BuiltinPersonaEntry,
  EmaPersonaCardBundle,
  EmaPersonaCardContribution,
  EmaPersonaCardSource,
  EmaPersonaRegistrySlots,
} from "./persona-contract.js";
export { EmaWorldPluginRegistry } from "./world-contract.js";
export type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldConfigField,
  EmaWorldContribution,
  EmaWorldFactory,
  EmaWorldFactoryDeps,
  EmaWorldPluginRegistrySlots,
  RegisteredWorldPluginEntry,
} from "./world-contract.js";
export { createUseEmaRoutes } from "./routes.js";
export type { UseEmaRoutesDeps } from "./routes.js";
export * from "./module.js";

const plugin: Plugin = { modules: [UseEmaPlugin] };
export default plugin;
