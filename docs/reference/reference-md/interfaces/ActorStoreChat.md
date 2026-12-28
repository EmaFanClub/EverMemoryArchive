# ActorStoreChat

本地会话库中的角色信息与消息快照。宿主同时提交带编号的私聊消息和完成回执，后台场景索引另存。

[ema](../packages/ema.md) · [`ActorStoreChat`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L20) · [相关运行路径](../storage.md#角色正本与整理)

可从这里导入：[@prism-shadow/EverMemoryArchive](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/index.ts#L1)

相关实现：[`ActorStore`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L323) · [`ActorStore.read`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L395) · [`ActorStore.update`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L489)

## 源码声明

```ts
export type ActorStoreChat<M extends ActorStoreMessage = ActorStoreMessage> = ActorStoreMeta & { messages: M[] };
```

## 相关契约

声明中引用：[ActorStoreMessage](ActorStoreMessage.md) · [ActorStoreMeta](ActorStoreMeta.md)

本册中引用它的声明：[PersonaChatSession](PersonaChatSession.md)

[接口索引](index.md)
