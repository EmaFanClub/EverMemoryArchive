# 插件模块

模块是 Penguin 按插件清单 `ifaces.json` 的 `plugin.modules` 加载的类。模块通过贡献槽向宿主登记扩展。打开模块名可查它使用、提供的接口和绑定的实现。

## 模块装配

| 模块 | 职责 | 所属包 | 贡献槽 |
| --- | --- | --- | --- |
| [UseEmaPlugin](UseEmaPlugin.md) | 在 Penguin 中运行 EMA 工坊和角色，管理世界服务（World）与房间界面（Room）两个子进程。 | [use-ema](../packages/use-ema.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [PluginCliCommandsProvider.commands](../slots/PluginCliCommandsProvider.commands.md) · [PluginLibraryModule.skills](../slots/PluginLibraryModule.skills.md) · [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) · [HttpModule.routes](../slots/HttpModule.routes.md) |
| [EmaRoomPlugin](EmaRoomPlugin.md) | 核对本机配对信息，为工作台打开对应角色的房间（Room）。 | [ema-world-room](../packages/ema-world-room.md) | [UseEmaPlugin.rooms](../slots/UseEmaPlugin.rooms.md) · [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [HttpModule.routes](../slots/HttpModule.routes.md) · [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) |
| [EmaWorldQQBotPlugin](EmaWorldQQBotPlugin.md) | 接收 QQ 私聊和群消息，按频道发送或撤回消息。 | [ema-world-qqbot](../packages/ema-world-qqbot.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |
| [EmaWorldBilibiliPlugin](EmaWorldBilibiliPlugin.md) | 读取 B 站频道和视频，按请求分析画面、声音或提交平台操作。 | [ema-world-bilibili](../packages/ema-world-bilibili.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |
| [EmaWorldWebPlugin](EmaWorldWebPlugin.md) | 接收 Web 聊天室的消息、触碰和设备数据，提供历史查询与事件订阅。 | [ema-world-web](../packages/ema-world-web.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |
| [EmaRealWorldPlugin](EmaRealWorldPlugin.md) | 按授权向其他世界提供当地时间、天气和室外温湿度。 | [ema-real-world](../packages/ema-real-world.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [PluginLibraryModule.workbenches](../slots/PluginLibraryModule.workbenches.md) · [HttpModule.routes](../slots/HttpModule.routes.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |
| [EmaPersonaAoiReiPlugin](EmaPersonaAoiReiPlugin.md) | 向工坊提供苍星怜的角色卡和素材。 | [ema-persona-aoi-rei](../packages/ema-persona-aoi-rei.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md) |
| [EmaPersonaSakanaPlugin](EmaPersonaSakanaPlugin.md) | 向工坊提供大肥鱼（Sakana）的角色卡和素材。 | [ema-persona-sakana](../packages/ema-persona-sakana.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md) |
