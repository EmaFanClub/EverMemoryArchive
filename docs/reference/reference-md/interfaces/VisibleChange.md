# VisibleChange

一件可见物件的某项属性在变化前后的值。

[ema](../packages/ema.md) · [`VisibleChange`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/world-attention.ts#L59) · [相关运行路径](../attention.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface VisibleChange {
  fixture: string; field: string; before: number; after: number;
  consumable?: boolean;
  delivery?: {instance: string; since: number} | null;
}
```

## 相关契约

[接口索引](index.md)
