# EmaWorld

世界适配器的启动、交互与资源释放接口。

[ema](../packages/ema.md) · [`EmaWorld`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L193) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
@Interface()
export abstract class EmaWorld {
  /** Release factory resources if start fails or is never reached.
   * After a successful start, the returned handle owns all cleanup instead. */
  dispose?(): void;
  /** Optional, synchronous setup facts. No network probe, raw diagnostics or user data.
   * defaultBinding describes the active route; it is not permission to change it. */
  setupStatus?(): {
    configured: boolean;
    connection: "ready" | "waiting" | "disabled" | "unknown";
    defaultBinding?: { personaId: string | null; hasOverrides: boolean };
  };
  /** Opt into a local default-route update. No reconnect, post or per-contact changes. */
  setDefaultPersona?(id: string | null): void;
  /**
   * Starts the world lifecycle: initializes network listeners,
   * mounts resource routes on ctx.router, and connects input ingestion.
   */
  abstract start(ctx: EmaCtx): Disposable;
  /**
   * Interacts with a specific part of the world on behalf of an EMA Actor.
   */
  abstract interact(ctx: EmaCtx, actor: EmaActor, id: Id, ...args: unknown[]): Disposable;
}
```

## 相关契约

声明中引用：[EmaCtx](EmaCtx.md) · [Disposable](Disposable.md) · [EmaActor](EmaActor.md)

本册中引用它的声明：[SharedWorldHub](SharedWorldHub.md)

[接口索引](index.md)
