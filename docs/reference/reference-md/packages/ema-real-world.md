# @penguinharness/ema-real-world

按授权向其他世界提供当地时间、天气和室外温湿度。

## 职责与边界

所有者在现实世界工作台配置数据源，在 EMA 工坊逐项审批。适配器通过只读端口返回申请方获准读取的字段。 [查看运行路径](../world.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L1) | `./dist/index.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [EmaRealWorldPlugin](../modules/EmaRealWorldPlugin.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) · [HttpModule.routes](../slots/HttpModule.routes.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |

## 工作区关系

依赖：[ema](ema.md)

依赖本包的工作区包：—
