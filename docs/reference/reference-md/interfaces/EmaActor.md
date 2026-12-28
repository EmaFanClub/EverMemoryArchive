# EmaActor

适配器收到的操作方标识和会话信息，不是宿主托管的角色实例。

[ema](../packages/ema.md) · [`EmaActor`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L27) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface EmaActor {
  /** Unique actor identifier within EMA */
  readonly id: Id;
  /** Companion display name */
  readonly name: string;
  /** Bound Penguin session ID */
  readonly session: string;
  /** Bound Penguin Agent ID */
  readonly agentId: string;
}
```

## 相关契约

本册中引用它的声明：[EmaWorld](EmaWorld.md)

[接口索引](index.md)
