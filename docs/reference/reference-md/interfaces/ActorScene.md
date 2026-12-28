# ActorScene

从回忆索引选出的场景或时期摘要及关键事实，不含完整原文。

[ema](../packages/ema.md) · [`ActorScene`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L13) · [相关运行路径](../memory.md#近期对话的选取)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`sceneWindow`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L354)

## 源码声明

```ts
export interface ActorScene {
  scene: string;
  summary: string;
  keyFacts?: string[];
  epoch?: true;
}
```

## 相关契约

本册中引用它的声明：[ActorFrame](ActorFrame.md)

[接口索引](index.md)
