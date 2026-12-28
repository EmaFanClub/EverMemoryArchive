# EmaPersonaRegistrySlots

规定角色卡插件向宿主提交哪些信息和素材读取函数。

[use-ema](../packages/use-ema.md) · [`EmaPersonaRegistrySlots`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L42) · [相关运行路径](../boot.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/persona-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/persona-contract.ts#L1)

## 源码声明

```ts
export interface EmaPersonaRegistrySlots {
  /** Built-in persona cards contributed by external character card plugin packages. */
  personas: Slot<EmaPersonaCardContribution, EmaPersonaCardSource>;
}
```

## 相关契约

声明中引用：[EmaPersonaCardContribution](EmaPersonaCardContribution.md)

[接口索引](index.md)
