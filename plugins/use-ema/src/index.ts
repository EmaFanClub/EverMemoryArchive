/**
 * @penguinharness/use-ema — Penguin service for EverMemoryArchive (EMA).
 *
 * Contributes:
 * - `HttpModule.routes` for the EMA API and Actor MCP;
 * - `ema.setup` and skills for managing companions without a workbench;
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
import { DEFAULT_PENGUIN_PROJECT_ID, EMA_APP_ID } from "@prism-shadow/ema-penguin/paths.js";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { assertSafeId } from "./shared.js";
import { retainBudgetLedgers } from "./services/budget-ledger.js";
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
  type LocalWorld,
  type Residence,
  type WorldSource,
  type RegisteredWorldPluginEntry,
} from "./world-contract.js";
import { createUseEmaRoutes, forwardWorld, type UseEmaRoutesDeps } from "./routes.js";
import { roomReceipt } from "./routes/chat.js";
import { roomOrigin } from "./studio-chat.js";
import { RoomProcess, pairedRoom } from "./children.js";
import { ActorHost } from "./services/actor-host.js";
import type { Memory } from "./services/session-memory.js";
import { readCalls } from "./services/penguin-tools.js";
import { teacherCommand } from "./services/teacher-setup.js";
import type { CliCommandCode } from "@prismshadow/penguin-core/cli";
import { registerHubCognitiveRoutes } from "./routes/hub-cognitive-routes.js";
import { registerHubMemoryAndMemoRoutes } from "./routes/hub-memory-memo-routes.js";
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

// Each connector owns [world.<id>], never the host's routing or installation keys.
const RESERVED_WORLD_IDS = new Set(["channel", "routes", "data_dir", "bindings", "installed", "installed_by_persona"]);

function collectWorldContributions(
  rawContributions: ReadonlyArray<{ id: string; from?: string; data: unknown; code?: unknown }>,
  client: WorldProcess,
  mounts: AsyncDisposableStack,
) {
  const worldsById = new Map<string, RegisteredWorldPluginEntry>();
  const local = new Map<string, LocalWorld>();
  const homes: RegisteredWorldPluginEntry[] = [];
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
    const binding = source(req => client.ownerRequest({ world: safeWorldId }, req));
    if (binding === undefined) continue;
    const { moduleUrl, residence, settings, contact, media, dispose } = binding;
    if (dispose) mounts.defer(dispose);
    const url = new URL(moduleUrl);
    if (url.protocol !== "file:") throw Error("Expected an installed World module: " + safeWorldId);
    if (residence) {
      // A home can receive private checkpoints. Check the installed entry, not data.packageName.
      const main = fs.realpathSync(url);
      const dir = path.dirname(path.dirname(main));
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
      const table = JSON.parse(fs.readFileSync(path.join(dir, "ifaces.json"), "utf8"));
      const declared = entry.from && table.modules?.[entry.from]?.contributes?.["UseEmaPlugin.worlds"];
      if (pkg.name !== `@penguinharness/ema-world-room-${safeWorldId}` || path.resolve(dir, pkg.main) !== main ||
          !Array.isArray(declared) || !declared.some(item => item.id === entry.id && item.worldId === safeWorldId))
        throw Error("Invalid residence installation: " + safeWorldId);
    }
    const installed: RegisteredWorldPluginEntry = {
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
    };
    worldsById.set(safeWorldId, installed);
    if (settings || contact || media) local.set(safeWorldId, { settings, contact, media });
    if (residence) homes.push(installed);
  }
  // Never assign a private archive by contribution order. Other Worlds can still run.
  if (homes.length > 1) for (const home of homes) worldsById.delete(home.worldId);
  // The registry and child receive only data. No callbacks or account state cross IPC.
  if (local.size) {
    client.local = id => worldsById.has(id) ? local.get(id) : undefined;
    mounts.defer(() => local.clear());
  }
  return { entries: worldsById, home: homes.length === 1 ? homes[0] : undefined };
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
        title: "EMA Service",
        titleZh: "EMA 服务",
        descriptionZh: "管理 EMA 伙伴、记忆和世界接入。无需安装工坊即可运行伙伴。",
        shortDescription: "Run companions, manage memory and connect Worlds without a workbench.",
        shortDescriptionZh: "运行伙伴、管理记忆并接入世界，无需安装工坊。",
        category: "learning-life",
        icon: "icon.png",
        preinstall: false,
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
  /** Installed by the host before setup, never by a chat request. */
  memory?: (id: string) => Memory;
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
    const mounts = new AsyncDisposableStack();
    const senses = createSenseRuntime(emaConfig.configPath);
    const runtime: UseEmaRoutesDeps = {
      dataRoot, configPath: emaConfig.configPath, worldClient: world,
      getTtsSynthesizer: senses.refreshSensesFromConfig,
    };
    const requestWorld = async (path: string, init: RequestInit, owner?: "actor") => {
      const request = new Request("http://world" + path, init);
      const res = owner
        ? await world.ownerRequest(owner, request)
        : await forwardWorld(request, new URL(request.url).pathname, runtime);
      const ack = await res.json() as { ok?: boolean; blocked?: boolean };
      if (!res.ok && !(ack?.ok === false && ack.blocked)) throw Error("World request failed");
      return ack;
    };
    const actors = new ActorHost(dataRoot, emaConfig, world.openScene, requestWorld, this.memory, world.releaseActor);
    runtime.actors = actors;
    const room = new RoomProcess(world, id => {
      const home = actors.residence;
      if (!home || !actors.canVisit?.(home.id)) return;
      return pairedRoom(id, actors, home.id === roomOrigin.world && home.code.chat
        ? (body, onMotion) => roomReceipt(body, runtime, onMotion) : undefined);
    });
    let stopping: Promise<void> | undefined;
    const stop = () => stopping ??= mounts.disposeAsync();
    try {
      const { entries, home } = collectWorldContributions(contributions.worlds ?? [], world, mounts);
      actors.local = world.local;
      if (home) {
        // Take executable code from the verified entry itself, not the contributor's return value.
        const { residence: code }: { residence: Residence } = await import(home.moduleUrl);
        if (typeof code?.Runtime !== "function") throw Error("Invalid residence: " + home.worldId);
        actors.residence = { id: home.worldId, code };
      }
      const worldPlugins = runtime.worldPlugins = [...entries.values()].map(
        ({ moduleUrl: _url, contributionId: _id, installation: _install, ...meta }) => meta,
      );
      this.worldPluginRegistry = {
        list: () => worldPlugins,
        get: id => worldPlugins.find(entry => entry.worldId === id),
      };
      const byId = collectPersonaContributions(contributions.personas ?? []);
      const builtinPersonas = runtime.builtinPersonas = [...byId.values()];
      this.personaRegistry = {
        list: () => builtinPersonas,
        get: id => byId.get(id),
      };

      const mediaScratchpad = new EmaMediaScratchpad({
        dir: path.join(emaConfig.world.dataDir, "media-scratchpad"),
        getAudioTranscriber: senses.getSttTranscriber,
      });
      mounts.defer(() => mediaScratchpad.dispose());
      mounts.defer(retainBudgetLedgers());
      mounts.defer(() => world.dispose());
      const companion = createCompanionRuntime({
        actors,
        dataRoot, emaConfig, worldClient: world, mediaScratchpad,
      });
      // Drain all clients while World IPC, accounting and the media store are still live.
      mounts.defer(async () => {
        const results = await Promise.allSettled([room, actors, companion].map(async client => client.dispose()));
        const failed = results.find(result => result.status === "rejected");
        if (failed) throw failed.reason;
      });
      registerHubCognitiveRoutes(world, { companion, senses, actors });
      registerHubMemoryAndMemoRoutes(world, companion);
      await world.start({
        dataRoot, configPath: emaConfig.configPath, entries: [...entries.values()], residence: home?.worldId,
      }, companion);
      // Older installations of the original residence predate viewer declarations.
      const viewer = actors.residence?.code.viewer ?? (home?.worldId === roomOrigin.world
        ? { id: "ema-world-room.host", from: "EmaRoomPlugin" } : undefined);
      for (const { id, from, code } of contributions.rooms ?? []) {
        if (typeof code !== "function") continue;
        const paired = !!viewer?.id && !!viewer.from && id === viewer.id && from === viewer.from;
        if (paired) actors.canVisit = room.matches;
        mounts.defer((code as BindRoom)(paired ? room.start : room.remote));
      }
      this.routes = createUseEmaRoutes(runtime);
      this.mcp = actors.mcp.routes(readCalls(this.runningTools));
      actors.mcpUrl = () => {
        const { host, port } = this.paths;
        // On loopback Penguin reserves 127.0.0.1 for previews, not App APIs.
        const loopback = host === "::1" || host === "::" ? "[::1]" : "localhost";
        return port ? `http://${loopback}:${port}/api/ema/mcp` : undefined;
      };
      actors.mounted = id => world.mounted.has(id);
      this.teacher = teacherCommand(runtime, actors, this.usage, companion.dreamStatus);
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
  WorldContact,
  WorldSettings,
  WorldSource,
  RoomLaunch,
} from "./world-contract.js";
export { createUseEmaRoutes } from "./routes.js";
export { ACTOR_EVENTS as actorEvents } from "@prism-shadow/ema-cognition/context-perception.js";
export { defaultMemory, localMemory, noMemory } from "./services/session-memory.js";
export type { Memory, MemoryInput, MemoryLine, MemoryTurn } from "./services/session-memory.js";
export type { UseEmaRoutesDeps } from "./routes.js";
export * from "./module.js";

const plugin: Plugin = { modules: [UseEmaPlugin] };
export default plugin;
