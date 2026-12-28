# AttentionSample

一次判断所用的可见目标、变化次数、相关线索和已用线索标识。

[ema](../packages/ema.md) · [`AttentionSample`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/world-attention.ts#L18) · [相关运行路径](../attention.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface AttentionSample {
  actor: string;
  world: string;
  now: number;
  observed: { target: string; instance?: string }[];
  /** Number of distinct, committed, non-reverted writes. */
  changes: number;
  evidence: AttentionEvidence[];
  spent: string[];
}
```

## 相关契约

声明中引用：[AttentionEvidence](AttentionEvidence.md)

[接口索引](index.md)
