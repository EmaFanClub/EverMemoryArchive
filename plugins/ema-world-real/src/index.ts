import { Bind, Interface, Module, Use } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import { EmaWorld, type Disposable, type EmaCtx } from "@prism-shadow/ema-world/interfaces.js";
import { settings, type Settings } from "./sources.js";
import type { Hono } from "hono";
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
  interact(): Disposable {
    throw Error("Request access from a registered World. No chat or actor route.");
  }
}
export function createWorld({ options }: { options: Settings }) {
  return new RealWorld(new RealityBroker({ config: options }));
}

@Interface()
export abstract class PenguinPluginConfig {
  abstract get(name: string): Record<string, unknown>;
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
      },
    ],
    "PluginConfigProvider.groups": [
      {
        id: "ema-world-real",
        title: "EMA · Real World",
        titleZh: "EMA · 现实世界",
        properties: {
          zone: {
            type: "string", title: "Time zone", titleZh: "时区",
            description: "IANA name, e.g. Asia/Shanghai. Blank uses server time.",
            descriptionZh: "例如 Asia/Shanghai。留空使用服务器时区。",
          },
          mode: {
            type: "enum", title: "Outdoor source", titleZh: "室外数据来源", default: "off",
            options: [
              { value: "off", title: "Off", titleZh: "关闭" },
              { value: "manual", title: "Manual (offline)", titleZh: "手动输入（离线）" },
              { value: "model", title: "City weather (Open-Meteo)", titleZh: "城市天气（Open-Meteo）" },
            ],
          },
          city: {
            type: "string", title: "City name", titleZh: "城市名",
            description: "For city weather, enter the city name and centre coordinates from the Real World workbench.",
            descriptionZh: "城市天气须填写城市名和中心经纬度，可在「现实世界」工坊查询。请勿填写住址。",
          },
          lat: { type: "number", title: "City latitude (−90…90)", titleZh: "城市中心纬度（−90 到 90）", maximum: 90 },
          lon: { type: "number", title: "City longitude (−180…180)", titleZh: "城市中心经度（−180 到 180）", maximum: 180 },
          condition: {
            type: "enum", title: "Manual weather", titleZh: "手动天气", default: "clear",
            options: [
              { value: "clear", title: "Clear", titleZh: "晴" },
              { value: "cloudy", title: "Cloudy", titleZh: "多云" },
              { value: "fog", title: "Fog", titleZh: "雾" },
              { value: "rain", title: "Rain", titleZh: "雨" },
              { value: "snow", title: "Snow", titleZh: "雪" },
              { value: "storm", title: "Storm", titleZh: "雷雨" },
            ],
          },
          temperature: { type: "number", title: "Manual °C (−90…65)", titleZh: "手动气温（−90 到 65 °C）", maximum: 65, default: 22 },
          humidity: { type: "number", title: "Manual RH (%)", titleZh: "手动相对湿度（%）", minimum: 0, maximum: 100, default: 55 },
        },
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
        description: "只读环境桥。在 Penguin 插件设置中配置来源，在 EMA 工坊的「世界」审批。",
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
  @Use() private readonly pluginConfig!: PenguinPluginConfig;

  @Bind("ema-real-world.world") world = () => {
    const values = this.pluginConfig.get("ema-world-real");
    try {
      const options = settings(values);
      return { moduleUrl: import.meta.url, options };
    } catch {
      console.warn("现实世界未启用，请检查 Penguin 插件设置的时区、来源和城市中心。");
      return undefined;
    }
  };

  @Bind("EmaRealityRoutes.routes") routes!: Hono;
  setup() {
    this.routes = ownerRoutes();
  }
}
const plugin: Plugin = { modules: [EmaRealWorldPlugin] };
export default plugin;
