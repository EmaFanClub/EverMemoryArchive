# PenguinAppData

按项目和应用标识查询数据、缓存和状态目录。

[use-ema](../packages/use-ema.md) · [`PenguinAppData`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L81) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1)

## 依赖注入

提供者：Penguin 宿主。使用方：[UseEmaPlugin](../modules/UseEmaPlugin.md)。

## 源码声明

```ts
@Interface()
export abstract class PenguinAppData {
  abstract dataPaths(projectId: string, appId: string): Promise<PenguinAppDataPaths>;
}
```

## 相关契约

[接口索引](index.md)
