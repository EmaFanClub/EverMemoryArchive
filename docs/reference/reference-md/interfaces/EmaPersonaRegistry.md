# EmaPersonaRegistry

列出已收集的角色卡，或按角色标识查找一张卡。

[use-ema](../packages/use-ema.md) · [`EmaPersonaRegistry`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L49) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/persona-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L1)

## 依赖注入

提供者：[UseEmaPlugin](../modules/UseEmaPlugin.md)。使用方：工作区模块未通过 `@Use` 直接引用。

贡献槽：[UseEmaPlugin.personas](../slots/UseEmaPlugin.personas.md)

## 源码声明

```ts
@Interface()
export abstract class EmaPersonaRegistry {
  abstract list(): readonly BuiltinPersonaEntry[];
  abstract get(personaId: string): BuiltinPersonaEntry | undefined;
}
```

## 相关契约

[接口索引](index.md)
