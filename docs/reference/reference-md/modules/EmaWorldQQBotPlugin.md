# EmaWorldQQBotPlugin

`@Module` · [ema-world-qqbot](../packages/ema-world-qqbot.md) · [`EmaWorldQQBotPlugin`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/index.ts#L70)

适配器把来信交给宿主。宿主接管回复后，适配器不会再替它发一次。QQ 在原频道返回有效消息编号，才确认该条已发出。请求交出后若回执丢失，发送结果不明。

## 注入与提供

使用的接口（`@Use`）：—

提供的接口（`@Provide`）：—

## 贡献与绑定

| 贡献槽 | ID | 绑定成员 |
| --- | --- | --- |
| [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) | `ema-world-qqbot.card` | 声明数据 |
| [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) | `ema-world-qqbot.world` | [@Bind · world](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/index.ts#L71) |

## 继续阅读

[所属包](../packages/ema-world-qqbot.md) · [运行路径](../world.md) · [全部模块](index.md)
