# AttentionState

用于决定下次观察时机的忙闲状态、时限和近期调用记录。

[ema](../packages/ema.md) · [`AttentionState`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/attention.ts#L4) · [相关运行路径](../attention.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface AttentionState {
  now:number;
  next:number;
  occupied?:boolean;
  blocked?:boolean;
  foreground?:boolean;
  backoff?:boolean;
  lastCall:number;
  slots:readonly number[];
  change?:{ at:number; expiresAt:number };
}
```

## 相关契约

[接口索引](index.md)
