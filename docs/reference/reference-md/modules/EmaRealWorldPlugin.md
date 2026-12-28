# EmaRealWorldPlugin

`@Module` · [ema-real-world](../packages/ema-real-world.md) · [`EmaRealWorldPlugin`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L84) · [`EmaRealWorldPlugin.setup`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L94)

所有者在现实世界工作台配置数据源，在 EMA 工坊逐项审批。适配器通过只读端口返回申请方获准读取的字段。

## 注入与提供

使用的接口（`@Use`）：—

提供的接口（`@Provide`）：—

## 贡献与绑定

| 贡献槽 | ID | 绑定成员 |
| --- | --- | --- |
| [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) | `ema-real-world.card` | 声明数据 |
| [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) | `ema-real-world.workbench` | 声明数据 |
| [HttpModule.routes](../slots/HttpModule.routes.md) | `EmaRealityRoutes.routes` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L86) |
| [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) | `ema-real-world.world` | [@Bind · world](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L87) |

## 继续阅读

[所属包](../packages/ema-real-world.md) · [运行路径](../world.md) · [全部模块](index.md)
