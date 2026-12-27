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
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { Bind, Interface, Module, Provide, Use } from "@prismshadow/penguin-core/plugin";
import type { ClassCtx, Plugin } from "@prismshadow/penguin-core/plugin";
import type { Hono } from "hono";
import {
  DEFAULT_PENGUIN_PROJECT_ID,
  EMA_APP_ID,
  EmaMediaScratchpad,
  ensureEmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, closeAllBudgetLedgers } from "./module.js";
import { WorldProcess } from "./world-client.js";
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
  type WorldSource,
  type RegisteredWorldPluginEntry,
} from "./world-contract.js";
import { createUseEmaRoutes } from "./routes.js";
import { RoomProcess } from "./children.js";
import { ActorHost } from "./services/actor-host.js";
import { createActorMcp } from "./services/actor-mcp.js";
import { mediaChoices } from "./services/media-choices.js";
import { teacherCommand } from "./services/teacher-setup.js";
import type { CliCommandCode } from "@prismshadow/penguin-core/cli";
import { registerHubCognitiveRoutes } from "./routes/hub-cognitive-routes.js";
import { registerHubMemoryAndMemoRoutes } from "./routes/hub-memory-memo-routes.js";
import { registerHubStickerAndSurfRoutes } from "./routes/hub-sticker-surf-routes.js";
import { createCompanionRuntime } from "./services/companion-runtime.js";
import { createSenseRuntime } from "./services/sense-runtime.js";

export const USE_EMA_PACKAGE = "@penguinharness/use-ema";
export const USE_EMA_API_PREFIX = "/api/plugins/@penguinharness/use-ema";

/** The server writes its actual port here once listening, including ephemeral ports. */
@Interface()
export abstract class PenguinConfig {
  abstract root: string;
  abstract host: string;
  abstract port: number;
}

