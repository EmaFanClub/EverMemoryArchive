# AttentionEvidence

把目标与交付、牵挂或经历关联起来的限时线索。

[ema](../packages/ema.md) · [`AttentionEvidence`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/world-attention.ts#L7) · [相关运行路径](../attention.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface AttentionEvidence {
  kind: AttentionBasis;
  actor: string;
  world: string;
  target: string;
  key: string;
  since: number;
  until: number;
  /** Exact one-use handoff, not the type of object. */
  instance?: string;
}
```

## 相关契约

本册中引用它的声明：[AttentionSample](AttentionSample.md)

[接口索引](index.md)
