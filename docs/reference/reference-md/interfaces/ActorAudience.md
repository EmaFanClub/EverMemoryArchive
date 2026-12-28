# ActorAudience

本轮面向的世界、频道和可选范围。它标明听众，不授予角色档案的读取权。

[ema](../packages/ema.md) · [`ActorAudience`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L23) · [相关运行路径](../actor.md#游标与传输)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface ActorAudience {
  world: string;
  channel: string;
  scope?: string;
}
```

## 相关契约

[接口索引](index.md)
