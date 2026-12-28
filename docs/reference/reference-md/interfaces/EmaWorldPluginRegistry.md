# EmaWorldPluginRegistry

列出世界插件的声明，或按世界标识查询一项声明。

[use-ema](../packages/use-ema.md) · [`EmaWorldPluginRegistry`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L145) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 依赖注入

提供者：[UseEmaPlugin](../modules/UseEmaPlugin.md)。使用方：工作区模块未通过 `@Use` 直接引用。

贡献槽：[UseEmaPlugin.rooms](../slots/UseEmaPlugin.rooms.md) · [UseEmaPlugin.worlds](../slots/UseEmaPlugin.worlds.md)

## 源码声明

```ts
@Interface()
export abstract class EmaWorldPluginRegistry {
  abstract list(): readonly EmaWorldContribution[];
  abstract get(worldId: string): EmaWorldContribution | undefined;
}
```

## 相关契约

声明中引用：[EmaWorldContribution](EmaWorldContribution.md)

[接口索引](index.md)
