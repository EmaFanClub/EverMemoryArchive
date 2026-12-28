# EmaRouter

按路径前缀登记处理器，读取资源或列出已登记的路由。

[ema](../packages/ema.md) · [`EmaRouter`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L127) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1) · [@prism-shadow/EverMemoryArchive/world-sdk](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-sdk.ts#L1)

## 源码声明

```ts
export interface EmaRouter {
  /**
   * Mounts a route handler under the specified path prefix (e.g. `/world/telegram`).
   */
  serve(pathPrefix: string, handler: EmaRouteHandler, description?: string): Disposable;
  /**
   * Reads a resource from the router by URI path.
   */
  read<T = unknown>(uri: string, init?: RequestInit): Promise<T>;
  /**
   * Lists all mounted route prefixes.
   */
  listRoutes(): ReadonlyArray<EmaRouteEntry>;
}
```

## 相关契约

声明中引用：[Disposable](Disposable.md)

本册中引用它的声明：[EmaCtx](EmaCtx.md)

[接口索引](index.md)
