# @penguinharness/ema-persona-sakana

向工坊提供大肥鱼（Sakana）的角色卡和素材。

## 职责与边界

插件登记角色标识 sakana-kawaii 和显示名，工坊通过绑定函数取得包内只读素材目录。导入后的角色存档由项目管理。 [查看运行路径](../actor.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-persona-sakana/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-persona-sakana/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-persona-sakana/src/index.ts#L1) | `./dist/index.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [EmaPersonaSakanaPlugin](../modules/EmaPersonaSakanaPlugin.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md) |

## 工作区关系

依赖：—

依赖本包的工作区包：—
