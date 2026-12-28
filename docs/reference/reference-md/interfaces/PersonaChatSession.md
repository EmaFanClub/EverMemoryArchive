# PersonaChatSession

宿主读取的角色会话快照，包含消息、重置标识和会话进度。工坊可在无记录时展示默认问候。

[use-ema](../packages/use-ema.md) · [`PersonaChatSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L78) · [相关运行路径](../actor.md#提交与回执)

可从这里导入：[@penguinharness/use-ema](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L1) · [@penguinharness/use-ema/module](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L1)

相关实现：[`getPersonaChatState`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L110)

## 源码声明

```ts
export type PersonaChatSession = ActorStoreChat<PersonaChatMessage>;
```

## 相关契约

声明中引用：[ActorStoreChat](ActorStoreChat.md) · [PersonaChatMessage](PersonaChatMessage.md)

[接口索引](index.md)
