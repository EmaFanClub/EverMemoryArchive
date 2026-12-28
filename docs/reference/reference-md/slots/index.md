# 贡献槽

贡献槽是模块接收扩展的入口。例如，多个世界插件都可把适配器登记到 `UseEmaPlugin.worlds`。贡献项数来自工作区声明，实际加载哪些插件取决于本机安装。

## 扩展点

| 槽 | 接收方 | 贡献项数 |
| --- | --- | --- |
| [HttpModule.routes](HttpModule.routes.md) | Penguin | 4 |
| [PluginCliCommandsProvider.commands](PluginCliCommandsProvider.commands.md) | Penguin | 1 |
| [PluginLibraryModule.cards](PluginLibraryModule.cards.md) | Penguin | 8 |
| [PluginLibraryModule.skills](PluginLibraryModule.skills.md) | Penguin | 2 |
| [PluginLibraryModule.workbenches](PluginLibraryModule.workbenches.md) | Penguin | 3 |
| [UseEmaPlugin.personas](UseEmaPlugin.personas.md) | [EmaPersonaRegistry](../interfaces/EmaPersonaRegistry.md) | 2 |
| [UseEmaPlugin.rooms](UseEmaPlugin.rooms.md) | [EmaWorldPluginRegistry](../interfaces/EmaWorldPluginRegistry.md) | 1 |
| [UseEmaPlugin.worlds](UseEmaPlugin.worlds.md) | [EmaWorldPluginRegistry](../interfaces/EmaWorldPluginRegistry.md) | 4 |
