# MemoryReader

根据来信、已提交的交谈或注意力选中的变化，从目录中选出原文位置。不调用工具。

[ema](../packages/ema.md) · [`MemoryReader`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L5) · [相关运行路径](../memory.md#微做梦)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`memoryCue`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L43) · [`prepareMicroDream`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L319) · [`microDream`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L324)

## 源码声明

```ts
export type MemoryReader = (system:string, index:string, cue:string) => Promise<string>;
```

## 相关契约

[接口索引](index.md)
