# @penguinharness/ema-world-bilibili

读取 B 站频道和视频，按请求分析画面、声音或提交平台操作。

## 职责与边界

适配器把视频资料和视听结果分开返回。标题和简介来自详情页；画面或声音的观察结果另有取样方式、缓存和用量信息。 [查看运行路径](../world.md)

## 入口与导出

[package.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/package.json#L1) · [ifaces.json](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/ifaces.json#L1)

| 导出路径 | 对应源码 | 构建产物 |
| --- | --- | --- |
| `.` | [src/index.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/index.ts#L1) | `./dist/index.js` |

## 模块与贡献

| 模块 | 贡献槽 |
| --- | --- |
| [EmaWorldBilibiliPlugin](../modules/EmaWorldBilibiliPlugin.md) | [PluginLibraryModule.cards](../slots/PluginLibraryModule.cards.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md) |

## 相关接口

[BilibiliMediaSenseResult](../interfaces/BilibiliMediaSenseResult.md)

## 工作区关系

依赖：[ema](ema.md)

依赖本包的工作区包：—
