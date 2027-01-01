/**
 * @penguinharness/ema-world-web — Official Web Chatroom horizontal World plugin.
 *
 * Contributes to `UseEmaPlugin.worlds` (`worldId: "web"`) so `@penguinharness/use-ema`
 * mounts `/world/web/*` in the World child's `SharedWorldHub`.
 */

import fs from "node:fs";
import path from "node:path";
import { Bind, Interface, Module, Use } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import type { EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import type { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";
import type { WebWorldOptions } from "./types.js";
import { WebWorld } from "./world.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-web";
export const WORLD_ID = "web";

type WebConfig = {
  personasDir: string;
  pinnedPersonaId?: string;
};

function resolvePrimaryCompanionInfo(cfg: WebConfig): { id: string; name: string } {
  const { pinnedPersonaId } = cfg;
  let companionId = pinnedPersonaId || "companion";
  let companionName = pinnedPersonaId || "EMA Companion";
  if (pinnedPersonaId) {
    const pkgPath = path.join(cfg.personasDir, pinnedPersonaId, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          fullName?: string;
          displayName?: string;
        };
        if (typeof pkg.fullName === "string" && pkg.fullName.trim()) {
          companionName = pkg.fullName.trim();
        } else if (typeof pkg.displayName === "string" && pkg.displayName.trim()) {
          companionName = pkg.displayName.trim();
        }
      } catch {
        // Ignore malformed package.json
      }
    }
  }
  return { id: companionId, name: companionName };
}

@Interface()
export abstract class PenguinPluginConfig {
  abstract get(name: string): Record<string, unknown>;
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-web.card",
        title: "EMA World · Web Room",
        titleZh: "EMA 世界 · Web 聊天室",
        descriptionZh:
          "Web 聊天室水平世界插件：提供本地共享网页聊天室与多伴侣公共房间，零外部依赖，开箱即用。",
        shortDescription: "Official Web Chatroom World plugin for EMA (shared browser rooms).",
        shortDescriptionZh: "官方 Web 聊天室世界插件（本地多伴侣房间）。",
        category: "learning-life",
        preinstall: false,
      },
    ],
    "PluginConfigProvider.groups": [
      {
        id: "ema-world-web",
        title: "EMA · Web",
        properties: {
          initialSessions: {
            type: "list",
            title: "Initial chatroom IDs",
            titleZh: "初始房间 ID",
            default: ["default"],
          },
        },
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-web.world",
        worldId: "web",
        displayName: "Web 房间",
        description: "本地共享网页聊天室与多角色公共房间。",
        packageName: "@penguinharness/ema-world-web",
        capabilities: {
          c2c: true,
          groupMention: true,
          media: true,
        },
      },
    ],
  },
})
export class EmaWorldWebPlugin {
  @Use() private readonly pluginConfig!: PenguinPluginConfig;

  @Bind("ema-world-web.world") world = () => {
    const { initialSessions } = this.pluginConfig.get("ema-world-web");
    const options: Record<string, unknown> = { initialSessions };
    return { moduleUrl: import.meta.url, options };
  };
}

export const createWorld = (deps: {
  config: WebConfig;
  options?: Pick<WebWorldOptions, "initialSessions">;
  store: SqliteWorldStore;
  dbPath: string;
}): EmaWorld => {
  const companion = resolvePrimaryCompanionInfo(deps.config);
  return new WebWorld({
    initialSessions: deps.options?.initialSessions ?? ["default"],
    companionId: companion.id,
    companionName: companion.name,
    dbPath: deps.dbPath,
    heartbeatIntervalMs: 0,
  });
};

export * from "./types.js";
export * from "./world.js";

const plugin: Plugin = { modules: [EmaWorldWebPlugin] };
export default plugin;
