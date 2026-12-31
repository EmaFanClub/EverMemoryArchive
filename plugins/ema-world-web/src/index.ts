/**
 * @penguinharness/ema-world-web — Official Web Chatroom horizontal World plugin.
 *
 * Contributes to `UseEmaPlugin.worlds` (`worldId: "web"`) so `@penguinharness/use-ema`
 * mounts `/world/web/*` in the World child's `SharedWorldHub`.
 */

import fs from "node:fs";
import path from "node:path";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import type { EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import type { WorldSettings } from "@prism-shadow/ema-world/settings.js";
import type { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";
import { WebWorld } from "./world.js";

import { webSessions, settings } from "./config.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-web";
export const WORLD_ID = "web";

type WebConfig = WorldSettings & {
  personasDir: string;
  activities?: { personas: Record<string, unknown> };
};

function resolvePrimaryCompanionInfo(cfg: WebConfig): { id: string; name: string } {
  const pinnedPersonaId = Object.keys(cfg.activities?.personas || {})[0];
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
        configFields: [
          { key: "channelId", label: "频道 ID", type: "text", placeholder: "web:chatroom:default" },
          {
            key: "initialSessions",
            label: "初始房间列表",
            type: "text",
            placeholder: "default",
          },
        ],
      },
    ],
  },
})
export class EmaWorldWebPlugin {
  @Bind("ema-world-web.world") world = () => ({ moduleUrl: import.meta.url, settings });
}

export const createWorld = (deps: {
  config: WebConfig;
  store: SqliteWorldStore;
  dbPath: string;
}): EmaWorld => {
  const companion = resolvePrimaryCompanionInfo(deps.config);
  return new WebWorld({
    initialSessions: webSessions(deps.config),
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
