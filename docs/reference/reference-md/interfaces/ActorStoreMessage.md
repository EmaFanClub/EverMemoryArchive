# ActorStoreMessage

带消息编号的入档记录。宿主按编号查找相邻的私聊来信和回复，不能只凭回执还原原话。

[ema](../packages/ema.md) · [`ActorStoreMessage`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L19) · [相关运行路径](../storage.md#角色正本与整理)

此类型供内部实现使用，包入口没有导出这个名称。

相关实现：[`ActorStore.pair`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L444)

## 源码声明

```ts
export type ActorStoreMessage = ActorMessage & { id: string };
```

## 相关契约

声明中引用：[ActorMessage](ActorMessage.md)

本册中引用它的声明：[ActorStoreChat](ActorStoreChat.md)

[接口索引](index.md)
