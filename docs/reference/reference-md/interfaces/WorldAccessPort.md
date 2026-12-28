# WorldAccessPort

世界通过此端口提供操作、申请访问或使用已获准的操作。

[ema](../packages/ema.md) · [`WorldAccessPort`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-access.ts#L45) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface WorldAccessPort {
  provide(
    operations: readonly AccessOperation[],
    impl: AccessProvider,
  ): { changed(): void; dispose(): void };
  request(provider: string, scopes: readonly string[], purpose: string): AccessFrame;
  status(provider: string): AccessFrame;
  read(provider: string, scopes?: readonly string[]): Promise<AccessFrame>;
  perform(provider: string, scope: string, input?: unknown): Promise<unknown>;
}
```

## 相关契约

本册中引用它的声明：[EmaCtx](EmaCtx.md)

[接口索引](index.md)
