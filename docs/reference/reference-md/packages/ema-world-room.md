# @penguinharness/ema-world-room

核对本机配对信息，为工作台打开对应角色的房间（Room）。

## 职责与边界

房间插件通过 UseEmaPlugin.rooms 取得启动函数。它把启动方案交给宿主，等 Room 就绪后取回本次访问地址。角色仍由宿主管理。 [查看运行路径](../boot.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L1) | `./dist/index.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [EmaRoomPlugin](../modules/EmaRoomPlugin.md) | [UseEmaPlugin.rooms](../slots/UseEmaPlugin.rooms.md) · [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [HttpModule.routes](../slots/HttpModule.routes.md) · [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) |

## 工作区关系

依赖：—

依赖本包的工作区包：—
