# HttpModule.routes

插件声明请求路径的公共前缀和认证要求。Penguin 按前缀把请求交给绑定的处理器。

## 接收方

Penguin 宿主 · `HttpModule`

## 贡献者

| 贡献模块 | 名称或前缀 | 实现 |
| --- | --- | --- |
| [UseEmaPlugin](../modules/UseEmaPlugin.md) | `/api/ema/mcp` | [@Bind · mcp](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L262) |
| [UseEmaPlugin](../modules/UseEmaPlugin.md) | `/api/plugins/@penguinharness/use-ema` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L261) |
| [EmaRoomPlugin](../modules/EmaRoomPlugin.md) | `/api/plugins/@penguinharness/ema-world-room` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L42) |
| [EmaRealWorldPlugin](../modules/EmaRealWorldPlugin.md) | `/api/plugins/@penguinharness/ema-real-world` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L86) |

## 声明 ID

- [use-ema](../packages/use-ema.md) · `UseEmaRoutes.mcp`
- [use-ema](../packages/use-ema.md) · `UseEmaRoutes.routes`
- [ema-world-room](../packages/ema-world-room.md) · `EmaRoomRoutes.routes`
- [ema-real-world](../packages/ema-real-world.md) · `EmaRealityRoutes.routes`

[查看 HTTP 路由](../http.md)
