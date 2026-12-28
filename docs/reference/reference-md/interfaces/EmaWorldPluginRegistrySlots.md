# EmaWorldPluginRegistrySlots

分别接收世界适配器的模块来源和房间插件的启动回调。

[use-ema](../packages/use-ema.md) · [`EmaWorldPluginRegistrySlots`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L137) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 源码声明

```ts
export interface EmaWorldPluginRegistrySlots {
  rooms: Slot<{}, BindRoom>;
  /** External worlds contributed by horizontal world plugin packages. */
  worlds: Slot<EmaWorldContribution, WorldSource>;
}
```

## 相关契约

声明中引用：[EmaWorldContribution](EmaWorldContribution.md)

[接口索引](index.md)
