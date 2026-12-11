/**
 * @penguinharness/ema-persona-sakana — Built-in EMA character card plugin for 大肥鱼 (`sakana-kawaii`).
 *
 * Contributes the character card to `UseEmaPlugin.personas` so `@penguinharness/use-ema`
 * discovers and serves 大肥鱼 automatically without copying package assets until mutated.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";

export const PACKAGE_NAME = "@penguinharness/ema-persona-sakana";
export const PERSONA_ID = "sakana-kawaii";

export function resolveSakanaPersonaDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../persona");
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-persona-sakana.card",
        title: "EMA Persona · Sakana",
        titleZh: "EMA 角色卡 · 大肥鱼",
        descriptionZh: "EMA 内置角色卡：大肥鱼（温软乖巧版 / 深海蓝鲸少女），通过 contribution 自动注册到 EMA 伴侣工坊。",
        shortDescription: "Built-in EMA companion character card: Sakana (大肥鱼).",
        shortDescriptionZh: "EMA 内置角色卡：大肥鱼（温软乖巧版）。",
        category: "learning-life",
        icon: "avatar.png",
        preinstall: false,
      },
    ],
    "UseEmaPlugin.personas": [
      {
        id: "ema-persona-sakana.persona",
        personaId: "sakana-kawaii",
        name: "大肥鱼",
        displayName: "大肥鱼 (鱼鱼)",
        description: "深海蓝鲸亚人少女，安静懂事、温软乖巧的终身数字陪伴伙伴。",
        packageName: "@penguinharness/ema-persona-sakana",
      },
    ],
    "EmaBetaPlugin.personas": [
      {
        id: "ema-persona-sakana.beta.persona",
        personaId: "sakana-kawaii",
        name: "大肥鱼",
        displayName: "大肥鱼 (鱼鱼)",
        description: "深海蓝鲸亚人少女，安静懂事、温软乖巧的终身数字陪伴伙伴。",
        packageName: "@penguinharness/ema-persona-sakana",
      },
    ],
  },
})
export class EmaPersonaSakanaPlugin {
  @Bind("ema-persona-sakana.persona") persona = () => ({
    personaDir: resolveSakanaPersonaDir(),
    packageName: PACKAGE_NAME,
  });
  @Bind("ema-persona-sakana.beta.persona") betaPersona = () => ({
    personaDir: resolveSakanaPersonaDir(),
    packageName: PACKAGE_NAME,
  });
}

const plugin: Plugin = { modules: [EmaPersonaSakanaPlugin] };
export default plugin;
