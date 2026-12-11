/**
 * @penguinharness/ema-persona-aoi-rei — Built-in EMA character card plugin for 苍星怜 (`aoi_rei`).
 *
 * Contributes the character card to `UseEmaPlugin.personas` so `@penguinharness/use-ema`
 * discovers and serves 苍星怜 automatically without copying package assets until mutated.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";

export const PACKAGE_NAME = "@penguinharness/ema-persona-aoi-rei";
export const PERSONA_ID = "aoi_rei";

export function resolveAoiReiPersonaDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../persona");
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-persona-aoi-rei.card",
        title: "EMA Persona · Aoi Rei",
        titleZh: "EMA 角色卡 · 苍星怜",
        descriptionZh: "EMA 内置角色卡：苍星怜（安静陪伴、共同成长的终身 AI 伴侣），通过 contribution 自动注册到 EMA 伴侣工坊。",
        shortDescription: "Built-in EMA companion character card: Aoi Rei (苍星怜).",
        shortDescriptionZh: "EMA 内置角色卡：苍星怜。",
        category: "learning-life",
        icon: "avatar.png",
        preinstall: false,
      },
    ],
    "UseEmaPlugin.personas": [
      {
        id: "ema-persona-aoi-rei.persona",
        personaId: "aoi_rei",
        name: "苍星怜",
        displayName: "苍星怜",
        description: "安静陪伴、共同成长的终身 AI 伴侣。",
        packageName: "@penguinharness/ema-persona-aoi-rei",
      },
    ],
    "EmaBetaPlugin.personas": [
      {
        id: "ema-persona-aoi-rei.beta.persona",
        personaId: "aoi_rei",
        name: "苍星怜",
        displayName: "苍星怜",
        description: "安静陪伴、共同成长的终身 AI 伴侣。",
        packageName: "@penguinharness/ema-persona-aoi-rei",
      },
    ],
  },
})
export class EmaPersonaAoiReiPlugin {
  @Bind("ema-persona-aoi-rei.persona") persona = () => ({
    personaDir: resolveAoiReiPersonaDir(),
    packageName: PACKAGE_NAME,
  });
  @Bind("ema-persona-aoi-rei.beta.persona") betaPersona = () => ({
    personaDir: resolveAoiReiPersonaDir(),
    packageName: PACKAGE_NAME,
  });
}

const plugin: Plugin = { modules: [EmaPersonaAoiReiPlugin] };
export default plugin;
