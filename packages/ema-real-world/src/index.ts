import path from "node:path";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin, ClassCtx } from "@prismshadow/penguin-core/plugin";
import {
  EmaWorld,
  type EmaCtx,
  type EmaGlobalConfig,
  type Disposable,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import { Hono } from "hono";
import { RealityBroker } from "./broker.js";
import { ownerRoutes } from "./admin.js";

export const PACKAGE_NAME = "@penguinharness/ema-real-world";
export const WORLD_ID = "real";
export type { RealityPort, Frame } from "./broker.js";
export type { Environment, Scope } from "./sources.js";
export class RealWorld extends EmaWorld {
  #broker: RealityBroker;
  constructor(broker: RealityBroker) {
    super();
    this.#broker = broker;
  }
  start(ctx: EmaCtx): Disposable {
    if (!ctx.access) throw Error("请更新 EMA 宿主以启用 World 权限。");
    return this.#broker.attach(ctx.access);
  }
  interact(): Disposable {
    throw Error("Request access from a registered World. No chat or actor route.");
  }
}
@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-real-world.card",
        title: "EMA · Real World",
        titleZh: "EMA · 现实世界",
        shortDescription: "Scoped, read-only local time and weather for EMA worlds.",
        shortDescriptionZh: "按世界审批时间、天气与室外温湿度。默认不共享。",
        category: "learning-life",
        preinstall: false,
        onboarding: "ema-real-world",
      },
    ],
    "PluginLibraryModule.workbenches": [
      { id: "ema-real-world.workbench", name: "ema-real-world", path: "workbenches/real-world" },
    ],
    "HttpModule.routes": [
      {
        id: "EmaRealityRoutes.routes",
        prefix: "/api/plugins/@penguinharness/ema-real-world",
        auth: "user",
        order: 69,
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-real-world.world",
        worldId: "real",
        displayName: "现实世界",
        packageName: "@penguinharness/ema-real-world",
        description: "只读环境桥。在「现实世界」配置来源，在 EMA 工坊的「世界」审批。",
        capabilities: {},
        operations: [
          { scope: "time", label: "日期与时间", kind: "read", persistent: true },
          { scope: "weather", label: "天气状况", kind: "read", persistent: true },
          { scope: "outdoor", label: "室外温湿度", kind: "read" },
        ],
      },
    ],
  },
})
export class EmaRealWorldPlugin {
  #broker?: RealityBroker;
  @Bind("EmaRealityRoutes.routes") routes!: Hono;
  @Bind("ema-real-world.world") world = (deps: { config: EmaGlobalConfig }): EmaWorld => {
    const file = path.join(deps.config.world.dataDir, "real-world", "settings.json");
    this.#broker ??= new RealityBroker({ file });
    return new RealWorld(this.#broker);
  };
  setup({ effect }: ClassCtx) {
    // The factory is resolved by use-ema, not a global singleton. A missing
    // host never causes a fallback to another user's data or global config.
    this.routes = new Hono();
    this.routes.all("*", (c) =>
      this.#broker
        ? ownerRoutes(this.#broker).fetch(c.req.raw)
        : c.json({ error: "请先启用 EMA 工坊与现实世界插件。" }, 503),
    );
    effect(() => {
      this.#broker?.dispose();
      this.#broker = undefined;
    });
  }
}
const plugin: Plugin = { modules: [EmaRealWorldPlugin] };
export default plugin;
