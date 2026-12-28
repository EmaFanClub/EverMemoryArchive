# EmaPersonaAoiReiPlugin

`@Module` · [ema-persona-aoi-rei](../packages/ema-persona-aoi-rei.md) · [`EmaPersonaAoiReiPlugin`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-persona-aoi-rei/src/index.ts#L47)

插件登记角色标识 aoi_rei 和显示名，工坊通过绑定函数取得包内只读素材目录。导入后的角色存档由项目管理。

## 注入与提供

使用的接口（`@Use`）：—

提供的接口（`@Provide`）：—

## 贡献与绑定

| 贡献槽 | ID | 绑定成员 |
| --- | --- | --- |
| [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) | `ema-persona-aoi-rei.card` | 声明数据 |
| [UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md) | `ema-persona-aoi-rei.persona` | [@Bind · persona](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-persona-aoi-rei/src/index.ts#L48) |

## 继续阅读

[所属包](../packages/ema-persona-aoi-rei.md) · [运行路径](../actor.md) · [全部模块](index.md)
