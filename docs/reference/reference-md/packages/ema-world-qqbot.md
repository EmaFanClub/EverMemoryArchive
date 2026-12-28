# @penguinharness/ema-world-qqbot

接收 QQ 私聊和群消息，按频道发送或撤回消息。

## 职责与边界

适配器把来信交给宿主。宿主接管回复后，适配器不会再替它发一次。QQ 在原频道返回有效消息编号，才确认该条已发出。请求交出后若回执丢失，发送结果不明。 [查看运行路径](../world.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/index.ts#L1) | `./dist/index.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [EmaWorldQQBotPlugin](../modules/EmaWorldQQBotPlugin.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |

## 工作区关系

依赖：[ema](ema.md)

依赖本包的工作区包：—
