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
import path from "node:path";
import { Bind, Interface, Module, Provide, Use } from "@prismshadow/penguin-core/plugin";
import type { ClassCtx, Plugin } from "@prismshadow/penguin-core/plugin";
import type { Hono } from "hono";
import {
  DEFAULT_PENGUIN_PROJECT_ID,
  EMA_APP_ID,
  createWorldHubInstance,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  SqliteWorldStore,
  type EmaInput,
  type EmaWorld,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  dispatchWorldInputToAgentSession,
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
  type EmaWorldCompanionDispatchRequest,
  type EmaWorldCompanionDispatchResult,
  type EmaWorldContribution,
  type EmaWorldFactory,
  type EmaWorldFactoryDeps,
  type RegisteredWorldPluginEntry,
} from "./world-contract.js";
import { createUseEmaRoutes } from "./routes.js";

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
  @Provide() personaRegistry!: EmaPersonaRegistry;
  @Provide() worldPluginRegistry!: EmaWorldPluginRegistry;
  @Bind("UseEmaRoutes.routes") routes!: Hono;
  worldHub!: SharedWorldHub;

  async setup({ contributions, effect }: ClassCtx) {
    const dataRoot = this.paths.root;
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

    const RESERVED_WORLD_IDS = new Set(["web", "bilibili", "channel", "routes"]);
    const worldsById = new Map<string, RegisteredWorldPluginEntry>();
    for (const entry of contributions.worlds ?? []) {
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
        throw new Error(
          `[use-ema] Duplicate world contribution for worldId '${safeWorldId}'.`,
        );
      }
      worldsById.set(safeWorldId, {
        contributionId: entry.id,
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

    const contributedWorldMeta: EmaWorldContribution[] = [...worldsById.values()].map(
      ({ create: _create, contributionId: _cid, ...meta }) => meta,
    );
    this.worldPluginRegistry = {
      list: () => contributedWorldMeta,
      get: (worldId: string) => {
        const found = worldsById.get(worldId);
        if (!found) return undefined;
        const { create: _create, contributionId: _cid, ...meta } = found;
        return meta;
      },
      createInstance: (worldId: string, deps: EmaWorldFactoryDeps) => {
        const found = worldsById.get(worldId);
        return found ? found.create(deps) : undefined;
      },
    };

    const closeStoresReverse = (stores: SqliteWorldStore[]) => {
      for (let i = stores.length - 1; i >= 0; i--) {
        try {
          stores[i].close();
        } catch {
          // Ignore already-closed store so every remaining store is still closed.
        }
      }
    };

    // Per-persona serialized queue so concurrent inbound world messages never race chat-session.json.
    const companionChains = new Map<string, Promise<unknown>>();
    const dispatchToCompanion = async (
      req: EmaWorldCompanionDispatchRequest,
    ): Promise<EmaWorldCompanionDispatchResult | null> => {
      const latestCfg = (() => {
        try {
          return loadEmaGlobalConfig(emaConfig.configPath);
        } catch {
          return emaConfig;
        }
      })();
      const personas = listPersonas(latestCfg.personasDir);
      const validIds = new Set(personas.map((p) => p.id));
      // Explicit world-to-persona binding is required before auto-replying.
      const candidates = [
        req.preferredPersonaId,
        req.worldId === "qqbot" ? latestCfg.world.qqbot?.defaultPersona : undefined,
      ];
      const targetPersonaId = candidates.find(
        (id): id is string => typeof id === "string" && id.trim().length > 0 && validIds.has(id),
      );
      if (!targetPersonaId) return null;

      const prev = companionChains.get(targetPersonaId) ?? Promise.resolve();
      const task = prev
        .catch(() => {})
        .then(async () => {
          const worldInput: EmaInput = {
            id: req.messageId || `msg_${req.worldId}_${Date.now()}`,
            world: req.worldId,
            partId: req.channelId,
            sender: {
              id: req.senderId || req.senderName,
              name: req.senderName,
            },
            content: req.content,
            timestamp: req.timestamp ?? Date.now(),
          };
          const res = await dispatchWorldInputToAgentSession(
            targetPersonaId,
            [worldInput],
            latestCfg.personasDir,
            {
              runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
              globalCfg: latestCfg,
            },
          );
          return {
            personaId: res.personaId,
            replyText: res.replyText,
            handledByAgent: res.handledByAgent,
            sessionId: res.sessionId,
            toolCallsCount: res.toolCallsCount,
          };
        });
      companionChains.set(targetPersonaId, task);
      return await task;
    };

    const extraWorlds: Array<{ worldId: string; world: EmaWorld }> = [];
    const worldStores: SqliteWorldStore[] = [];
    let hub: SharedWorldHub;
    try {
      for (const [worldId, entry] of worldsById.entries()) {
        const configuredDbPath =
          emaConfig.world.customDbPaths && Object.hasOwn(emaConfig.world.customDbPaths, worldId)
            ? emaConfig.world.customDbPaths[worldId]
            : undefined;
        const dbPath =
          typeof configuredDbPath === "string" && configuredDbPath.trim()
            ? configuredDbPath
            : path.join(emaConfig.world.dataDir, `${worldId}-world.sqlite`);
        const store = SqliteWorldStore.open(dbPath, worldId);
        worldStores.push(store);
        const world = entry.create({ config: emaConfig, store, dbPath, dispatchToCompanion });
        extraWorlds.push({ worldId, world });
      }

      hub = createWorldHubInstance({
        configPath: emaConfig.configPath,
        extraWorlds,
      });
    } catch (err) {
      closeStoresReverse(worldStores);
      throw err;
    }

    this.worldHub = hub;
    effect(() => {
      try {
        hub.dispose();
      } finally {
        closeStoresReverse(worldStores);
      }
    });

    const byId = new Map<string, BuiltinPersonaEntry>();
    for (const entry of contributions.personas ?? []) {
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

    const builtinPersonas = [...byId.values()];
    this.personaRegistry = {
      list: () => builtinPersonas,
      get: (personaId: string) => byId.get(personaId),
    };
    this.routes = createUseEmaRoutes({
      dataRoot,
      configPath: emaConfig.configPath,
      builtinPersonas,
      worldPlugins: contributedWorldMeta,
      worldHub: this.worldHub,
    });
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
