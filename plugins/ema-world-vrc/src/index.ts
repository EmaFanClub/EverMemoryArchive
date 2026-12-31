import { Bind, Module, type Plugin } from "@prismshadow/penguin-core/plugin";
import { Hono } from "hono";
import { VrcWorld } from "./vrc.js";
import { createVrcDesktop } from "./vrc-desktop.js";

export { VRC_WORLD_ID as WORLD_ID } from "./vrc.js";
export const PACKAGE_NAME = "@penguinharness/ema-world-vrc";

const companion = () => process.env.EMA_VRC_AGENT_ID?.trim();

// The World child inherits the operator's choice, never an ID from an HTTP request.
export function createWorld() {
  return new VrcWorld(companion() ?? "");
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
  @Bind("ema-world-vrc.world")
  world = () => companion() ? { moduleUrl: import.meta.url } : undefined;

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
