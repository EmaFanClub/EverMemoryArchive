# EmaCtx

适配器启动时取得的路由器和可选服务。托管模式下输入队列留在宿主。

[ema](../packages/ema.md) · [`EmaCtx`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L173) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface EmaCtx {
  /** Instance-local SDK registry. Discovery is not an access grant. */
  readonly actions?: import("./world-actions.js").WorldActionRegistry;
  /** Per-instance capability port. No owner methods. */
  readonly access?: import("./world-access.js").WorldAccessPort;
  /** Unified resource router */
  readonly router: EmaRouter;
  /** Only present when an SDK consumer supplies a local queue. In the managed
   * World process, adapters send actor input to UseEma over IPC instead. */
  readonly inputBatcher?: EmaInputBatcher;
}
```

## 相关契约

声明中引用：[WorldAccessPort](WorldAccessPort.md) · [EmaRouter](EmaRouter.md) · [EmaInputBatcher](EmaInputBatcher.md)

本册中引用它的声明：[EmaWorld](EmaWorld.md)

[接口索引](index.md)
