# DialogueItem

前台取用的一条外部消息或一对私聊记录。留空的一侧不补写，换现场也保留来源。

[ema](../packages/ema.md) · [`DialogueItem`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L118) · [相关运行路径](../memory.md#近期对话的选取)

此类型供内部实现使用，包入口没有导出这个名称。

## 源码声明

```ts
export type DialogueItem = {
  at: number; visitor: string; self: string; origin?: "webui" | "hd0";
  world?: string; senderName?: string; elsewhere?: boolean;
};
```

## 相关契约

本册中引用它的声明：[MicroDream](MicroDream.md) · [ActorFrame](ActorFrame.md)

[接口索引](index.md)
