# ActorStoreMeta

会话头，含角色标识、重置标识和可选的会话进度。读取会话头时不返回消息列表。

[ema](../packages/ema.md) · [`ActorStoreMeta`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L10) · [相关运行路径](../storage.md#角色正本与整理)

此类型供内部实现使用，包入口没有导出这个名称。

相关实现：[`ActorStore.head`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L392)

## 源码声明

```ts
export interface ActorStoreMeta {
  personaId: string;
  agentId: string;
  resetId?: string;
  actorSession?: ActorSession;
  title: string;
  updatedAt: string;
  worldRouteSessionId?: string;
}
```

## 相关契约

声明中引用：[ActorSession](ActorSession.md)

本册中引用它的声明：[ActorStoreChat](ActorStoreChat.md)

[接口索引](index.md)
