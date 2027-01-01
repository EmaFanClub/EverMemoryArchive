import { Bind, Interface, Module, Use, type Plugin } from "@prismshadow/penguin-core/plugin";
import { Hono } from "hono";
import { VrcWorld } from "./vrc.js";
import { createVrcDesktop } from "./vrc-desktop.js";

export { VRC_WORLD_ID as WORLD_ID } from "./vrc.js";
export const PACKAGE_NAME = "@penguinharness/ema-world-vrc";

@Interface()
export abstract class PenguinPluginConfig {
  abstract get(name: string): Record<string, unknown>;
}

export function createWorld({ options }: { options?: { agentId?: string } }) {
  return new VrcWorld(options?.agentId ?? "");
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-vrc.card",
        title: "EMA World · VRChat",
        titleZh: "EMA 世界 · VRChat",
        shortDescription: "Open a VRChat desktop window on this computer after confirmation.",
        shortDescriptionZh: "经本人确认后，在本机打开 VRChat 桌面窗口。不自动登录或进房。",
        category: "learning-life",
        preinstall: false,
      },
    ],
    "PluginConfigProvider.groups": [
      {
        id: "ema-world-vrc",
        title: "EMA · VRChat",
        properties: {
          agentId: {
            type: "string",
            title: "Companion agent ID",
            titleZh: "伙伴的 Agent ID",
            description: "Leave blank to keep only the local desktop action.",
            descriptionZh: "仅此伙伴可请求回家。留空只保留本人确认的本机桌面入口。",
          },
        },
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-vrc.world",
        worldId: "vrc",
        displayName: "VRChat",
        packageName: "@penguinharness/ema-world-vrc",
        description: "本地 Profile 1，由操作者启动；不自动登录或进房。",
      },
    ],
    "HttpModule.routes": [
      {
        id: "EmaVrcRoutes.routes",
        prefix: "/api/plugins/@penguinharness/ema-world-vrc",
        auth: "user",
        order: 69,
      },
    ],
  },
})
export class EmaWorldVrcPlugin {
  @Use() private readonly pluginConfig!: PenguinPluginConfig;

  @Bind("ema-world-vrc.world")
  world = () => {
    const { agentId } = this.pluginConfig.get("ema-world-vrc");
    if (typeof agentId !== "string" || !agentId.trim()) return;
    return { moduleUrl: import.meta.url, options: { agentId: agentId.trim() } };
  };

  @Bind("EmaVrcRoutes.routes") routes!: Hono;
  setup() {
    // Keep local approval on Penguin's user route, never on the World router.
    const desktop = createVrcDesktop();
    this.routes = new Hono();
    this.routes.all("/desktop/vrc", c => desktop(c.req.raw));
  }
}

const plugin: Plugin = { modules: [EmaWorldVrcPlugin] };
export default plugin;
