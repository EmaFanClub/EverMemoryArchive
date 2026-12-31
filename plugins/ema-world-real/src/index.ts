import path from "node:path";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import { EmaWorld, type Disposable, type EmaCtx } from "@prism-shadow/ema-world/interfaces.js";
import type { WorldSettings } from "@prism-shadow/ema-world/settings.js";
import { Hono } from "hono";
import { RealityBroker } from "./broker.js";
import { ownerRoutes } from "./admin.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-real";
export const WORLD_ID = "real";
export type { Frame } from "./broker.js";
export type { Environment, Scope } from "./sources.js";
export class RealWorld extends EmaWorld {
  #broker: RealityBroker;
  constructor(broker: RealityBroker) {
    super();
    this.#broker = broker;
  }
  start(ctx: EmaCtx): Disposable {
    if (!ctx.access) throw Error("请更新 EMA 宿主以启用 World 权限。");
    const attached = this.#broker.attach(ctx.access);
    return { dispose: () => { attached.dispose(); this.dispose(); } };
  }
  dispose() { this.#broker.dispose(); }
  ownerRequest(request: Request) {
    return ownerRoutes(this.#broker).fetch(request);
  }
  interact(): Disposable {
    throw Error("Request access from a registered World. No chat or actor route.");
  }
}
export function createWorld({config}: {config: WorldSettings}) {
  const file = path.join(config.world.dataDir, "real-world", "settings.json");
  return new RealWorld(new RealityBroker({ file }));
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
        prefix: "/api/plugins/@penguinharness/ema-world-real",
        auth: "user",
        order: 69,
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-real-world.world",
        worldId: "real",
        displayName: "现实世界",
        packageName: "@penguinharness/ema-world-real",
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
  #owner?: (req: Request) => Promise<Response>;
  @Bind("EmaRealityRoutes.routes") routes!: Hono;
  @Bind("ema-real-world.world") world = (owner: (req: Request) => Promise<Response>) => {
    this.#owner = owner;
    return {
      moduleUrl: import.meta.url,
      dispose: () => { if (this.#owner === owner) this.#owner = undefined; },
    };
  };
  setup() {
    // Penguin authenticates the owner. This is never a /world/* route.
    this.routes = new Hono();
    this.routes.all("*", c => this.#owner?.(c.req.raw)
      ?? c.json({ error: "请先启用 EMA 工坊与现实世界插件。" }, 503));
  }
}
const plugin: Plugin = { modules: [EmaRealWorldPlugin] };
export default plugin;
