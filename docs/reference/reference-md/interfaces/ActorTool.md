# ActorTool

角色的三种工具：发言、行动、回忆。接入不同世界时，工具名称和参数结构保持不变。

[use-ema](../packages/use-ema.md) · [`ActorTool`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L11) · [相关运行路径](../actor.md#任务与回复)

此类型供内部实现使用，包入口没有导出这个名称。

相关实现：[`ActorActions.call`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L94)

## 源码声明

```ts
export type ActorTool = "post" | "act" | "recall";
```

## 相关契约

[接口索引](index.md)
