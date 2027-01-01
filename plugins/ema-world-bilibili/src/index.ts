/**
 * @penguinharness/ema-world-bilibili — Official Bilibili horizontal World plugin.
 *
 * Contributes to `UseEmaPlugin.worlds` (`worldId: "bilibili"`) so `@penguinharness/use-ema`
 * mounts `/world/bilibili/*` in the World child's `SharedWorldHub` using zero-dependency
 * native Node 24 Chrome DevTools Protocol (no npm / Playwright required at install time).
 */

import path from "node:path";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import type { WorldSettings } from "@prism-shadow/ema-world/settings.js";
import type { EmaWorld, SqliteWorldStore } from "@prism-shadow/ema-world";
import { BilibiliWorld } from "./world.js";
import { media } from "./media.js";

import { bilibiliTargets, settings } from "./config.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-bilibili";
export const WORLD_ID = "bilibili";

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
        configFields: [
          { key: "rooms", label: "直播间 ID 列表", type: "text", placeholder: "123456, 789012" },
          { key: "videoTargets", label: "关注视频 BV 号", type: "text", placeholder: "BV1xx411c7mD" },
          { key: "dmTargets", label: "私信会话 UID", type: "text", placeholder: "10001" },
        ],
      },
    ],
  },
})
export class EmaWorldBilibiliPlugin {
  @Bind("ema-world-bilibili.world") world = () => ({ moduleUrl: import.meta.url, settings, media });
}

export const createWorld = <C extends WorldSettings>(deps: {
  config: C;
  store: SqliteWorldStore;
  dbPath: string;
}): EmaWorld => {
  const bili = bilibiliTargets(deps.config);
  const hasPollTargets =
    (bili.rooms?.length ?? 0) > 0 ||
    (bili.videoTargets?.length ?? 0) > 0 ||
    (bili.dmTargets?.length ?? 0) > 0;
  return new BilibiliWorld({
    rooms: bili.rooms,
    videoTargets: bili.videoTargets,
    dmTargets: bili.dmTargets,
    userDataDir: path.join(deps.config.world.dataDir, "bilibili-profile"),
    passive: !hasPollTargets,
    dbPath: deps.dbPath,
  });
};

export * from "./cdp-browser.js";
export * from "./cli.js";
export * from "./world.js";

const plugin: Plugin = { modules: [EmaWorldBilibiliPlugin] };
export default plugin;
