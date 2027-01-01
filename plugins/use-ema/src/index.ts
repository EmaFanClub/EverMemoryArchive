/**
 * @penguinharness/use-ema — Penguin service for EverMemoryArchive (EMA).
 *
 * Contributes:
 * - `PluginConfigProvider.groups` for the optional Studio voice service;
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
import type { CliCommandCode } from "@prismshadow/penguin-core/cli";
import { startEma, type Ema } from "@prism-shadow/EverMemoryArchive/main";
import { assertSafeId } from "@prism-shadow/ema-core/config.js";
import type { Memory } from "@prism-shadow/ema-actor/memory.js";
import { teacherCommand } from "./teacher.js";
import { createUseEmaRoutes } from "./routes.js";
import { service } from "./service.js";
import { readCalls } from "./services/penguin-tools.js";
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

export const USE_EMA_PACKAGE = service.name;
export const USE_EMA_API_PREFIX = service.mount;

/** The server writes its actual port here once listening, including ephemeral ports. */
@Interface()
export abstract class PenguinConfig {
  abstract root: string;
  abstract host: string;
  abstract port: number;
}

@Interface()
export abstract class PenguinPluginConfig {
  abstract get(name: string): Record<string, unknown>;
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
const RESERVED_WORLD_IDS = new Set(["channel", "routes", "data_dir", "bindings"]);

async function collectWorldContributions(
  contributions: ClassCtx["contributions"],
  request: (owner: { world: string }, req: Request) => Promise<Response>,
  mounts: AsyncDisposableStack,
) {
  const worldsById = new Map<string, RegisteredWorldPluginEntry>();
  const local = new Map<string, LocalWorld>();
  const homes: RegisteredWorldPluginEntry[] = [];
  for (const entry of contributions.worlds ?? []) {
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
    const binding = source(req => request({ world: safeWorldId }, req));
    if (binding === undefined) continue;
    const { moduleUrl, residence, options, contact, media, dispose } = binding;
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
      options,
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
    };
    worldsById.set(safeWorldId, installed);
    if (contact || media) local.set(safeWorldId, { contact, media });
    if (residence) homes.push(installed);
  }
  // Never assign a private archive by contribution order. Other Worlds can still run.
  let residence: { id: string; code: Residence } | undefined;
  if (homes.length === 1) {
    const [home] = homes;
    // Take executable code from the verified installation, not the contributor's return value.
    const { residence: code }: { residence: Residence } = await import(home.moduleUrl);
    if (typeof code?.Runtime !== "function") throw Error("Invalid residence: " + home.worldId);
    residence = { id: home.worldId, code };
  } else for (const home of homes) {
    worldsById.delete(home.worldId);
    local.delete(home.worldId);
  }

  // Installed HD0 versions predating viewer declarations paired only this Room contribution.
  const viewer = residence?.code.viewer ?? (residence?.id === "hd0"
    ? { id: "ema-world-room.host", from: "EmaRoomPlugin" } : undefined);
  const rooms: { bind: BindRoom; paired: boolean }[] = [];
  for (const { id, from, code } of contributions.rooms ?? []) {
    if (typeof code !== "function") continue;
    const paired = !!viewer?.id && !!viewer.from && id === viewer.id && from === viewer.from;
    rooms.push({ bind: code as BindRoom, paired });
  }

