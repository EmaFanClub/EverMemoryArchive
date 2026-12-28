# EmaWorldWebPlugin

`@Module` · [ema-world-web](../packages/ema-world-web.md) · [`EmaWorldWebPlugin`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/index.ts#L86)

Web 聊天室按会话把事件写入 SQLite，向订阅者推送发布的消息和表情。入站接口返回事件编号，确认聊天室已接收。默认宿主不把这些事件派给角色。

## 注入与提供

使用的接口（`@Use`）：—

提供的接口（`@Provide`）：—

## 贡献与绑定

| 贡献槽 | ID | 绑定成员 |
| --- | --- | --- |
| [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) | `ema-world-web.card` | 声明数据 |
| [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) | `ema-world-web.world` | [@Bind · world](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/index.ts#L87) |

## 继续阅读

[所属包](../packages/ema-world-web.md) · [运行路径](../world.md) · [全部模块](index.md)
