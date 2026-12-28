# UseEmaPlugin

`@Module` · [use-ema](../packages/use-ema.md) · [`UseEmaPlugin`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L254) · [`UseEmaPlugin.setup`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L270)

UseEmaPlugin 收集角色卡和世界适配器，把来信交给对应角色。宿主启动 World，访客打开房间时再按需启动 Room。

## 注入与提供

使用的接口（`@Use`）：[`paths`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L255) → [PenguinConfig](../interfaces/PenguinConfig.md) · [`runningTools`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L256) → [PenguinRunningTools](../interfaces/PenguinRunningTools.md) · [`appData`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L257) → [PenguinAppData](../interfaces/PenguinAppData.md) · [`usage`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L258) → [PenguinSetupUsage](../interfaces/PenguinSetupUsage.md)

提供的接口（`@Provide`）：[`personaRegistry`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L259) → [EmaPersonaRegistry](../interfaces/EmaPersonaRegistry.md) · [`worldPluginRegistry`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L260) → [EmaWorldPluginRegistry](../interfaces/EmaWorldPluginRegistry.md)

## 接收的扩展

| 槽 | 贡献模块 |
| --- | --- |
| [UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md) | [EmaPersonaAoiReiPlugin](EmaPersonaAoiReiPlugin.md) · [EmaPersonaSakanaPlugin](EmaPersonaSakanaPlugin.md) |
| [UseEmaPlugin.rooms](../slots/UseEmaPlugin.rooms.md) | [EmaRoomPlugin](EmaRoomPlugin.md) |
| [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) | [EmaWorldQQBotPlugin](EmaWorldQQBotPlugin.md) · [EmaWorldBilibiliPlugin](EmaWorldBilibiliPlugin.md) · [EmaWorldWebPlugin](EmaWorldWebPlugin.md) · [EmaRealWorldPlugin](EmaRealWorldPlugin.md) |

## 贡献与绑定

| 贡献槽 | ID | 绑定成员 |
| --- | --- | --- |
| [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) | `use-ema.card` | 声明数据 |
| [PluginCliCommandsProvider.commands](../slots/PluginCliCommandsProvider.commands.md) | `use-ema.cli.setup` | [@Bind · teacher](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L263) |
| [PluginLibraryModule.skills](../slots/PluginLibraryModule.skills.md) | `use-ema.skill.ema-teacher` | 声明数据 |
| [PluginLibraryModule.skills](../slots/PluginLibraryModule.skills.md) | `use-ema.skill.ema-world` | 声明数据 |
| [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) | `use-ema.workbench.ema` | 声明数据 |
| [HttpModule.routes](../slots/HttpModule.routes.md) | `UseEmaRoutes.mcp` | [@Bind · mcp](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L262) |
| [HttpModule.routes](../slots/HttpModule.routes.md) | `UseEmaRoutes.routes` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L261) |

## 继续阅读

[所属包](../packages/use-ema.md) · [运行路径](../boot.md) · [全部模块](index.md)
