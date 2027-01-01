/**
 * @penguinharness/ema-world-bilibili — Official Bilibili horizontal World plugin.
 *
 * Contributes to `UseEmaPlugin.worlds` (`worldId: "bilibili"`) so `@penguinharness/use-ema`
 * mounts `/world/bilibili/*` in the World child's `SharedWorldHub` using zero-dependency
 * native Node 24 Chrome DevTools Protocol (no npm / Playwright required at install time).
 */

import path from "node:path";
import { Bind, Interface, Module, Use } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import type { EmaWorld, SqliteWorldStore } from "@prism-shadow/ema-world";
import type { BilibiliWorldOptions } from "./types.js";
import { BilibiliWorld } from "./world.js";
import { media } from "./media.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-bilibili";
export const WORLD_ID = "bilibili";

@Interface()
export abstract class PenguinPluginConfig {
  abstract get(name: string): Record<string, unknown>;
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-bilibili.card",
        title: "EMA World · Bilibili",
        titleZh: "EMA 世界 · Bilibili 哔哩哔哩",
        descriptionZh:
          "Bilibili 水平世界插件：支持扫码登录与持久浏览器 Profile、刷推荐流、直播间弹幕、评论与私信互动，以及受双轨预算管理的看视频与听歌能力。",
        shortDescription:
          "Official Bilibili World plugin for EMA (QR login, feed, danmaku, multimodal video/audio).",
        shortDescriptionZh: "官方 Bilibili 世界插件（扫码登录 / 推荐流 / 弹幕 / 视听）。",
        category: "learning-life",
        preinstall: false,
      },
    ],
    "PluginConfigProvider.groups": [
      {
        id: "ema-world-bilibili",
        title: "EMA · Bilibili",
        properties: {
          rooms: { type: "list", title: "Live room IDs", titleZh: "直播间 ID", default: [] },
          videoTargets: { type: "list", title: "Video IDs", titleZh: "关注视频 BV 号", default: [] },
          dmTargets: { type: "list", title: "DM recipient UIDs", titleZh: "私信会话 UID", default: [] },
        },
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-bilibili.world",
        worldId: "bilibili",
        displayName: "Bilibili 哔哩哔哩",
        description:
          "连接 B 站推荐流、直播间弹幕、视频评论与私信，并支持扫码登录及看视频关键帧 / 听歌切片。",
        packageName: "@penguinharness/ema-world-bilibili",
        capabilities: {
          c2c: true,
          media: true,
          voice: true,
        },
      },
    ],
  },
})
export class EmaWorldBilibiliPlugin {
  @Use() private readonly pluginConfig!: PenguinPluginConfig;

  @Bind("ema-world-bilibili.world") world = () => {
    const { rooms, videoTargets, dmTargets } = this.pluginConfig.get("ema-world-bilibili");
    const options: Record<string, unknown> = { rooms, videoTargets, dmTargets };
    return { moduleUrl: import.meta.url, options, media };
  };
}

export const createWorld = (deps: {
  config: { world: { dataDir: string } };
  options?: Pick<BilibiliWorldOptions, "rooms" | "videoTargets" | "dmTargets">;
  store: SqliteWorldStore;
  dbPath: string;
}): EmaWorld => {
  const { rooms = [], videoTargets = [], dmTargets = [] } = deps.options ?? {};
  return new BilibiliWorld({
    rooms,
    videoTargets,
    dmTargets,
    userDataDir: path.join(deps.config.world.dataDir, "bilibili-profile"),
    passive: !rooms.length && !videoTargets.length && !dmTargets.length,
    dbPath: deps.dbPath,
  });
};

export * from "./cdp-browser.js";
export * from "./cli.js";
export * from "./world.js";

const plugin: Plugin = { modules: [EmaWorldBilibiliPlugin] };
export default plugin;
