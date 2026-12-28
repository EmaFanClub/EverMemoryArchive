# @penguinharness/ema-world-web

接收 Web 聊天室的消息、触碰和设备数据，提供历史查询与事件订阅。

## 职责与边界

Web 聊天室按会话把事件写入 SQLite，向订阅者推送发布的消息和表情。入站接口返回事件编号，确认聊天室已接收。默认宿主不把这些事件派给角色。 [查看运行路径](../world.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/index.ts#L1) | `./dist/index.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [EmaWorldWebPlugin](../modules/EmaWorldWebPlugin.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |

## 工作区关系

依赖：[ema](ema.md)

依赖本包的工作区包：—
