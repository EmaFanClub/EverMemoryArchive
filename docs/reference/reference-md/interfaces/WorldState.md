# WorldState

某一时刻的现场快照，列出角色位置、活动、物件和可选动作。

[ema](../packages/ema.md) · [`WorldState`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-state.ts#L5) · [相关运行路径](../world.md)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

## 源码声明

```ts
export type WorldState = {
  v: 1;
  world: string;
  revision: string;
  at: number;
  self: { place: string; activity: string };
  objects: (WorldObjectRef & { state: string })[];
  offers: WorldObjectRef[];
  last?: WorldObjectRef & { status: Extract<ActionStage, "completed" | "cancelled"> };
};
```

## 相关契约

[接口索引](index.md)
