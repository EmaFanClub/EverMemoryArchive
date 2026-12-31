import { Module, type Plugin } from "@prismshadow/penguin-core/plugin";

// The workbench belongs to Studio. The installed EMA host keeps its own
// authenticated API, Teacher commands, project data and background workers.
@Module({
  contributes: {
    "PluginLibraryModule.deps": [
      {
        id: "ema-studio.deps",
        deps: [{ package: "@penguinharness/use-ema" }],
      },
    ],
    "PluginLibraryModule.cards": [
      {
        id: "ema-studio.card",
        title: "EMA Studio",
        titleZh: "EMA 伴侣工坊",
        descriptionZh: "创建和管理 EMA 伙伴，编辑设定、进行训练、聊天，查看记忆和已连接的世界。",
        shortDescription: "Create, train and chat with EMA companions.",
        shortDescriptionZh: "创建、训练和陪伴 EMA 伙伴。",
        category: "learning-life",
        icon: "workbenches/ema/ui/icon.svg",
        preinstall: false,
        onboarding: "ema",
      },
    ],
    "PluginLibraryModule.workbenches": [
      {
        id: "ema-studio.workbench.ema",
        name: "ema",
        path: "workbenches/ema",
      },
    ],
  },
})
export class EmaStudioPlugin {}

const plugin: Plugin = { modules: [EmaStudioPlugin] };
export default plugin;
