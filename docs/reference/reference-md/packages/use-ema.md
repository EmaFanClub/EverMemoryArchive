# @penguinharness/use-ema

在 Penguin 中运行 EMA 工坊和角色，管理世界服务（World）与房间界面（Room）两个子进程。

## 职责与边界

UseEmaPlugin 收集角色卡和世界适配器，把来信交给对应角色。宿主启动 World，访客打开房间时再按需启动 Room。 [查看运行路径](../boot.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) | `./dist/index.js` |
| `./module` | [src/module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L1) | `./dist/module.js` |
| `./persona-contract` | [src/persona-contract.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L1) | `./dist/persona-contract.js` |
| `./world-contract` | [src/world-contract.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1) | `./dist/world-contract.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [UseEmaPlugin](../modules/UseEmaPlugin.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [PluginCliCommandsProvider.commands](../slots/PluginCliCommandsProvider.commands.md) · [PluginLibraryModule.skills](../slots/PluginLibraryModule.skills.md) · [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) · [HttpModule.routes](../slots/HttpModule.routes.md) |

接收扩展：[UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md) · [UseEmaPlugin.rooms](../slots/UseEmaPlugin.rooms.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md)

## 相关接口

[PenguinConfig](../interfaces/PenguinConfig.md) · [PenguinRunningTools](../interfaces/PenguinRunningTools.md) · [PenguinAppData](../interfaces/PenguinAppData.md) · [PenguinSetupUsage](../interfaces/PenguinSetupUsage.md) · [EmaPersonaRegistry](../interfaces/EmaPersonaRegistry.md) · [EmaPersonaRegistrySlots](../interfaces/EmaPersonaRegistrySlots.md) · [EmaPersonaCardContribution](../interfaces/EmaPersonaCardContribution.md) · [EmaPersonaCardBundle](../interfaces/EmaPersonaCardBundle.md) · [EmaWorldPluginRegistry](../interfaces/EmaWorldPluginRegistry.md) · [EmaWorldPluginRegistrySlots](../interfaces/EmaWorldPluginRegistrySlots.md) · [EmaWorldContribution](../interfaces/EmaWorldContribution.md) · [EmaWorldFactoryDeps](../interfaces/EmaWorldFactoryDeps.md) · [EmaWorldCompanionDispatchRequest](../interfaces/EmaWorldCompanionDispatchRequest.md) · [EmaWorldCompanionDispatchResult](../interfaces/EmaWorldCompanionDispatchResult.md) · [EmaWorldMediaEnrichRequest](../interfaces/EmaWorldMediaEnrichRequest.md) · [WorldCalls](../interfaces/WorldCalls.md) · [HostCalls](../interfaces/HostCalls.md) · [ActorStatus](../interfaces/ActorStatus.md) · [ActorTool](../interfaces/ActorTool.md) · [PostInput](../interfaces/PostInput.md) · [ActInput](../interfaces/ActInput.md) · [Choice](../interfaces/Choice.md) · [RecallInput](../interfaces/RecallInput.md) · [OpenScene](../interfaces/OpenScene.md) · [PersonaChatSession](../interfaces/PersonaChatSession.md) · [PersonaChatMessage](../interfaces/PersonaChatMessage.md) · [CompanionRuntime](../interfaces/CompanionRuntime.md) · [CompanionRuntimeDeps](../interfaces/CompanionRuntimeDeps.md)

## 工作区关系

依赖：[ema](ema.md)

依赖本包的工作区包：—
