# EmaInputBatcher

接收单条输入，在一批消息就绪时通知订阅者。

[ema](../packages/ema.md) · [`EmaInputBatcher`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L147) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface EmaInputBatcher {
  /**
   * Pushes a normalized input into the queue.
   */
  push(input: EmaInput): void;
  /**
   * Subscribes to batched/transactional input emissions.
   */
  onBatch(listener: (batch: ReadonlyArray<EmaInput>) => void | Promise<void>): Disposable;
}
```

## 相关契约

声明中引用：[EmaInput](EmaInput.md) · [Disposable](Disposable.md)

本册中引用它的声明：[EmaCtx](EmaCtx.md)

[接口索引](index.md)
