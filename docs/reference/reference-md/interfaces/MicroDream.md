# MicroDream

按本轮快照取回的原话、位置和计算时间范围的基准时刻。后台暂存选取输入的指纹和原话位置。本轮选中的原话优先，之前的联想可以补充，按入档顺序呈现。

[ema](../packages/ema.md) · [`MicroDream`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L6) · [相关运行路径](../memory.md#微做梦)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`microDream`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L324) · [`recollect`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L85) · [`fitRecollection`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L334)

## 源码声明

```ts
export interface MicroDream {
  now: number;
  picks: { index:number; item:DialogueItem }[];
  /** Earlier selections can use spare space, never displace this turn's evidence. */
  supplement?: MicroDream["picks"];
}
```

## 相关契约

声明中引用：[DialogueItem](DialogueItem.md)

[接口索引](index.md)
