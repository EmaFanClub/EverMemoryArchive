# SharedWorldHub

World 子进程集中管理适配器、访问权限、动作和路由的对象。

[ema](../packages/ema.md) · [`SharedWorldHub`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-hub.ts#L30) · [相关运行路径](../boot.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export interface SharedWorldHub {
  /** Host-only policy surface. Never mount on the World router. */
  access: WorldAccess;
  /** Host only. Never expose a provider, registry or executable turn to a client. */
  actionWorlds: ReadonlyMap<string, WorldActionRegistry>;
  router: SimpleEmaRouter;
  registry: ReadonlyMap<string, EmaWorld>;
  listFormattedRoutes(): Array<{ worldName: string; prefix: string; description?: string }>;
  dispose(): void;
}
```

## 相关契约

声明中引用：[EmaWorld](EmaWorld.md)

[接口索引](index.md)