  // Only the data in worlds crosses IPC; keep capabilities on the installed host.
  if (local.size) mounts.defer(() => local.clear());
  return { worlds: [...worldsById.values()], local: local.size ? (id: string) => local.get(id) : undefined, residence, rooms };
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
    const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : safeId;
    byId.set(safeId, {
      contributionId: entry.id,
      personaId: safeId,
      name,
      displayName: typeof data.displayName === "string" && data.displayName.trim() ? data.displayName.trim() : name,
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
    "PluginConfigProvider.groups": [
      {
        id: "use-ema",
        title: "EMA",
        properties: {
          channels: {
            type: "list",
            title: "Penguin channels",
            titleZh: "Penguin 频道",
            description: "One channel ID per line. Reload EMA to apply.",
            descriptionZh: "每行一个频道 ID，重载 EMA 后生效。",
          },
          minimaxApiKey: {
            type: "secret",
            title: "MiniMax API key",
            titleZh: "MiniMax 语音密钥",
            description: "For on-demand playback. Choose each companion’s voice in Studio.",
            descriptionZh: "用于点播。可在工坊为每位伙伴选择音色。",
          },
          ttsModel: { type: "string", title: "Speech model", titleZh: "合成模型", default: "speech-2.8-hd" },
          ttsVoiceId: { type: "string", title: "Default voice ID", titleZh: "默认音色 ID" },
          ttsTimberWeights: { type: "list", title: "Mix voices (ID:weight, 1–100)", titleZh: "混音（每行 音色ID:权重，1–100）", maxItems: 4, default: [] },
          ttsSpeed: { type: "number", title: "Speed", titleZh: "语速", minimum: 0.5, maximum: 2, default: 1.02 },
          ttsPitch: { type: "number", title: "Pitch (−12 to 12)", titleZh: "音调（−12 至 12）", maximum: 12, default: 0 },
          ttsVolume: { type: "number", title: "Volume", titleZh: "音量（大于零）", maximum: 10, default: 1 },
          ttsMaxChars: { type: "number", title: "Character limit", titleZh: "合成字数上限", minimum: 1, maximum: 2000, default: 500 },
          ttsAllowOfficialTags: { type: "boolean", title: "Allow MiniMax speech tags", titleZh: "允许 MiniMax 语音标签", default: true },
          qqVoiceEnabled: { type: "boolean", title: "Allow QQ to synthesize speech via MiniMax", titleZh: "允许 QQ 使用 MiniMax 合成语音（可能产生费用）", default: false },
          sttEnabled: { type: "boolean", title: "Send incoming audio for transcription", titleZh: "自动上传收到的音频进行转写（可能产生费用）", default: false },
          sttBaseUrl: { type: "string", title: "Transcription URL (OpenAI-compatible HTTPS)", titleZh: "转写地址（兼容 OpenAI 的 HTTPS 服务）" },
          sttApiKey: { type: "secret", title: "Transcription API key", titleZh: "转写密钥" },
          sttModel: { type: "string", title: "Transcription model", titleZh: "转写模型", default: "whisper-1" },
          sttLanguage: { type: "string", title: "Audio language", titleZh: "音频语言" },
          sttTimeoutMs: { type: "number", title: "Transcription timeout (ms)", titleZh: "转写超时（毫秒）", minimum: 2000, maximum: 60000, default: 15000 },
          sttMaxDurationSec: { type: "number", title: "Maximum duration (s)", titleZh: "转写时长上限（秒）", minimum: 5, maximum: 120, default: 60 },
        },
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
  @Use() private readonly pluginConfig!: PenguinPluginConfig;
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
  private world?: Ema["worldClient"];

  handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): boolean {
    return this.world?.handleUpgrade(req, socket, head) ?? false;
  }

  async setup({ contributions, effect }: ClassCtx) {
    let emaDataDir: string | undefined;
    try {
      const resolved = await this.appData?.dataPaths(DEFAULT_PENGUIN_PROJECT_ID, EMA_APP_ID);
      if (typeof resolved?.dataDir === "string" && resolved.dataDir.trim()) emaDataDir = resolved.dataDir;
    } catch {
      // Before default_project is available, EMA resolves the standard path under dataRoot.
    }

    const byId = collectPersonaContributions(contributions.personas ?? []);
    const { channels } = this.pluginConfig.get("use-ema");
    await startEma({
      dataRoot: this.paths.root,
      emaDataDir,
      channels: Array.isArray(channels) ? channels.filter((id): id is string =>
        typeof id === "string" && !!id.trim() && id.trim() !== "default_channel") : [],
      getVoiceSettings: () => this.pluginConfig.get("use-ema"),
      memory: this.memory,
      worldEntry: new URL("../dist/world-main.js", import.meta.url),
      personas: [...byId.values()],
      installWorlds: (request, mounts) => collectWorldContributions(contributions, request, mounts),
      mcpUrl: () => {
        const { host, port } = this.paths;
        // On loopback Penguin reserves 127.0.0.1 for previews, not App APIs.
        const loopback = host === "::1" || host === "::" ? "[::1]" : "localhost";
        return port ? `http://${loopback}:${port}/api/ema/mcp` : undefined;
      },
      mount: app => {
        this.worldPluginRegistry = {
          list: () => app.worldPlugins,
          get: id => app.worldPlugins.find(entry => entry.worldId === id),
        };
        this.personaRegistry = {
          list: () => app.builtinPersonas,
          get: id => byId.get(id),
        };
        this.routes = createUseEmaRoutes(app);
        this.mcp = app.actors.mcp.routes(readCalls(this.runningTools));
        this.teacher = teacherCommand(app, this.usage);
        effect(app.stop);
        this.world = app.worldClient;
        return () => {
          if (this.world === app.worldClient) this.world = undefined;
        };
      },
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
  EmaWorldContribution,
  EmaWorldFactory,
  EmaWorldFactoryDeps,
  EmaWorldPluginRegistrySlots,
  RegisteredWorldPluginEntry,
  WorldContact,
  WorldSource,
  RoomLaunch,
} from "./world-contract.js";
export { createUseEmaRoutes } from "./routes.js";
export { ACTOR_EVENTS as actorEvents } from "@prism-shadow/ema-cognition/context-perception.js";
export {
  defaultMemory, localMemory, noMemory, type Memory, type MemoryInput, type MemoryLine,
  type MemoryTurn,
} from "@prism-shadow/ema-actor/memory.js";
export type { UseEmaRoutesDeps } from "./routes.js";
export * from "./module.js";

const plugin: Plugin = { modules: [UseEmaPlugin] };
export default plugin;
