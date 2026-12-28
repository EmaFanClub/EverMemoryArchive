# EmaRoomPlugin

`@Module` · [ema-world-room](../packages/ema-world-room.md) · [`EmaRoomPlugin`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L36) · [`EmaRoomPlugin.setup`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L43)

房间插件通过 UseEmaPlugin.rooms 取得启动函数。它把启动方案交给宿主，等 Room 就绪后取回本次访问地址。角色仍由宿主管理。

## 注入与提供

使用的接口（`@Use`）：—

提供的接口（`@Provide`）：—

## 贡献与绑定

| 贡献槽 | ID | 绑定成员 |
| --- | --- | --- |
| [UseEmaPlugin.rooms](../slots/UseEmaPlugin.rooms.md) | `ema-world-room.host` | [@Bind · host](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L38) |
| [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) | `ema-world-room.card` | 声明数据 |
| [HttpModule.routes](../slots/HttpModule.routes.md) | `EmaRoomRoutes.routes` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L42) |
| [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) | `ema-world-room.workbench` | 声明数据 |

## 继续阅读

[所属包](../packages/ema-world-room.md) · [运行路径](../boot.md) · [全部模块](index.md)