@Interface()
export abstract class PenguinRunningTools {
  abstract listToolCalls(sessionId: string): { toolCallId: string; name: string }[];
  abstract liveRun(sessionId: string): { records: unknown[]; omitted: number } | null;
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

function collectWorldContributions(
  rawContributions: ReadonlyArray<{ id: string; from?: string; data: unknown; code?: unknown }>,
  client: WorldProcess,
  mounts: DisposableStack,
): Map<string, RegisteredWorldPluginEntry> {
  const worldsById = new Map<string, RegisteredWorldPluginEntry>();
  for (const entry of rawContributions) {
    const data = entry.data as unknown as EmaWorldContribution;
    const source = entry.code as WorldSource | undefined;
    if (typeof data?.worldId !== "string" || typeof source !== "function") continue;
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
    const { moduleUrl, dispose } = source(req => client.ownerRequest(safeWorldId, req));
    if (dispose) mounts.defer(dispose);
    const url = new URL(moduleUrl);
    if (url.protocol !== "file:") throw Error("Expected an installed World module: " + safeWorldId);
    worldsById.set(safeWorldId, {
      contributionId: entry.id,
      moduleUrl,
      // Only installed code, not self-reported metadata, can carry a persistent grant.
      installation: entry.from?.trim() && entry.id
        ? createHash("sha256").update(JSON.stringify([entry.from, entry.id])).update(fs.readFileSync(url)).digest("hex")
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
          en: "Inspect EMA, create a companion, manage autonomous turns and their budget, select a Studio voice or bind a World",
          zh: "查看 EMA 接入状态、创建伴侣、管理自主活动和零花钱、选择 Studio 音色或绑定世界",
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
        id: "UseEmaRoutes.mcp",
        prefix: "/api/ema/mcp",
        auth: "none",
        order: 8,
      },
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
  @Use() private readonly paths!: PenguinConfig;
  @Use() private readonly runningTools!: PenguinRunningTools;
  @Use() private readonly appData!: PenguinAppData;
  @Use() private readonly usage!: PenguinSetupUsage;
  @Provide() personaRegistry!: EmaPersonaRegistry;
  @Provide() worldPluginRegistry!: EmaWorldPluginRegistry;
  @Bind("UseEmaRoutes.routes") routes!: Hono;
  @Bind("UseEmaRoutes.mcp") mcp!: Hono;
  @Bind("use-ema.cli.setup") teacher!: CliCommandCode;
  private world!: WorldProcess;

  handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): boolean {
    return this.world?.handleUpgrade(req, socket, head) ?? false;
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

    const world = this.world = new WorldProcess();
    const mounts = new DisposableStack();
    const senses = createSenseRuntime(emaConfig.configPath);
    const requestWorld = async (path: string, init: RequestInit) => {
      const res = await this.routes.request(path, init);
      const ack = await res.json() as { ok?: boolean; blocked?: boolean };
      if (!res.ok && !(ack?.ok === false && ack.blocked)) throw Error("World request failed");
      return ack;
    };
    const actors = new ActorHost(dataRoot, emaConfig, world.openScene, (method, path, body) =>
      requestWorld("/world/qqbot/" + path, {
        method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      }));
    const room = new RoomProcess(world, id => {
      const actor=actors.port(id);
      if (!actor) return;
      return {
        room:actor.room, watch:actor.watch,
        chat:async (words, scene, turnId, lookup) => {
          if (actors.port(id)!==actor) throw Error("Room actor offline");
          const body={id, projectId:"default_project", turnId, op:lookup?"status":"send",
            ...(!lookup && {message:words, room:scene})};
          const res=await this.routes.request("/persona/chat/receipt", {
            method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body),
          });
          const result = await res.json() as {version?:number; turnId?:string};
          if (!res.ok || result.version!==1 || result.turnId!==turnId) throw Error("Room chat receipt");
          return result;
        },
      };
    });
    let stopping: Promise<void> | undefined;
    const stop = () => stopping ??= (async () => {
      // Penguin can drain effects synchronously: initiate BOTH disconnects before awaiting anything.
      const closing = [room.dispose(), world.dispose(), actors.dispose()];
      // Keep the ledgers open for final usage even if a sibling disconnect fails.
      const failed = (await Promise.allSettled(closing)).find(result => result.status === "rejected");
      mounts.dispose();
      if (failed) throw failed.reason;
    })();
    try {
      const entries = collectWorldContributions(contributions.worlds ?? [], world, mounts);
      if (process.env.EMA_VRC_AGENT_ID?.trim()) {
        if (entries.has("vrc")) throw Error("Duplicate World: vrc");
        entries.set("vrc", {
          contributionId: "ema-world-vrc.world", moduleUrl: "builtin:vrc",
          worldId: "vrc", displayName: "VRChat", packageName: USE_EMA_PACKAGE,
          description: "本地 Profile 1，由操作者启动；不自动登录或进房。",
        });
      }
      const worldPlugins = [...entries.values()].map(
        ({ moduleUrl: _url, contributionId: _id, installation: _install, ...meta }) => meta,
      );
      this.worldPluginRegistry = {
        list: () => worldPlugins,
        get: id => worldPlugins.find(entry => entry.worldId === id),
      };
      const byId = collectPersonaContributions(contributions.personas ?? []);
      const builtinPersonas = [...byId.values()];
      this.personaRegistry = {
        list: () => builtinPersonas,
        get: id => byId.get(id),
      };

      const mediaScratchpad = new EmaMediaScratchpad({
        dir: path.join(emaConfig.world.dataDir, "media-scratchpad"),
        getAudioTranscriber: senses.getSttTranscriber,
      });
      mounts.defer(() => mediaScratchpad.dispose());
      mounts.defer(closeAllBudgetLedgers);
      const companion = createCompanionRuntime({
        actors,
        dataRoot, emaConfig, worldClient: world, mediaScratchpad,
      });
      actors.onClaim=id=>{
        // A live persona can become managed after an activity timer was cached.
        if (companion.activitySchedulers.has(id)) companion.getOrCreateActivityScheduler(id,emaConfig);
      };
      mounts.defer(companion.dispose);
      registerHubCognitiveRoutes(world, { companion, senses, actors });
      registerHubMemoryAndMemoRoutes(world, companion);
      registerHubStickerAndSurfRoutes(world, companion);
      await world.start({ dataRoot, configPath: emaConfig.configPath, entries: [...entries.values()] }, companion);
      for (const { code } of contributions.rooms ?? []) {
        if (typeof code === "function") mounts.defer((code as BindRoom)(room.start));
      }
      const runtime = {
        dataRoot, configPath: emaConfig.configPath, actors, builtinPersonas, worldPlugins,
        worldClient: world,
        getTtsSynthesizer: senses.refreshSensesFromConfig,
        checkProactiveOutboundBrake: companion.checkProactiveOutboundBrake,
      };
      this.routes = createUseEmaRoutes(runtime);
      this.mcp = createActorMcp(actors.actions, this.runningTools);
      actors.actions.mcpUrl = () => {
        const { host, port } = this.paths;
        // On loopback Penguin reserves 127.0.0.1 for previews, not App APIs.
        const loopback = host === "::1" || host === "::" ? "[::1]" : "localhost";
        return port ? `http://${loopback}:${port}/api/ema/mcp` : undefined;
      };
      actors.actions.requestWorld = requestWorld;
      actors.actions.mediaChoices = (id, batch) =>
        world.adapters.has("bilibili") ? mediaChoices(id, batch, requestWorld) : [];
      this.teacher = teacherCommand(runtime, world.adapters, actors, this.usage, id => companion.microDreamCoordinators.get(id)?.getStatus());
      effect(stop);
      actors.restore();
      companion.start();
    } catch (error) {
      await stop();
      throw error;
    }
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
  WorldSource,
  RoomLaunch,
} from "./world-contract.js";
export { createUseEmaRoutes } from "./routes.js";
export type { UseEmaRoutesDeps } from "./routes.js";
export * from "./module.js";

const plugin: Plugin = { modules: [UseEmaPlugin] };
export default plugin;
