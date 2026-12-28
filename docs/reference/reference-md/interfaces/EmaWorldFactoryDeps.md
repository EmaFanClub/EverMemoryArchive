# EmaWorldFactoryDeps

创建适配器时传入的配置、存储和可选的来信、媒体处理函数。

[use-ema](../packages/use-ema.md) · [`EmaWorldFactoryDeps`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L94) · [相关运行路径](../world.md)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/world-contract](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L1)

## 源码声明

```ts
export interface EmaWorldFactoryDeps {
  config: EmaGlobalConfig;
  store: Opaque<"SqliteWorldStore", SqliteWorldStore>;
  dbPath: string;
  /** Optional dynamic getter for server-side TTS synthesis (keeps API keys out of agent sandbox). */
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
  /** Hand incoming messages to the host for routing to a companion. */
  dispatchToCompanion?: (
    req: EmaWorldCompanionDispatchRequest,
  ) => Promise<EmaWorldCompanionDispatchResult | null>;
  /**
   * Optional zero-timeout Push media enricher: patches an already-pending InputBatcher row
   * in-place if still queued, or pushes a late attachment item if the message already flushed.
   */
  enrichPendingMessage?: (
    req: EmaWorldMediaEnrichRequest,
  ) => Promise<{ updatedInPlace: boolean } | null>;
}
```

## 相关契约

声明中引用：[EmaTtsSynthesizer](EmaTtsSynthesizer.md) · [EmaWorldCompanionDispatchRequest](EmaWorldCompanionDispatchRequest.md) · [EmaWorldCompanionDispatchResult](EmaWorldCompanionDispatchResult.md) · [EmaWorldMediaEnrichRequest](EmaWorldMediaEnrichRequest.md)

[接口索引](index.md)
